"use strict";

// Feed de hayahora.futbol: { lastUpdate, data: [{ ip, isp, stateChanges: [{ timestamp, state }] }] }
// Hay una entrada por cada pareja de IP y operadora.

function parseTimestamp(value) {
  // "2026-12-24 13:55:38Z" no es ISO estricto
  return new Date(String(value).replace(" ", "T")).getTime();
}

/** Estado actual: el del último cambio. Un bloqueo más viejo que staleMs se da por terminado. */
function isBlocked(stateChanges, staleMs, now) {
  let latest = null;
  for (const change of stateChanges || []) {
    const ts = parseTimestamp(change.timestamp);
    if (Number.isNaN(ts) || ts > now) continue;
    if (!latest || ts >= latest.ts) latest = { ts, state: change.state === true };
  }
  return !!latest && latest.state && now - latest.ts <= staleMs;
}

/** Devuelve las IP bloqueadas ahora mismo y las operadoras que bloquean alguna. */
function parseFeed(feed, staleHours, now = Date.now()) {
  if (!feed || !Array.isArray(feed.data)) {
    throw new Error("El feed no tiene el formato esperado");
  }
  const blockedIps = new Set();
  const isps = new Set();
  for (const entry of feed.data) {
    if (entry?.ip && isBlocked(entry.stateChanges, staleHours * 3600000, now)) {
      blockedIps.add(entry.ip);
      if (entry.isp) isps.add(entry.isp);
    }
  }
  return { blockedIps, isps };
}

module.exports = { parseFeed, parseTimestamp };
