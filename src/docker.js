'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { gitBranch } = require('./model');

function run(args, timeout = 6000) {
  return new Promise((resolve, reject) => {
    execFile('docker', args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => err ? reject(new Error((stderr || err.message).trim().split('\n').pop())) : resolve(stdout));
  });
}

function parseLabels(s) {
  const out = {};
  for (const part of (s || '').split(',')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i)] = part.slice(i + 1); }
  return out;
}

function parsePorts(s) {
  const ports = new Map();
  for (const m of (s || '').matchAll(/(?:(\[?[\w.:]*\]?):)?(\d+)->(\d+)\/tcp/g)) {
    const wide = !/^(127\.|\[?::1\]?$)/.test(m[1] || '0.0.0.0');
    const port = Number(m[2]);
    ports.set(port, (ports.get(port) || false) || wide);
  }
  return [...ports].map(([port, wide]) => ({ port, wide })).sort((a, b) => a.port - b.port);
}

// Compose often runs from a sub-folder of the repo, so look upwards for .git.
function branchFor(dir) {
  for (let d = dir, i = 0; d && i < 6; i++, d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return gitBranch(d);
    if (path.dirname(d) === d) break;
  }
  return null;
}

// `docker stats` takes seconds, so it runs in the background and the list uses the last result.
let stats = new Map(), statsAt = 0, statsBusy = false;
const UNITS = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3 };
function refreshStats() {
  if (statsBusy || Date.now() - statsAt < 10000) return;
  statsBusy = true;
  run(['stats', '--no-stream', '--format', '{{json .}}'], 15000).then((out) => {
    const next = new Map();
    for (const line of out.split('\n').filter(Boolean)) {
      const c = JSON.parse(line);
      const m = /([\d.]+)\s*([a-z]+)/i.exec(c.MemUsage || '');
      next.set(c.Name, { memBytes: m ? Math.round(Number(m[1]) * (UNITS[m[2].toLowerCase()] || 0)) : 0, cpuPct: Math.round(parseFloat(c.CPUPerc) || 0) });
    }
    stats = next; statsAt = Date.now();
  }).catch(() => {}).finally(() => { statsBusy = false; });
}

// Start time and configured host ports (which `ps` omits for stopped containers).
async function inspect(names) {
  const info = new Map();
  if (!names.length) return info;
  try {
    const out = await run(['inspect', '--format', '{{.Name}}|{{.State.StartedAt}}|{{json .HostConfig.PortBindings}}', ...names]);
    for (const line of out.split('\n').filter(Boolean)) {
      const [name, started, ...rest] = line.split('|');
      const bound = JSON.parse(rest.join('|') || '{}') || {};
      const ports = Object.values(bound).flat().map((b) => Number(b && b.HostPort)).filter(Boolean);
      info.set(name.replace(/^\//, ''), { startedAt: Date.parse(started) || null, ports: [...new Set(ports)].sort((a, b) => a - b) });
    }
  } catch (_) {}
  return info;
}

let down = null;
async function listContainers() {
  let out;
  if (down && Date.now() - down.at < 30000) return down.result;   // Docker not running: don't keep asking
  try { out = await run(['ps', '-a', '--no-trunc', '--format', '{{json .}}']); down = null; }
  catch (e) { down = { at: Date.now(), result: { available: false, error: e.message, items: [] } }; return down.result; }
  const items = out.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean).map((c) => {
    const labels = parseLabels(c.Labels);
    const project = labels['com.docker.compose.project'];
    const running = c.State === 'running';
    return {
      id: 'docker:' + c.Names, kind: 'docker', status: running ? 'running' : 'stopped',
      container: c.Names, name: c.Names, project: project || null, service: labels['com.docker.compose.service'] || null,
      dir: labels['com.docker.compose.project.working_dir'] || null,
      image: c.Image, command: c.Image, runtime: 'Docker', startedWith: 'Docker', containerId: (c.ID || '').slice(0, 12),
      branch: branchFor(labels['com.docker.compose.project.working_dir']),
      detail: c.Status, ports: running ? parsePorts(c.Ports) : [],
      startedAt: null, restartable: true,
    };
  });
  const info = await inspect(items.map((c) => c.container));
  if (items.some((c) => c.status === 'running')) refreshStats();
  const fresh = Date.now() - statsAt < 40000;
  for (const c of items) {
    const i = info.get(c.container);
    if (c.status === 'running') {
      c.startedAt = i ? i.startedAt : null;
      if (fresh && stats.has(c.container)) Object.assign(c, stats.get(c.container));
    } else if (i) c.ports = i.ports.map((port) => ({ port, wide: false }));
  }
  return { available: true, items };
}

const act = (verb, name) => run([verb, name], 60000);
const logs = (name) => new Promise((resolve) => execFile('docker', ['logs', '--tail', '40', name], { windowsHide: true, timeout: 6000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (e, so, se) => resolve(((so || '') + (se || '')).trim())));
module.exports = { listContainers, act, logs };
