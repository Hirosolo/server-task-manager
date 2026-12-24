'use strict';
const { spawn, execFile } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { snapshot } = require('./state');
const docker = require('./docker');
const registry = require('./registry');
const failures = require('./failures');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOGDIR = require('./paths').LOGS;

const children = new Map();   // id -> {intentional}: servers this app started

class ActionError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

const findRunning = (snap, id) => snap.running.find((s) => s.id === id);
const findAny = (snap, id) => findRunning(snap, id) || snap.stopped.find((s) => s.id === id);

function taskkill(pid) {
  return new Promise((resolve) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (err, so, se) => resolve({ err, out: (so || '') + (se || '') })));
}

function portOpen(port) {
  const tryHost = (host) => new Promise((res) => {
    const c = net.connect({ port, host, timeout: 400 }, () => { c.destroy(); res(true); });
    c.on('error', () => res(false)); c.on('timeout', () => { c.destroy(); res(false); });
  });
  return Promise.all([tryHost('127.0.0.1'), tryHost('::1')]).then((r) => r.some(Boolean));
}
const anyOpen = async (ports) => (await Promise.all(ports.map(portOpen))).some(Boolean);

async function waitUntil(fn, ms, step = 600) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(step); }
  return fn();
}

async function stopServer(id, knownSnap) {
  const snap = knownSnap || await snapshot({ fresh: true });
  const s = findRunning(snap, id);
  if (!s) throw new ActionError('That server is not running any more.', 404);
  if (s.kind === 'docker') { await docker.act('stop', s.container); return { ok: true }; }
  // Only kill if the process we saw is still the same one (same pid + start time).
  const root = s.pids.find((p) => p.pid === s.rootPid);
  const procs = snap._pidIndex.find((x) => x.id === s.id);
  if (!root || !procs) throw new ActionError('Process changed; refresh and try again.', 409);
  const mine = children.get(s.id); if (mine) mine.intentional = true;
  failures.delete(s.id);
  const r = await taskkill(s.rootPid);
  const ports = s.ports.map((p) => p.port);
  const gone = await waitUntil(async () => !(await anyOpen(ports)), 10000, 250);
  await snapshot({ fresh: true });
  if (!gone) throw new ActionError('Asked it to stop, but it is still running. ' + r.out.trim().slice(0, 200), 500);
  return { ok: true };
}

function startFromSpec(id, spec) {
  if (!spec.runDir || !fs.existsSync(spec.runDir)) throw new ActionError('Project folder no longer exists: ' + spec.runDir, 400);
  fs.mkdirSync(LOGDIR, { recursive: true });
  const logFile = path.join(LOGDIR, id + '.log');
  fs.appendFileSync(logFile, `\n--- started ${new Date().toISOString()} : ${spec.cmdline}\n`);
  // Not detached: on Windows a detached child loses its redirected output. windowsHide gives it its own hidden console, so it outlives this server. Redirect inside the shell.
  const child = spawn(`${spec.cmdline} >> "${logFile}" 2>&1`, { cwd: spec.runDir, shell: true, windowsHide: true, stdio: 'ignore' });
  child.unref();
  let exited = null;
  const mine = { intentional: false };
  children.set(id, mine);
  failures.delete(id);
  child.on('exit', (c) => { exited = c; if (c && !mine.intentional && children.get(id) === mine) failures.set(id, `It exited with code ${c}.`); });
  return { logFile, wasExited: () => exited };
}

function tail(file, n = 6) {
  try { return fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(-n).join('\n'); } catch (_) { return ''; }
}

async function startServer(id, skipCheck) {
  const snap = skipCheck ? { running: [], stopped: [] } : await snapshot({ fresh: true });
  if (findRunning(snap, id)) return { ok: true, note: 'Already running' };
  const stoppedItem = snap.stopped.find((s) => s.id === id);
  if (stoppedItem && stoppedItem.kind === 'docker') {
    failures.delete(id);
    try { await docker.act('start', stoppedItem.container); } catch (e) { failures.set(id, e.message); throw e; }
    return { ok: true };
  }
  const spec = registry.get(id);
  if (!spec) throw new ActionError('I do not know how to start that one.', 404);
  let h;
  try { h = startFromSpec(id, spec); } catch (e) { failures.set(id, e.message); throw e; }
  const ports = spec.ports || [];
  let n = 0;
  await waitUntil(async () => {
    if (h.wasExited() !== null && h.wasExited() !== 0) return true;
    // An open port could be someone else's, so the scan has the last word; also scan now and then in case the port changed.
    if (!((ports.length && await anyOpen(ports)) || ++n % 6 === 0)) return false;
    return (await snapshot({ fresh: true })).running.some((x) => x.id === id);
  }, 30000, 400);
  const now = (await snapshot({ fresh: true })).running.some((x) => x.id === id);
  if (!now) {
    await sleep(400);
    const code = h.wasExited();
    const why = code !== null ? `It exited with code ${code}.` : 'It did not open a port within 30 seconds.';
    failures.set(id, why);
    throw new ActionError(why + '\n' + tail(h.logFile), 500);
  }
  return { ok: true };
}

async function restartServer(id) {
  const snap = await snapshot({ fresh: true });
  const s = findRunning(snap, id);
  if (!s) return startServer(id);
  if (s.kind === 'docker') { await docker.act('restart', s.container); return { ok: true }; }
  if (!s.restartable) throw new ActionError('Cannot work out how to restart that one.', 400);
  registry.remember([s]);
  await stopServer(id, snap);
  await sleep(300);
  return startServer(id, true);
}

function forget(id) { registry.forget(id); failures.delete(id); return { ok: true }; }

module.exports = { stopServer, startServer, restartServer, forget, ActionError };
