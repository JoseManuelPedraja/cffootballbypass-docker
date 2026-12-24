"use strict";

const { EventEmitter } = require("events");
const dns = require("dns").promises;
const { CloudflareClient } = require("./cloudflare");
const { parseFeed, parseTimestamp } = require("./feed");

class BypassEngine extends EventEmitter {
  constructor(db, notifications) {
    super();
    this.db = db;
    this.notifications = notifications;
    this.cf = null;
    this.timer = null;
    this.running = false;
    this.bypassActive = false;
    this.lastCheck = null;
    this.lastChange = null;
    this.lastFeed = null;
    this.mode = "auto";
    this.feedCache = null;
    this.stats = {
      blockedIps: 0,
      blockedIsps: 0,
      generalBlocked: false,
      feedStale: false,
      feedAge: 0,
    };
    this.domainResults = [];
    // Registros en «solo DNS» por un bloqueo: { nombre: { ips, since } }
    this.held = {};
  }

  /** Al reiniciar el contenedor hay que recordar qué se había desactivado y el modo elegido. */
  async loadState() {
    try {
      const saved = JSON.parse((await this.db.getSetting("bypass_state")) || "{}");
      this.mode = saved.mode || this.mode;
      this.bypassActive = !!saved.bypassActive;
      this.lastChange = saved.lastChange || null;
      this.held = saved.held || {};
    } catch (err) {
      console.error("[Bypass] Estado guardado ilegible:", err.message);
    }
  }

  async saveState() {
    const { mode, bypassActive, lastChange, held } = this;
    await this.db.setSetting("bypass_state", JSON.stringify({ mode, bypassActive, lastChange, held }));
  }

  async start() {
    await this.loadState();
    this.cf = null;
    const creds = await this.db.getCfCredentials();
    if (creds && creds.api_token && creds.zone_id) {
      this.cf = new CloudflareClient(creds);
      console.log("[Bypass] Engine started with", creds.auth_type, "auth");
    } else {
      console.log("[Bypass] No Cloudflare credentials — configure via panel");
    }

    const interval = parseInt((await this.db.getSetting("interval_seconds")) || "300", 10);
    console.log(`[Bypass] Check interval: ${interval}s`);
    this.running = true;
    this.runCheck();
    this.timer = setInterval(() => this.runCheck(), interval * 1000);
  }

  /** Cada dominio usa la cuenta de Cloudflare con la que se dio de alta. */
  async clientFor(dom, defaultCreds) {
    if (!dom.cf_credential_id || dom.cf_credential_id === defaultCreds.id) return this.cf;
    const creds = await this.db.getCfCredentials(dom.cf_credential_id);
    return creds && creds.api_token && creds.zone_id ? new CloudflareClient(creds) : this.cf;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.running = false;
  }

  restart() {
    this.stop();
    this.start();
  }

  getStatus() {
    return {
      bypassActive: this.bypassActive,
      mode: this.mode,
      lastCheck: this.lastCheck,
      lastChange: this.lastChange,
      stats: this.stats,
      domainResults: this.domainResults,
      running: this.running,
      hasCfCredentials: !!this.cf,
    };
  }

  async setMode(mode) {
    if (!["auto", "force_off", "force_on", "paused"].includes(mode)) return;
    this.mode = mode;
    await this.saveState();
    await this.db.addLog("panel", `Modo cambiado a: ${mode}`);
    this.emit("statusChange", this.getStatus());
    if (mode !== "paused") this.runCheck();
  }

