'use strict';
// Turns a raw process/port snapshot into "server" entries grouped by the
// command that launched them (e.g. one `pnpm dev` = one entry, even if it
// owns several listening ports).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEV_RUNTIMES = new Set(['node', 'bun', 'deno', 'python', 'pythonw', 'py', 'php', 'php-cgi', 'ruby', 'java', 'dotnet', 'go', 'cargo', 'uvicorn', 'gunicorn', 'hugo', 'npm', 'pnpm', 'yarn']);
const LAUNCHERS = new Set(['node', 'cmd', 'pnpm', 'npm', 'npx', 'yarn', 'bun', 'deno', 'python', 'pythonw', 'py', 'uv', 'poetry', 'dotnet', 'cargo', 'bunx']);
const HIDDEN_NAMES = /^(docker|com\.docker|wslrelay|vpnkit|vmmem|system|idle)/i;
const MARKERS = ['package.json', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml', 'composer.json', 'Gemfile', 'pom.xml', 'build.gradle', '.git'];

const norm = (s) => (s || '').replace(/\//g, '\\');
const exeBase = (p) => path.win32.basename(p || '').replace(/\.(exe|cmd|bat|com)$/i, '').toLowerCase();

function tokenize(s) {
  const out = []; const re = /"([^"]*)"|(\S+)/g; let m;
  while ((m = re.exec(s || ''))) out.push(m[1] !== undefined ? m[1] : m[2]);
  return out;
}

