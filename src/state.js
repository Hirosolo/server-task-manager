'use strict';
const { scanRaw } = require('./scan');
const { buildServers } = require('./model');
const docker = require('./docker');
const registry = require('./registry');
const prefs = require('./prefs');
const failures = require('./failures');

const prevCpu = new Map();   // id -> {secs, t}

let cache = null, inflight = null;

async function compute() {
  const [raw, dk] = await Promise.all([scanRaw(), docker.listContainers()]);
  const built = buildServers(raw, process.pid);
  registry.remember(built.servers);
  for (const sv of built.servers) sv.name = registry.get(sv.id)?.customName || sv.name;
  const dockerPorts = new Set(dk.items.flatMap((c) => c.ports.map((p) => p.port)));
  const others = built.others.filter((o) => !o.ports.every((p) => dockerPorts.has(p.port)));
  const runningIds = new Set(built.servers.map((s) => s.id.split('-')[0]));
  const dockerRunning = dk.items.filter((c) => c.status === 'running');
  const dockerStopped = dk.items.filter((c) => c.status !== 'running');
  const now = Date.now();
  for (const sv of built.servers) {
    const prev = prevCpu.get(sv.id);
    sv.cpuPct = prev && now > prev.t ? Math.max(0, Math.round(((sv.cpuSecs - prev.secs) / ((now - prev.t) / 1000)) * 100)) : null;
    prevCpu.set(sv.id, { secs: sv.cpuSecs, t: now });
  }
  const stoppedAll = [...registry.stopped(runningIds), ...dockerStopped];
  stoppedAll.forEach((x) => { x.failed = failures.get(x.id) || null; });
  for (const x of [...built.servers, ...dockerRunning]) failures.delete(x.id);
  const tag = (list) => list.forEach((x) => { x.pinned = prefs.isPinned(x); });
  tag(built.servers); tag(dockerRunning); tag(stoppedAll);
  // Pinned first, then the hand-arranged order; anything never dragged keeps the default order.
  const placed = (a, b) => (b.pinned - a.pinned) || (prefs.rank(a.id) === prefs.rank(b.id) ? 0 : prefs.rank(a.id) - prefs.rank(b.id));
  const byPin = (a, b) => placed(a, b) || a.name.localeCompare(b.name);
  return {
    scannedAt: now,
    docker: { available: dk.available, error: dk.error || null },
    running: [...built.servers, ...dockerRunning].sort(byPin),
    stopped: stoppedAll.sort((a, b) => placed(a, b) || ((b.lastSeen || 0) - (a.lastSeen || 0))),
    others,
    _pidIndex: built.servers,
  };
}

// Cached for ~1.5s; concurrent callers share one scan.
async function snapshot({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.scannedAt < 1500) return cache;
  if (!inflight) inflight = compute().then((s) => { cache = s; return s; }).finally(() => { inflight = null; });
  return inflight;
}
module.exports = { snapshot };