  async runCheck() {
    if (this.mode === "paused") return;

    const feedUrl = (await this.db.getSetting("feed_url")) || "https://hayahora.futbol/estado/data.json";
    const staleHours = parseInt((await this.db.getSetting("stale_threshold_hours")) || "6", 10);
    const minIsps = parseInt((await this.db.getSetting("min_isps_blocked")) || "2", 10);
    const forceOverride = (await this.db.getSetting("force_proxy_off_override")) === "1";
    const cooldownMin = parseInt((await this.db.getSetting("cooldown_minutes")) || "60", 10);
    const domains = (await this.db.getDomains()).filter((d) => d.enabled);

    const creds = await this.db.getCfCredentials();
    if (creds && creds.api_token && creds.zone_id) {
      this.cf = new CloudflareClient(creds);
    } else {
      this.cf = null;
    }

    if (!this.cf) {
      this.domainResults = [];
      this.bypassActive = false;
      this.lastCheck = new Date().toISOString();
      this.emit("statusChange", this.getStatus());
      return;
    }

    if (domains.length === 0) {
      this.domainResults = [];
      this.bypassActive = false;
      this.lastCheck = new Date().toISOString();
      this.emit("statusChange", this.getStatus());
      return;
    }

    // Fetch feed
    let feedData;
    try {
      const resp = await fetch(feedUrl, {
        headers: { "User-Agent": "CFB-Panel" },
        signal: AbortSignal.timeout(25000),
      });
      if (resp.ok) {
        feedData = await resp.json();
        this.feedCache = feedData;
        this.lastFeed = new Date().toISOString();
      } else if (this.feedCache) {
        feedData = this.feedCache;
        await this.db.addLog("warn", `Feed HTTP ${resp.status}, usando caché`);
      } else {
        await this.db.addLog("error", `Feed no disponible (HTTP ${resp.status})`);
        this.lastCheck = new Date().toISOString();
        this.emit("statusChange", this.getStatus());
        return;
      }
    } catch (err) {
      if (this.feedCache) {
        feedData = this.feedCache;
        await this.db.addLog("warn", "Feed timeout, usando caché");
      } else {
        await this.db.addLog("error", `Feed error: ${err.message}`);
        this.lastCheck = new Date().toISOString();
        this.emit("statusChange", this.getStatus());
        this.notifications.send("error", {
          title: "[CFB] Feed no disponible",
          message: `Error: ${err.message}`,
        });
        return;
      }
    }

    // Check staleness
    let feedStale = false;
    let feedAgeHours = 0;
    if (feedData.lastUpdate) {
      const feedTs = parseTimestamp(feedData.lastUpdate);
      const now = Date.now();
      feedAgeHours = (now - feedTs) / 3600000;
      if (feedAgeHours >= staleHours) {
        feedStale = true;
      }
    }

    // Count blocked IPs & ISPs
    let blockedSet = new Set();
    let ispSet = new Set();
    if (!feedStale) {
      try {
        const parsed = parseFeed(feedData, staleHours);
        blockedSet = parsed.blockedIps;
        ispSet = parsed.isps;
      } catch (err) {
        // Sin datos fiables no se toca Cloudflare
        await this.db.addLog("error", `Feed error: ${err.message}`);
        this.lastCheck = new Date().toISOString();
        this.emit("statusChange", this.getStatus());
        this.notifications.send("error", { title: "[CFB] Feed no válido", message: `Error: ${err.message}` });
        return;
      }
    }
    const blockedIps = blockedSet.size;
    const blockedIsps = ispSet.size;

    let generalBlocked = false;
    if (blockedIps > 0 && !feedStale) {
      generalBlocked = blockedIsps === 0 || blockedIsps >= minIsps;
    }

    this.stats = {
      blockedIps,
      blockedIsps,
      generalBlocked,
      feedStale,
      feedAge: feedAgeHours,
      ispNames: [...ispSet],
    };

    // Process domains
    const results = [];
    let anyDisabled = false;
    const now = Date.now();
    const cooldownMs = cooldownMin * 60000;

    for (const dom of domains) {
      const fullname =
        dom.record === "@" || !dom.record ? dom.domain : `${dom.record}.${dom.domain}`;

      let domainBlocked = false;
      let resolvedIps = [];

      try {
        if (dom.type === "AAAA") {
          resolvedIps = await dns.resolve6(fullname).catch(() => []);
        } else {
          resolvedIps = await dns.resolve4(fullname).catch(() => []);
        }
      } catch {
        resolvedIps = [];
      }

      const blockedNow = resolvedIps.filter((ip) => blockedSet.has(ip));
      domainBlocked = blockedNow.length > 0;
      // En «solo DNS» el dominio ya no resuelve a las IP de Cloudflare: hay que
      // seguir mirando las que estaban bloqueadas, o se reactivaría antes de tiempo.
      const held = this.held[fullname];
      const stillBlocked = !!held && held.ips.some((ip) => blockedSet.has(ip));

      let shouldDisable = false;
      let reason = "domain_clear";

      if (this.mode === "force_off") {
        shouldDisable = true;
        reason = "force_off";
      } else if (this.mode === "force_on") {
        shouldDisable = false;
        reason = "force_on";
      } else {
        if (domainBlocked) {
          shouldDisable = true;
          reason = "domain_blocked";
        } else if (forceOverride && generalBlocked) {
          shouldDisable = true;
          reason = "override_general";
        }
        if (!shouldDisable && stillBlocked) {
          shouldDisable = true;
          reason = "waiting_previous_ips";
        } else if (!shouldDisable && held && now - held.since < cooldownMs) {
          shouldDisable = true;
          reason = "cooldown";
        }

        if (!shouldDisable) {
          delete this.held[fullname];
        } else if (reason === "domain_blocked" || reason === "override_general") {
          this.held[fullname] = {
            ips: [...new Set([...(held ? held.ips : []), ...blockedNow])],
            since: held ? held.since : now,
          };
        }
      }

      const desiredProxy = !shouldDisable;
      if (shouldDisable) anyDisabled = true;

      let apiStatus = "pending";
      try {
        const cf = await this.clientFor(dom, creds);
        await cf.setProxy(dom.domain, fullname, dom.type, desiredProxy);
        apiStatus = "ok";
      } catch (err) {
        apiStatus = `error: ${err.message}`;
        await this.db.addLog("error", `API error for ${fullname}: ${err.message}`);
      }

      results.push({
        domain: dom.domain,
        fullname,
        type: dom.type,
        proxy: desiredProxy,
        blocked: domainBlocked,
        reason,
        apiStatus,
        ips: resolvedIps.map((ip) => ip.replace(/(\d+\.\d+)\.\d+\.\d+/, "$1.xxx.xxx")),
      });
    }

    this.domainResults = results;

    // State transition
    const prevActive = this.bypassActive;
    const newActive = anyDisabled;

    if (newActive !== prevActive) {
      this.bypassActive = newActive;
      this.lastChange = new Date().toISOString();
      const eventType = newActive ? "bypass_activate" : "bypass_deactivate";
      const domainNames = results.map((r) => r.fullname);

      await this.db.addBypassHistory(newActive, results[0]?.reason, domainNames, blockedIps, blockedIsps);
      await this.db.addLog("bypass", newActive ? "Bypass activado" : "Bypass desactivado", {
        reason: results[0]?.reason,
        domains: domainNames,
      });

      this.notifications.send(eventType, {
        title: newActive
          ? "[CFB] Proxy de Cloudflare desactivado — bloqueos"
          : "[CFB] Proxy de Cloudflare reactivado",
        message: newActive
          ? `Bloqueos detectados. Proxy OFF en ${domainNames.length} dominios. Motivo: ${results[0]?.reason}`
          : `No hay bloqueos activos. Proxy re-activado en ${domainNames.length} dominios.`,
        domains: domainNames,
        reason: results[0]?.reason,
        blockedIps,
        blockedIsps,
      });
    }

    await this.saveState();
    await this.db.addCheckHistory({
      blocked_ips: blockedIps,
      blocked_isps: blockedIsps,
      general_blocked: generalBlocked,
      feed_stale: feedStale,
      bypass_active: newActive,
      feed_age_hours: feedAgeHours,
    });

    this.lastCheck = new Date().toISOString();
    this.emit("statusChange", this.getStatus());
    this.emit("log", {
      type: "cron",
      message: "Comprobación automática",
      context: { blockedIps, blockedIsps, generalBlocked, feedStale, bypass: newActive },
    });
  }
}

module.exports = { BypassEngine };
