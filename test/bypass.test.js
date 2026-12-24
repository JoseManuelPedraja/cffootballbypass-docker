"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dns = require("node:dns").promises;
const { parseFeed } = require("../server/feed");
const { BypassEngine } = require("../server/bypass");

const HOUR = 3600000;
const stamp = (ms) => new Date(ms).toISOString().replace("T", " ").replace(/\.\d+Z/, "Z");
const entry = (ip, isp, ...changes) => ({ ip, isp, stateChanges: changes.map(([ago, state]) => ({ timestamp: stamp(Date.now() - ago), state })) });

test("el feed cuenta el último estado de cada operadora", () => {
  const { blockedIps, isps } = parseFeed({ data: [
    entry("1.1.1.1", "DIGI", [2 * HOUR, false], [HOUR, true]),
    entry("1.1.1.1", "Orange", [2 * HOUR, true], [HOUR, false]),
    entry("2.2.2.2", "Vodafone", [2 * HOUR, true], [HOUR, false]),
    entry("3.3.3.3", "Movistar", [30 * HOUR, true]),
  ] }, 6);
  assert.deepEqual([...blockedIps], ["1.1.1.1"]);
  assert.deepEqual([...isps], ["DIGI"]);
});

test("un feed con otro formato da error en vez de «sin bloqueos»", () => {
  assert.throws(() => parseFeed({ ips: {} }, 6));
  assert.throws(() => parseFeed(null, 6));
});

function fakeDb(settings = {}) {
  const none = async () => {};
  return {
    settings, addLog: none, addBypassHistory: none, addCheckHistory: none,
    getSetting: async (k) => settings[k] ?? null,
    setSetting: async (k, v) => { settings[k] = v; },
    getCfCredentials: async (id) => ({ id: id || 1, api_token: "x", zone_id: `zona${id || 1}` }),
    getDomains: async () => [
      { domain: "tienda.es", record: "@", type: "A", enabled: 1 },
      { domain: "otra.es", record: "www", type: "A", enabled: 1, cf_credential_id: 2 },
    ],
  };
}

test("desactiva solo lo bloqueado, espera y reactiva", async (t) => {
  const calls = [];
  let data = [];
  let proxied = true;
  t.mock.method(dns, "resolve4", async (name) => (name === "tienda.es" ? [proxied ? "104.16.0.1" : "9.9.9.9"] : ["104.16.0.2"]));
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (!String(url).includes("cloudflare.com")) return Response.json({ lastUpdate: stamp(Date.now()), data });
    if (opts.method === "PUT") calls.push([String(url).match(/zona\d/)[0], JSON.parse(opts.body).proxied]);
    if (opts.method === "PUT") { proxied = JSON.parse(opts.body).proxied; return Response.json({ success: true }); }
    const mine = String(url).includes("tienda.es");
    return Response.json({ success: true, result: [{ id: "1", type: "A", name: "x", content: "9.9.9.9", proxied: mine ? proxied : true }] });
  });

  const db = fakeDb();
  const sent = [];
  let engine = new BypassEngine(db, { send: (type) => sent.push(type) });
  const row = (i) => engine.domainResults[i];

  await engine.runCheck();
  assert.equal(row(0).proxy, true);

  data = [entry("104.16.0.1", "DIGI", [60000, true])];
  await engine.runCheck();
  assert.equal(row(0).reason, "domain_blocked");
  assert.equal(row(1).proxy, true, "el otro dominio sigue con proxy");
  assert.deepEqual(calls, [["zona1", false]]);

  // Pasada la espera, pero con la IP todavía bloqueada y tras reiniciar el contenedor
  db.settings.cooldown_minutes = "0";
  engine = new BypassEngine(db, { send: (type) => sent.push(type) });
  await engine.loadState();
  await engine.runCheck();
  assert.equal(row(0).reason, "waiting_previous_ips");
  assert.equal(row(0).proxy, false);

  data = [entry("104.16.0.1", "DIGI", [60000, true], [1000, false])];
  db.settings.cooldown_minutes = "60";
  await engine.runCheck();
  assert.equal(row(0).reason, "cooldown");

  db.settings.cooldown_minutes = "0";
  await engine.runCheck();
  assert.equal(row(0).proxy, true);
  assert.deepEqual(calls.at(-1), ["zona1", true]);
  assert.deepEqual(sent, ["bypass_activate", "bypass_deactivate"]);
});
