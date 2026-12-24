"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { UpdateChecker, isNewer } = require("../server/updates");

function checker({ version = "3.0.0", tag = "v3.1.0", settings = {}, channels = 1 } = {}) {
  const sent = [];
  const db = { getSetting: async (k) => settings[k] ?? null, setSetting: async (k, v) => { settings[k] = v; } };
  const notifications = { send: async (event, data) => { if (channels) sent.push([event, data]); return channels; } };
  global.fetch = async () => ({ ok: true, json: async () => ({ tag_name: tag }) });
  return { c: new UpdateChecker(db, notifications, version), sent, settings };
}

test("compara las versiones por números, no por letras", () => {
  assert.ok(isNewer("3.10.0", "3.9.9"));
  assert.ok(!isNewer("3.1.0", "3.1.0"));
  assert.ok(!isNewer("3.1.0", "3.2.0"));
});

test("avisa una sola vez de cada versión", async () => {
  const { c, sent, settings } = checker();
  assert.equal((await c.check()).version, "3.1.0");
  await c.check();
  assert.equal(sent.length, 1);
  assert.equal(settings.update_notified, "3.1.0");
});

test("sin canales, avisará cuando haya uno", async () => {
  const { c, settings } = checker({ channels: 0 });
  await c.check();
  assert.equal(settings.update_notified, undefined);
});

test("no dice nada si está al día, si la etiqueta es rara o si está apagado", async () => {
  for (const o of [{ version: "3.1.0" }, { version: "3.2.0" }, { tag: "v9<script>" }, { settings: { update_check: "0" } }]) {
    const { c, sent } = checker(o);
    assert.equal(await c.check(), null);
    assert.equal(await c.get(), null);
    assert.equal(sent.length, 0);
  }
});