// `cmd.exe /d /s /c "<inner>"` -> inner
function unwrapCmd(cmd) {
  const m = /^\s*"?[^"]*?\bcmd(?:\.exe)?"?\s+((?:\/\w+\s+)*?)\/[ck]\s+([\s\S]*)$/i.exec(cmd || '');
  if (!m) return cmd;
  let inner = m[2].trim();
  const quotes = (inner.match(/"/g) || []).length;
  if (inner.length > 1 && inner.startsWith('"') && inner.endsWith('"') && (/\/s\b/i.test(m[1]) || quotes > 2 || !/\.(exe|cmd|bat|com)"$/i.test(inner))) inner = inner.slice(1, -1);
  return inner.trim();
}

function nodeModulesPkg(p) {
  const parts = norm(p).split('\\');
  const i = parts.lastIndexOf('node_modules');
  if (i < 0 || i + 1 >= parts.length) return null;
  const name = parts[i + 1];
  if (name.startsWith('@') && parts[i + 2]) return name + '/' + parts[i + 2];
  return name === '.bin' ? (parts[i + 2] || '').replace(/\.(cmd|js)$/i, '') : name;
}

function shortArg(a, dir) {
  if (/^[a-zA-Z]:\\|^\\\\/.test(norm(a))) {
    const pkg = nodeModulesPkg(a);
    if (pkg) return pkg;
    if (dir && norm(a).toLowerCase().startsWith(dir.toLowerCase() + '\\')) return norm(a).slice(dir.length + 1);
    return path.win32.basename(norm(a));
  }
  return /\s/.test(a) ? `"${a}"` : a;
}

function prettyCommand(cmd, dir) {
  const inner = unwrapCmd(cmd);
  const t = tokenize(inner);
  if (!t.length) return '';
  const exe = exeBase(t[0]);
  let rest = t.slice(1);
  let head = exe;
  if ((exe === 'node' || exe === 'bun' || exe === 'deno') && rest[0] && !rest[0].startsWith('-')) {
    const script = norm(rest[0]);
    const b = path.win32.basename(script).toLowerCase();
    const map = { 'npm-cli.js': 'npm', 'npx-cli.js': 'npx', 'pnpm.cjs': 'pnpm', 'pnpm.js': 'pnpm', 'yarn.js': 'yarn', 'yarn.cjs': 'yarn' };
    if (map[b]) { head = map[b]; rest = rest.slice(1); }
    else { head = exe + ' ' + shortArg(rest[0], dir); rest = rest.slice(1); }
  } else if (exe === 'python' || exe === 'pythonw' || exe === 'py') {
    head = 'python';
  }
  const s = [head, ...rest.map((a) => shortArg(a, dir))].join(' ');
  return s.length > 110 ? s.slice(0, 107) + '…' : s;
}

const CLI_SCRIPTS = { 'npm-cli.js': 'npm', 'npx-cli.js': 'npx', 'pnpm.cjs': 'pnpm', 'pnpm.js': 'pnpm', 'yarn.js': 'yarn', 'yarn.cjs': 'yarn' };
// Servers we launched carry a log redirect; drop it so their identity matches the original command.
const stripRedirect = (cmd) => unwrapCmd(cmd || '').replace(/\s*>>\s*"[^"]*[\\/]logs[\\/][0-9a-f]{10}\.log"\s*2>&1\s*$/i, '').trim();

// The same command can be written many ways (quoting, spacing, full path or not, via cmd.exe or not).
// A server's identity is its folder plus what the command means, so a restart keeps the same row.
function serverId(runDir, cmdline) {
  const t = tokenize(stripRedirect(cmdline));
  let head = exeBase(t[0]);
  let rest = t.slice(1);
  if (/^(node|bun|deno)$/.test(head) && rest[0]) {
    const cli = CLI_SCRIPTS[path.win32.basename(norm(rest[0])).toLowerCase()];
    if (cli) { head = cli; rest = rest.slice(1); }
  }
  const key = [head, ...rest.map(norm)].join(' ').toLowerCase();
  return crypto.createHash('sha1').update(norm(runDir).replace(/\\+$/, '').toLowerCase() + '|' + key).digest('hex').slice(0, 10);
}

function findProjectDir(start) {
  if (!start) return null;
  let cur = norm(start).replace(/\\+$/, '');
  const home = (process.env.USERPROFILE || '').toLowerCase();
  for (let i = 0; i < 12; i++) {
    if (!cur || /^[a-zA-Z]:$/.test(cur) || cur.toLowerCase() === home) return null;
    if (/\\windows\\|\\program files/i.test(cur + '\\')) return null;
    for (const m of MARKERS) { try { if (fs.existsSync(path.join(cur, m))) return cur; } catch (_) {} }
    const up = path.win32.dirname(cur);
    if (up === cur) return null;
    cur = up;
  }
  return null;
}

function dirsFromCmd(cmd) {
  const out = [];
  const re = /[a-zA-Z]:\\[^"'<>|*?\r\n]+/g; let m;
  while ((m = re.exec(norm(cmd || '')))) {
    let p = m[0].trim();
    const i = p.toLowerCase().indexOf('\\node_modules\\');
    if (i > 0) { out.push(p.slice(0, i)); continue; }
    out.push(path.win32.dirname(p));
  }
  return out;
}

function gitBranch(dir) {
  try {
    let g = path.join(dir, '.git');
    const st = fs.statSync(g);
    if (st.isFile()) { const m = /gitdir:\s*(.+)/.exec(fs.readFileSync(g, 'utf8')); if (!m) return null; g = path.resolve(dir, m[1].trim()); }
    const head = fs.readFileSync(path.join(g, 'HEAD'), 'utf8').trim();
    const m = /^ref: refs\/heads\/(.+)$/.exec(head);
    return m ? m[1] : head.slice(0, 7) + ' (detached)';
  } catch (_) { return null; }
}
const NON_WEB = new Set([9229, 9230, 24678, 5432, 3306, 6379, 27017, 1433]);   // inspector, vite HMR socket, databases
function primaryPort(ports) {
  const web = ports.filter((p) => !NON_WEB.has(p.port));
  return (web[0] || ports[0] || {}).port || null;
}

const RUNTIME_LABEL = { node: 'Node.js', bun: 'Bun', deno: 'Deno', python: 'Python', pythonw: 'Python', py: 'Python', php: 'PHP', ruby: 'Ruby', java: 'Java', dotnet: '.NET', go: 'Go', cargo: 'Rust', hugo: 'Hugo' };

// What launched it: the package manager if there is one, otherwise the runtime.
function startedWith(command, runtime) {
  const head = String(command || '').split(' ')[0].toLowerCase();
  if (['npm', 'pnpm', 'npx', 'yarn', 'bun', 'bunx'].includes(head)) return head;
  return runtime === 'Node.js' ? 'Node' : runtime || null;
}

function buildServers(raw, selfPid) {
  const byPid = new Map(raw.procs.map((p) => [p.pid, p]));
  const cwdOf = (pid) => (raw.cwd[String(pid)] || '').replace(/\\+$/, '') || null;

  // Never touch ourselves or anything we run inside of.
  const selfChain = new Set();
  for (let c = byPid.get(selfPid), n = 0; c && n < 12; c = byPid.get(c.ppid), n++) selfChain.add(c.pid);

  const isLauncher = (p, child) => {
    if (!p || p.t > child.t) return false;           // pid reuse guard
    const b = exeBase(p.name);
    if (!LAUNCHERS.has(b)) return false;
    if (b === 'cmd') return /\s\/[ck]\s/i.test(p.cmd || '');
    return true;
  };
  const chainOf = (pid) => {
    const chain = [byPid.get(pid)];
    for (let n = 0; n < 10; n++) {
      const cur = chain[chain.length - 1];
      const par = byPid.get(cur.ppid);
      if (!par || selfChain.has(par.pid) || !isLauncher(par, cur)) break;
      chain.push(par);
    }
    return chain; // listener first … root last
  };

  const groups = new Map(); // rootPid -> {root, procs:Set, ports:Map}
  const others = new Map();
  const dockerBackend = [];
  for (const l of raw.listen) {
    const p = byPid.get(l.pid);
    if (!p || l.pid <= 4 || selfChain.has(l.pid)) continue;
    if (HIDDEN_NAMES.test(p.name)) { dockerBackend.push(l.port); continue; }
    const rt = exeBase(p.name);
    const chain = chainOf(l.pid);
    const root = chain[chain.length - 1];
    const wide = !/^(127\.|::1$|localhost)/.test(l.addr);
    if (!DEV_RUNTIMES.has(rt)) {
      const o = others.get(l.pid) || { id: 'other:' + l.pid, pid: l.pid, name: p.name, ports: new Map(), startedAt: p.t };
      o.ports.set(l.port, (o.ports.get(l.port) || false) || wide); others.set(l.pid, o);
      continue;
    }
    const g = groups.get(root.pid) || { root, chain: new Map(), ports: new Map() };
    for (const c of chain) g.chain.set(c.pid, c);
    g.ports.set(l.port, (g.ports.get(l.port) || false) || wide);
    groups.set(root.pid, g);
  }

  const servers = [];
  const usedIds = new Set();
  for (const g of groups.values()) {
    const effCmd = stripRedirect(g.root.cmd);
    const procs = [...g.chain.values()];
    const cands = [cwdOf(g.root.pid), ...procs.map((p) => cwdOf(p.pid)), ...procs.flatMap((p) => dirsFromCmd(p.cmd))].filter(Boolean);
    let dir = null;
    for (const c of cands) { dir = findProjectDir(c); if (dir) break; }
    const fallbackDir = cwdOf(g.root.pid) || cands[0] || null;
    const projectDir = dir;                      // a real project root, or null
    const runDir = cwdOf(g.root.pid) || dir || fallbackDir;   // where to re-run from
    const listenerProc = procs[0];
    // Everything under the root launcher (workers, watchers) counts toward memory/CPU.
    const tree = new Set([g.root.pid]);
    for (let grew = true; grew;) { grew = false; for (const p of raw.procs) if (!tree.has(p.pid) && tree.has(p.ppid) && p.t >= (byPid.get(p.ppid)?.t || 0) && !selfChain.has(p.pid)) { tree.add(p.pid); grew = true; } }
    const members = [...tree].map((pid) => byPid.get(pid)).filter(Boolean);
    const rt = exeBase(listenerProc.name);
    const label = RUNTIME_LABEL[rt] || rt;
    let id = serverId(runDir, effCmd);
    if (usedIds.has(id)) id += '-' + g.root.pid;
    usedIds.add(id);
    servers.push({
      id, kind: 'process', status: 'running',
      name: projectDir ? path.win32.basename(projectDir) : (runDir ? path.win32.basename(runDir) || runDir : label),
      dir: projectDir || runDir || null,
      runDir,
      command: prettyCommand(effCmd || listenerProc.cmd || '', projectDir || runDir),
      cmdline: effCmd,
      runtime: label,
      startedWith: startedWith(prettyCommand(effCmd || listenerProc.cmd || '', projectDir || runDir), label),
      ports: [...g.ports].map(([port, wide]) => ({ port, wide })).sort((a, b) => a.port - b.port),
      startedAt: g.root.t || listenerProc.t,
      rootPid: g.root.pid,
      pids: procs.map((p) => ({ pid: p.pid, t: p.t })),
      restartable: !!runDir && !!effCmd,
      branch: projectDir ? gitBranch(projectDir) : null,
      primaryPort: primaryPort([...g.ports].map(([port]) => ({ port })).sort((a, b) => a.port - b.port)),
      memBytes: members.reduce((a, p) => a + (p.ws || 0), 0),
      cpuSecs: members.reduce((a, p) => a + (p.cpu || 0), 0),
      procCount: members.length,
      procs: members.map((p) => ({ pid: p.pid, name: p.name.replace(/\.exe$/i, ''), mem: p.ws || 0 })).sort((a, b) => b.mem - a.mem),
    });
  }
  servers.sort((a, b) => a.name.localeCompare(b.name) || a.ports[0].port - b.ports[0].port);

  const otherList = [...others.values()].map((o) => ({
    id: o.id, kind: 'other', status: 'running', name: o.name.replace(/\.exe$/i, ''), pid: o.pid,
    ports: [...o.ports].map(([port, wide]) => ({ port, wide })).sort((a, b) => a.port - b.port),
  })).sort((a, b) => a.name.localeCompare(b.name));

  return { servers, others: otherList, dockerBackendPorts: new Set(dockerBackend) };
}

module.exports = { buildServers, prettyCommand, unwrapCmd, findProjectDir, serverId, startedWith, gitBranch };
