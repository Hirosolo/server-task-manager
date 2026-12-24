'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { snapshot } = require('./src/state');
const actions = require('./src/actions');
const { execFile, spawn } = require('child_process');
const { probePort } = require('./src/probe');
const prefs = require('./src/prefs');
const docker = require('./src/docker');
const registry = require('./src/registry');

// VS Code, if installed: `where code` -> ...\bin\code.cmd -> ...\Code.exe
let EDITOR = null;
execFile('where', ['code'], { windowsHide: true }, (err, out) => {
  if (err) return;
  for (const line of out.split(/\r?\n/)) {
    const exe = path.join(path.dirname(path.dirname(line.trim())), 'Code.exe');
    if (line.trim() && fs.existsSync(exe)) { EDITOR = exe; return; }
  }
});

const LOGDIR = require('./src/paths').LOGS;
const tailFile = (f, n = 40) => { try { return fs.readFileSync(f, 'utf8').trim().split(/\r?\n/).slice(-n).join('\n'); } catch (_) { return ''; } };
const findItem = (snap, id) => [...snap.running, ...snap.stopped].find((x) => x.id === id);

const PORT = Number(process.env.PORT) || 4777;
const HOST = '127.0.0.1';
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const allowedHosts = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const busy = new Set(); // ids with an action in flight

function readBody(req, max = 16384) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > max) { req.destroy(); reject(new Error('Too large')); } });
    req.on('end', () => resolve(s)); req.on('error', reject);
  });
}
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };

async function itemFor(id) {
  const it = findItem(await snapshot(), id);
  if (!it) { const e = new Error('Unknown server'); e.status = 404; throw e; }
  return it;
}
async function pinTo(id, on) { prefs.setPinned(await itemFor(id), on); return { ok: true }; }
async function openFolder(id) {
  const it = await itemFor(id);
  if (!it.dir || !fs.existsSync(it.dir)) { const e = new Error('That project folder is not available.'); e.status = 400; throw e; }
  execFile('explorer.exe', [it.dir], { windowsHide: false }, () => {});
  return { ok: true };
}
async function openEditor(id) {
  const it = await itemFor(id);
  if (!EDITOR) { const e = new Error('VS Code was not found on this PC.'); e.status = 400; throw e; }
  if (!it.dir || !fs.existsSync(it.dir)) { const e = new Error('That project folder is not available.'); e.status = 400; throw e; }
  spawn(EDITOR, [it.dir], { detached: true, stdio: 'ignore' }).unref();
  return { ok: true };
}

async function handle(req, res) {
  // Guards against other web pages (or DNS rebinding) driving this local API.
  if (!allowedHosts.has(req.headers.host)) return json(res, 403, { error: 'Forbidden host' });
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/servers' && req.method === 'GET') {
    const s = await snapshot({ fresh: url.searchParams.has('fresh') });
    const { _pidIndex, ...out } = s;
    return json(res, 200, { ...out, busy: [...busy], capabilities: { editor: !!EDITOR } });
  }

  if (url.pathname === '/api/order' && req.method === 'POST') {
    if (req.headers['x-controller'] !== '1') return json(res, 403, { error: 'Missing header' });
    if (req.headers.origin && !allowedHosts.has(new URL(req.headers.origin).host)) return json(res, 403, { error: 'Forbidden origin' });
    let ids;
    try { ids = JSON.parse(await readBody(req)).ids; } catch (_) {}
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string' && x.length < 200)) return json(res, 400, { error: 'Bad order' });
    prefs.setOrder(ids);
    await snapshot({ fresh: true });
    return json(res, 200, { ok: true });
  }

  if (url.pathname === '/api/add' && req.method === 'POST') {
    if (req.headers['x-controller'] !== '1') return json(res, 403, { error: 'Missing header' });
    if (req.headers.origin && !allowedHosts.has(new URL(req.headers.origin).host)) return json(res, 403, { error: 'Forbidden origin' });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (_) {}
    if (!body || typeof body !== 'object') return json(res, 400, { error: 'Bad request' });
    try {
      const added = registry.add(body);
      const snap = await snapshot({ fresh: true });
      return json(res, 200, { ...added, running: snap.running.some((x) => x.id === added.id) });
    } catch (e) { return json(res, e.status || 500, { error: e.message }); }
  }

  const d = /^\/api\/servers\/([^/]+)\/details$/.exec(url.pathname);
  if (d && req.method === 'GET') {
    const snap = await snapshot();
    const it = findItem(snap, decodeURIComponent(d[1]));
    if (!it) return json(res, 404, { error: 'Unknown server' });
    const probes = it.status === 'running' ? await Promise.all((it.ports || []).slice(0, 6).map((p) => probePort(p.port))) : [];
    let log = null, logNote = null;
    if (it.kind === 'docker') log = await docker.logs(it.container);
    else if (fs.existsSync(path.join(LOGDIR, it.id.split('-')[0] + '.log'))) log = tailFile(path.join(LOGDIR, it.id.split('-')[0] + '.log'));
    else logNote = 'Started from a terminal, so its output stays in that terminal. Servers started or restarted from here keep their output in data/logs.';
    return json(res, 200, { probes, log, logNote });
  }

  const m = /^\/api\/servers\/([^/]+)\/(stop|start|restart|forget|pin|unpin|open-folder|open-editor)$/.exec(url.pathname);
  if (m && req.method === 'POST') {
    if (req.headers['x-controller'] !== '1') return json(res, 403, { error: 'Missing header' });
    if (req.headers.origin && !allowedHosts.has(new URL(req.headers.origin).host)) return json(res, 403, { error: 'Forbidden origin' });
    const id = decodeURIComponent(m[1]);
    if (busy.has(id)) return json(res, 409, { error: 'Another action is already running for this server.' });
    busy.add(id);
    try {
      const fn = { stop: actions.stopServer, start: actions.startServer, restart: actions.restartServer, forget: async (i) => actions.forget(i),
        pin: async (i) => pinTo(i, true), unpin: async (i) => pinTo(i, false), 'open-folder': openFolder, 'open-editor': openEditor }[m[2]];
      const result = await fn(id);
      return json(res, 200, result);
    } catch (e) {
      return json(res, e.status || 500, { error: e.message });
    } finally { busy.delete(id); }
  }

  if (req.method === 'GET') {
    let rel = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = path.normalize(path.join(PUBLIC, rel));
    if (file.startsWith(PUBLIC + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      return fs.createReadStream(file).pipe(res);
    }
  }
  json(res, 404, { error: 'Not found' });
}

const server = http.createServer((req, res) => handle(req, res).catch((e) => json(res, 500, { error: e.message })));
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is already in use — Server Controller may already be running at http://localhost:${PORT}`); process.exit(2); }
  throw e;
});
server.listen(PORT, HOST, () => console.log(`Server Controller running at http://localhost:${PORT}`));
