"use strict";

const { version: current } = require("../package.json");

const API_URL = "https://api.github.com/repos/JoseManuelPedraja/cffootballbypass-docker/releases/latest";
const COMMAND = "docker compose pull && docker compose up -d";
const EVERY = 6 * 60 * 60 * 1000;

const VERSION = /^\d+\.\d+\.\d+$/;

function isNewer(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i];
  }
  return false;
}

/**
 * Looks for new versions on GitHub and tells about each one only once.
 */
class UpdateChecker {
  constructor(db, notifications, version = current) {
    this.db = db;
    this.notifications = notifications;
    this.version = version;
    this.update = null;
    this.timers = [];
  }

  start() {
    const run = () => this.check().catch((err) => console.error("[Updates]", err.message));
    this.timers = [setTimeout(run, 20000), setInterval(run, EVERY)];
    this.timers.forEach((t) => t.unref());
  }

  stop() {
    this.timers.forEach((t) => clearTimeout(t));
  }

  /** The new version, or null when up to date or when the check is turned off. */
  async get() {
    if ((await this.db.getSetting("update_check")) === "0") return null;
    return this.update;
  }

  async check() {
    if ((await this.db.getSetting("update_check")) === "0") return null;

    const resp = await fetch(API_URL, {
      headers: { "User-Agent": "CFB-Panel", Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return this.update;

    const version = String((await resp.json()).tag_name || "").replace(/^v/, "");
    if (!VERSION.test(version) || !isNewer(version, this.version)) {
      this.update = null;
      return null;
    }

    this.update = {
      version,
      current: this.version,
      url: `https://github.com/JoseManuelPedraja/cffootballbypass-docker/releases/tag/v${version}`,
      command: COMMAND,
    };

    if ((await this.db.getSetting("update_notified")) !== version) {
      const sent = await this.notifications.send("update", {
        title: `[CFB] Nueva versión ${version}`,
        message: `Tienes la ${this.version}. Para actualizar, en la carpeta del panel:\n${COMMAND}\n\nNovedades: ${this.update.url}`,
        domains: [],
        reason: "update",
      });
      if (sent) await this.db.setSetting("update_notified", version);
    }

    return this.update;
  }
}

module.exports = { UpdateChecker, isNewer };
