'use strict';
// Remembers how each dev server was launched so it can be started again after
// it stops. Stored locally in data/registry.json (may contain command-line
// arguments, so it is git-ignored and never leaves this machine).
const fs = require('fs');
const path = require('path');
const { startedWith, gitBranch, serverId, prettyCommand, findProjectDir } = require('./model');
const prefs = require('./prefs');
const FILE = path.join(require('./paths').DATA, 'registry.json');
const MAX = 40, TTL = 30 * 24 * 3600 * 1000;

let cache = null;
function load() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { cache = {}; }
  mergeDuplicates();
  return cache;
}
// Entries saved under an older way of naming servers: re-key them, keeping the most recently seen of each.
function mergeDuplicates() {
  const merged = {}, renamed = new Map();
  for (const e of Object.values(cache).sort((a, b) => b.lastSeen - a.lastSeen)) {
    const id = serverId(e.runDir, e.cmdline);
    if (id !== e.id) renamed.set(e.id, id);
    if (!merged[id]) merged[id] = { ...e, id, oldId: e.id };
  }
  const logs = path.join(path.dirname(FILE), 'logs');
  for (const e of Object.values(merged)) {
    try { if (e.oldId !== e.id) fs.renameSync(path.join(logs, e.oldId + '.log'), path.join(logs, e.id + '.log')); } catch (_) {}
    delete e.oldId;
  }
  cache = merged;
  if (!renamed.size) return;
  for (const [old, id] of renamed) if (!merged[old] && old !== id) { try { fs.unlinkSync(path.join(logs, old + '.log')); } catch (_) {} }
  prefs.renameIds(renamed);
  save();
}
function save() {
  const now = Date.now();
  const all = Object.values(cache).sort((a, b) => b.lastSeen - a.lastSeen);
  // Servers added by hand stay until forgotten; only the automatic ones expire.
  const entries = [...all.filter((e) => e.manual), ...all.filter((e) => !e.manual && now - e.lastSeen < TTL).slice(0, MAX)];
  cache = Object.fromEntries(entries.map((e) => [e.id, e]));
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(cache, null, 1));
}
function remember(servers) {
  const reg = load(); let dirty = false;
  for (const s of servers) {
    if (!s.restartable || s.id.includes('-')) continue;
    const prev = reg[s.id];
    const ports = s.ports.map((p) => p.port);
    if (!prev || Date.now() - prev.lastSeen > 60000 || JSON.stringify(prev.ports) !== JSON.stringify(ports)) {
      reg[s.id] = { ...(prev && prev.manual && { manual: true, customName: prev.customName }), id: s.id, name: s.name, dir: s.dir, runDir: s.runDir, command: s.command, cmdline: s.cmdline, runtime: s.runtime, ports, lastSeen: Date.now() };
      dirty = true;
    }
  }
  if (dirty) save();
}
// A server typed in by hand: same identity rule as a detected one, so it becomes that row once it runs.
function add({ folder, command, port, name }) {
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const runDir = path.resolve(text(folder).replace(/^"(.*)"$/, '$1') || '.'), cmdline = text(command), customName = text(name).slice(0, 60);
  if (!path.isAbsolute(text(folder).replace(/^"/, ''))) throw bad('Enter the full path of the project folder.');
  let isDir = false; try { isDir = fs.statSync(runDir).isDirectory(); } catch (_) {}
  if (!isDir) throw bad('That folder does not exist.');
  if (!cmdline || cmdline.length > 500 || /[\r\n]/.test(cmdline)) throw bad('Enter the start command on one line, for example npm run dev.');
  const n = text(String(port ?? '')) ? Number(port) : null;
  if (n !== null && !(Number.isInteger(n) && n > 0 && n < 65536)) throw bad('The port is a number from 1 to 65535.');
  const reg = load(), id = serverId(runDir, cmdline), prev = reg[id], dir = findProjectDir(runDir) || runDir;
  const pretty = prettyCommand(cmdline, dir), head = pretty.split(' ')[0].toLowerCase();
  const runtime = /^(node|npm|npx|pnpm|yarn)$/.test(head) ? 'Node.js' : head === 'python' ? 'Python' : head === 'bun' ? 'Bun' : head === 'deno' ? 'Deno' : null;
  reg[id] = { id, name: path.basename(dir) || dir, dir, runDir, command: pretty, cmdline, runtime, ports: [], lastSeen: Date.now(), ...prev, manual: true, customName: customName || prev?.customName };
  if (n !== null) reg[id].ports = [n];
  save();
  return { id };
}
const get = (id) => load()[id] || null;
function forget(id) { const r = load(); if (r[id]) { delete r[id]; save(); } }
function stopped(runningIds) {
  return Object.values(load()).filter((e) => !runningIds.has(e.id))
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .map((e) => ({ id: e.id, kind: 'process', status: 'stopped', name: e.customName || e.name, dir: e.dir, runDir: e.runDir, command: e.command, cmdline: e.cmdline, runtime: e.runtime, startedWith: startedWith(e.command, e.runtime), branch: e.dir ? gitBranch(e.dir) : null,
      ports: e.ports.map((port) => ({ port, wide: false })), lastSeen: e.lastSeen, restartable: true }));
}
module.exports = { remember, add, get, forget, stopped };
