'use strict';
const $ = (s) => document.querySelector(s);
const lists = { running: $('#running'), stopped: $('#stopped'), others: $('#others') };
const rows = new Map();        // id -> {el, sig, item, list}
const pending = new Map();     // id -> 'stop'|'restart'|'start'
const errors = new Map();      // id -> message
const detailsCache = new Map();// id -> {probes, log, logNote, at}
let data = null, query = '', failures = 0, timer = null, drawerId = null, drawerSig = '', armTimer = null, armed = false;

const I = (p) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const ICON = {   // Lucide (ISC)
  restart: I('<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>'),
  stop: I('<rect width="14" height="14" x="5" y="5" rx="2"/>'),
  play: I('<polygon points="6 3 20 12 6 21 6 3"/>'),
  ext: I('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
};
const GRIP = I([6, 12, 18].map((y) => `<circle cx="9" cy="${y}" r="1.5"/><circle cx="15" cy="${y}" r="1.5"/>`).join(''));
const PIN = '<svg class="pin" viewBox="0 0 24 24" aria-label="Pinned"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const home = (p) => (p || '').replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

const roll = (t) => `<span class="roll"><span data-t="${esc(t)}">${esc(t)}</span></span>`;
function ago(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60); if (m < 60) return m + 'm';
  const h = Math.floor(m / 60); if (h < 48) return h + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  return Math.floor(h / 24) + 'd';
}
const bytes = (n) => !n ? '' : n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB';
const labelOf = (it) => !it ? '' : it.kind === 'docker' && it.project ? `${it.project} / ${it.service || it.name}` : it.name;
const urlOf = (it) => { const p = it.primaryPort ?? it.ports?.[0]?.port; return p ? `http://localhost:${p}` : null; };
const find = (id) => data && [...data.running, ...data.stopped].find((x) => x.id === id);

/* Lusion flip-letter title */
function flip(el, text) {
  if (text.length > 16) { el.classList.remove('fl'); el.textContent = text; return; }   // long names stay plain so they can wrap
  el.classList.add('fl');
  el.setAttribute('aria-label', text);
  el.textContent = '';
  [...text].forEach((ch, i) => {
    const col = document.createElement('span');
    col.setAttribute('aria-hidden', 'true');
    col.style.cssText = 'display:flex;flex-direction:column;transform:translateY(0);will-change:transform';
    col.innerHTML = Array(4).fill(`<span style="display:block;height:1.1em;white-space:pre">${esc(ch)}</span>`).join('');
    el.append(col);
    if (!reduced) col.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-75%)' }].reverse(), { duration: 1250, delay: i * 45, easing: 'cubic-bezier(.9,0,.1,1)', fill: 'backwards' });
  });
}

function toast(msg, action) {
  const t = document.createElement('div');
  t.className = 'toast'; t.setAttribute('role', 'status');
  t.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) { const b = document.createElement('button'); b.type = 'button'; b.textContent = action.label; b.onclick = () => { t.remove(); action.run(); }; t.append(b); }
  $('#toasts').append(t);
  setTimeout(() => t.remove(), Math.max(action ? 8000 : 4000, msg.length * 60));
}

async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
const post = () => ({ method: 'POST', headers: { 'X-Controller': '1' } });
const call = (id, verb) => api(`/api/servers/${encodeURIComponent(id)}/${verb}`, post());

function matches(it) {
  if (!query) return true;
  const hay = [it.name, it.dir, it.branch, it.startedWith, it.project, it.service, ...(it.ports || []).map((p) => p.port)].join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}

/* ---------- rows ---------- */
const NONE = '<span class="none">—</span>';
const stateOf = (it, state) => ({ stop: 'Stopping…', restart: 'Restarting…', start: 'Starting…' }[state] || (it.status === 'running' ? 'Running' : it.failed ? 'Failed' : 'Stopped'));
// Every row shows the same fields in the same order; a missing value stays as a dash.
function rowHtml(it, state) {
  const running = it.status === 'running';
  const label = labelOf(it);
  const url = running ? urlOf(it) : null;
  const port = it.primaryPort ?? it.ports?.[0]?.port;
  const extra = (it.ports?.length || 0) - 1;
  const portText = port ? `:${port}${extra > 0 ? `<small>+${extra}</small>` : ''}` : '';
  const access = running && it.ports?.length ? (it.ports.some((p) => p.wide) ? '<span class="net" title="Reachable from other devices on your network">On network</span>' : 'This PC only') : NONE;
  const field = (k, v, cls = '') => `<div class="${cls}"><dt>${k}</dt><dd>${v || NONE}</dd></div>`;
  const dis = state ? 'disabled' : '';
  const off = state || !running ? 'disabled' : '';
  const err = errors.get(it.id);
  return `
    <div class="main">
      <button type="button" class="grip" data-grip aria-label="Move ${esc(label)}. Drag, or press up and down arrows" title="Drag to rearrange">${GRIP}</button>
      <button type="button" class="name-btn" data-act="details" aria-haspopup="dialog" aria-label="Details for ${esc(label)}"><span class="dot" aria-hidden="true"></span><span class="name">${esc(label)}</span></button>
      <span class="state">${stateOf(it, state)}</span>
    </div>
    <div class="side"><div class="acts">
      <button type="button" class="pill" data-act="view" ${url && !state ? '' : 'disabled'} aria-label="View ${esc(label)} in browser">View${ICON.ext}</button>
      <button type="button" class="round" data-act="restart" ${off} ${state === 'restart' ? 'aria-busy="true"' : ''} aria-label="Restart ${esc(label)}" title="Restart">${ICON.restart}</button>
      ${running ? `<button type="button" class="round danger" data-act="stop" ${dis} aria-label="Stop ${esc(label)}" title="Stop">${ICON.stop}</button>`
        : `<button type="button" class="round go" data-act="start" ${dis} aria-label="Start ${esc(label)}" title="Start">${ICON.play}</button>`}
      <button type="button" class="round pin-btn" data-act="pin" aria-pressed="${!!it.pinned}" aria-label="Pin ${esc(label)} to the top" title="${it.pinned ? 'Unpin' : 'Pin to top'}">${PIN}</button>
    </div></div>
    <dl class="fields">
      ${field('Folder', it.dir ? `<span title="${esc(it.dir)}">${esc(home(it.dir))}</span>` : '', 'f-dir')}
      ${field('Branch', it.branch ? `<span class="mono" title="${esc(it.branch)}">${esc(it.branch)}</span>` : '')}
      ${field('Started with', esc(it.startedWith || ''))}
      ${field('Port', port ? (url ? `<a class="port" href="${esc(url)}" target="_blank" rel="noopener" title="Open ${esc(url)}">${portText}</a>` : `<span class="port">${portText}</span>`) : '')}
      ${field('Uptime', '<span data-up></span>')}
      ${field('Memory · CPU', '<span data-live></span>')}
      ${field('Access', access)}
    </dl>
    ${err ? `<div class="row-msg" role="alert"><div><div>${esc(err.split('\n')[0])}</div>${err.includes('\n') ? `<pre>${esc(err.split('\n').slice(1).join('\n'))}</pre>` : ''}</div><button type="button" data-act="dismiss">Dismiss</button></div>` : ''}`;
}
function compactHtml(it) {
  return `<div class="main"><div class="name-btn"><span class="dot"></span><span class="name">${esc(it.name)}</span></div></div>
    <div class="side">${(it.ports || []).map((p) => `<span class="port">:${p.port}</span>`).join('')}</div>`;
}

// Live numbers update in place (tickUptimes) so rows aren't rebuilt, which would drop hover and keyboard focus.
const VOLATILE = new Set(['lastSeen', 'startedAt', 'cpuSecs', 'cpuPct', 'memBytes', 'procs', 'procCount', 'detail']);
const stable = (it) => Object.fromEntries(Object.entries(it).filter(([k]) => !VOLATILE.has(k)));

function sync(listEl, items, compact) {
  const keep = new Set(); let prev = null;
  for (const it of items) {
    const key = it.id; keep.add(key);
    const state = pending.get(key) || '';
    const sig = JSON.stringify([stable(it), state, errors.get(key) || '']);
    let r = rows.get(key);
    if (!r || r.sig !== sig || r.list !== listEl) {
      const el = document.createElement('li');
      el.className = 'row' + (it.status === 'stopped' ? ' stopped' : '') + (it.failed ? ' failed' : '') + (state ? ' working' : '');
      el.dataset.id = key;
      el.innerHTML = compact ? compactHtml(it) : rowHtml(it, state);
      if (r && r.list === listEl && r.el.parentNode) r.el.replaceWith(el);
      else if (r) leave(r.el);   // moved to another list: fade out here, fade in there
      r = { el, sig, item: it, list: listEl }; rows.set(key, r);
    } else r.item = it;
    const want = prev ? prev.nextSibling : listEl.firstChild;
    if (r.el !== want) listEl.insertBefore(r.el, want);
    prev = r.el;
  }
  for (const [k, r] of rows) if (r.list === listEl && !keep.has(k)) {
    rows.delete(k);
    leave(r.el);
  }
}

/* ---------- motion: rows fade in, fade out where they were, and glide to new places ---------- */
const EASE = 'cubic-bezier(.2,.7,.2,1)';
let filtering = false;
const positions = () => new Map([...rows].map(([k, r]) => [k, r.el.getBoundingClientRect().top + scrollY]));
function leave(el) {
  if (filtering || reduced || !el.offsetParent) return el.remove();
  const { offsetTop: top, offsetLeft: left, offsetWidth: width } = el;
  Object.assign(el.style, { position: 'absolute', top: top + 'px', left: left + 'px', width: width + 'px', pointerEvents: 'none' });
  el.classList.add('leaving'); el.setAttribute('aria-hidden', 'true');
  el.parentNode.append(el);
  el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-24px)' }], { duration: 320, easing: EASE, fill: 'forwards' });
  setTimeout(() => { el.remove(); hideEmpty(); }, 320);
}
function play(before) {
  if (reduced) return;
  let n = 0;
  for (const [k, r] of rows) {
    if (!before.has(k)) {
      r.el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: Math.min(n++, 8) * 40, easing: EASE, fill: 'backwards' });
    } else {
      const dy = before.get(k) - (r.el.getBoundingClientRect().top + scrollY);
      if (Math.abs(dy) > 1) r.el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 320, easing: EASE });
    }
  }
}
function filterTo(value) {
  query = value.trim();
  filtering = true; render(); filtering = false;
}

/* ---------- drag to rearrange ---------- */
let drag = null;
// A row moves only within its own list and its own group (pinned stay above the rest).
const peers = (id) => {
  const r = rows.get(id);
  return [...r.list.querySelectorAll('li.row:not(.leaving)')].filter((el) => !!rows.get(el.dataset.id)?.item.pinned === !!r.item.pinned);
};
async function saveOrder(listEl, ids, before) {
  const name = listEl === lists.running ? 'running' : 'stopped';
  data[name].sort((a, b) => (ids.indexOf(a.id) + 1 || 1e9) - (ids.indexOf(b.id) + 1 || 1e9));
  data[name].sort((a, b) => !!b.pinned - !!a.pinned);
  render(before);
  try { await api('/api/order', { method: 'POST', headers: { 'X-Controller': '1', 'content-type': 'application/json' }, body: JSON.stringify({ ids: data[name].map((x) => x.id) }) }); }
  catch (e) { toast(e.message); }
}
function moveTo(id, to) {
  const list = rows.get(id).list, ids = peers(id).map((el) => el.dataset.id), from = ids.indexOf(id);
  if (to < 0 || to >= ids.length || to === from) return false;
  const before = positions();
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  saveOrder(list, ids, before);
  return true;
}
document.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('[data-grip]');
  if (!grip || e.button !== 0 || drag || query) return;
  e.preventDefault();
  const el = grip.closest('li.row'), group = peers(el.dataset.id), from = group.indexOf(el);
  drag = { id: el.dataset.id, el, group, from, to: from, y: e.clientY + scrollY, mids: group.map((x) => x.offsetTop + x.offsetHeight / 2), h: el.offsetHeight };
  el.classList.add('dragging'); document.body.classList.add('sorting');
});
addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dy = e.clientY + scrollY - drag.y, mid = drag.mids[drag.from] + dy;
  drag.el.style.transform = `translateY(${dy}px)`;
  drag.to = drag.mids.filter((m, i) => i !== drag.from && m < mid).length;
  drag.group.forEach((x, i) => {
    if (i === drag.from) return;
    const shift = i > drag.from && i <= drag.to ? -drag.h : i < drag.from && i >= drag.to ? drag.h : 0;
    x.style.transform = shift ? `translateY(${shift}px)` : '';
  });
});
function drop(cancel) {
  if (!drag) return;
  const d = drag; drag = null;
  const before = positions();
  d.group.forEach((x) => { x.style.transition = 'none'; x.style.transform = ''; });
  d.el.classList.remove('dragging'); document.body.classList.remove('sorting');
  const ids = d.group.map((x) => x.dataset.id);
  if (!cancel && d.to !== d.from) { ids.splice(d.to, 0, ids.splice(d.from, 1)[0]); saveOrder(rows.get(d.id).list, ids, before); }
  else render(before);
  requestAnimationFrame(() => d.group.forEach((x) => { x.style.transition = ''; }));
}
addEventListener('pointerup', () => drop(false));
addEventListener('pointercancel', () => drop(true));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drag) return drop(true);
  const grip = e.target.closest?.('[data-grip]');
  if (!grip || query || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const id = grip.closest('li.row').dataset.id;
  const at = peers(id).findIndex((el) => el.dataset.id === id);
  if (moveTo(id, at + (e.key === 'ArrowUp' ? -1 : 1))) rows.get(id).el.querySelector('[data-grip]').focus();
});

function hideEmpty() {
  $('#sec-stopped').hidden = !lists.stopped.children.length;
  $('#sec-others').hidden = !lists.others.children.length;
}

function tickUptimes() {
  for (const r of rows.values()) {
    const it = r.item, up = r.el.querySelector('[data-up]'), live = r.el.querySelector('[data-live]');
    if (up) up.textContent = it.status === 'running' && it.startedAt ? ago(Date.now() - it.startedAt) : '—';
    if (live) live.textContent = it.status === 'running' && it.memBytes ? `${bytes(it.memBytes)} · ${it.cpuPct != null ? it.cpuPct + '%' : '—'}` : '—';
  }
  const d = $('#d-up'); const it = drawerId && find(drawerId);
  if (d && it && it.startedAt) d.textContent = ago(Date.now() - it.startedAt);
}

function render(from) {
  if (!data || drag) return;   // a poll must not reshuffle rows mid-drag
  const before = from || positions();
  const run = data.running.filter(matches), stop = data.stopped.filter(matches), oth = data.others.filter(matches);
  $('#skeleton').hidden = true;
  sync(lists.running, run); sync(lists.stopped, stop); sync(lists.others, oth, true);
  $('#c-running').textContent = run.length || '';
  $('#c-stopped').textContent = stop.length || '';
  $('#c-others').textContent = oth.length || '';
  const em = $('#empty-running');
  em.hidden = run.length > 0;
  em.firstElementChild.textContent = data.running.length ? 'Nothing matches that filter' : 'Nothing is running';
  em.lastElementChild.hidden = !!data.running.length;
  hideEmpty();
  const n = data.running.length, mem = data.running.reduce((a, s) => a + (s.memBytes || 0), 0);
  $('#summary').textContent = n ? `${n} running${mem ? ' · ' + bytes(mem) + ' in use' : ''}` : 'All quiet. Nothing running right now.';
  const local = data.running.filter((s) => s.kind === 'process');
  const sa = $('#stopall');
  sa.hidden = local.length < 2;
  if (!armed) sa.textContent = 'Stop all';
  const dn = $('#docker-note');
  dn.hidden = data.docker.available;
  if (!data.docker.available) dn.textContent = 'Docker is offline';
  tickUptimes();
  document.body.classList.toggle('filtering', !!query);
  play(before);
  $('#q-sr').textContent = query ? `${run.length + stop.length + oth.length} servers match` : '';
  renderDrawer();
}

/* ---------- drawer ---------- */
function procList(it) {
  if (!it.procs?.length) return '';
  return `<div class="proc">${it.procs.slice(0, 8).map((p) => `<span>${esc(p.name)}</span><span>${p.pid}</span><span>${bytes(p.mem)}</span>`).join('')}</div>${it.procs.length > 8 ? `<p class="hint">and ${it.procs.length - 8} more</p>` : ''}`;
}
function probeHtml(it) {
  const d = detailsCache.get(it.id);
  if (it.status !== 'running') return '';
  if (!d) return '<p class="hint">Checking…</p>';
  return d.probes.map((p) => {
    const link = `http://localhost:${p.port}`;
    let res;
    if (p.http) { const ok = p.status < 400; res = `<span class="${ok ? 'tone-ok' : 'tone-warn'}">${p.status}</span><b>${esc(p.title || (p.location ? '→ ' + p.location : 'Responding'))}</b><span class="hint">${p.ms} ms${p.server ? ' · ' + esc(p.server) : ''}</span>`; }
    else res = `<span class="tone-warn">No web page</span><span class="hint">${esc(p.error || '')}</span>`;
    return `<div class="chk"><a class="mono" href="${link}" target="_blank" rel="noopener" style="color:var(--light)">:${p.port}</a>${res}</div>`;
  }).join('');
}
function drawerHtml(it) {
  const running = it.status === 'running', state = pending.get(it.id) || '', dis = state ? 'disabled' : '', off = state || !running ? 'disabled' : '';
  const label = labelOf(it), url = running ? urlOf(it) : null, d = detailsCache.get(it.id), docker = it.kind === 'docker';
  const link = (act, t, on, extra = '') => `<li><button type="button" class="link-row ${extra}" data-act="${act}" ${on ? '' : 'disabled'}>${roll(t)}</button></li>`;
  const command = docker ? it.image : it.cmdline || it.command;
  const pid = docker ? it.containerId : running ? it.rootPid : null;
  return `
    <div><div class="d-kicker">${docker ? 'Docker container' : 'Project'}</div><h2 class="d-title" id="d-title">${esc(label)}</h2>
      <div class="d-status"><span class="dot" style="${running ? '' : `background:var(${it.failed ? '--red' : '--gray'});box-shadow:none`}"></span><span>${stateOf(it, state)}${running ? ' · up <span id="d-up"></span>' : it.failed ? ' · ' + esc(it.failed.split('\n')[0]) : ''}</span></div></div>
    <div class="d-actions">
      <button type="button" class="pill" data-act="view" ${url ? '' : 'disabled'}>View${ICON.ext}</button>
      <button type="button" class="pill ghost" data-act="restart" ${off}>${ICON.restart}${roll('Restart')}</button>
      ${running ? `<button type="button" class="pill ghost" data-act="stop" ${dis}>${ICON.stop}${roll('Stop')}</button>`
        : `<button type="button" class="pill ghost" data-act="start" ${dis}>${ICON.play}${roll('Start')}</button>`}
    </div>
    <ul class="links">
      ${link('folder', 'Open folder', it.dir)}
      ${link('editor', 'Open in VS Code', it.dir && data.capabilities?.editor)}
      ${link('copy', 'Copy URL', url)}
      ${!running && !docker ? link('forget', 'Forget this server', true, 'warn') : ''}
    </ul>
    <div class="d-sec"><h3>Process</h3><dl class="kv">
      <dt>${docker ? 'Image' : 'Full command'}</dt><dd class="mono">${esc(command || '—')}</dd>
      <dt>${docker ? 'Container ID' : 'Process ID'}</dt><dd class="mono">${esc(pid || '—')}</dd>
    </dl></div>
    <div class="d-sec"><h3>Web check</h3>${running ? probeHtml(it) + (d ? '<p class="hint" style="margin-top:8px"><button type="button" class="text-btn" data-act="recheck" style="min-block-size:32px;padding:0">Check again</button></p>' : '') : '<p class="hint">—</p>'}</div>
    <div class="d-sec"><h3>Stop will end</h3>${!running ? '<p class="hint">—</p>' : docker ? `<p class="hint">The container ${esc(it.container)}</p>` : procList(it)}</div>
    <div class="d-sec"><h3>Recent output</h3>${d ? (d.log ? `<pre class="logbox">${esc(d.log)}</pre>` : `<p class="hint">— ${esc(d.logNote || 'No output yet.')}</p>`) : '<p class="hint">Loading…</p>'}</div>`;
}
function renderDrawer() {
  const body = $('#d-body');
  if (!drawerId || drawerId === ADD) return;
  const it = find(drawerId);
  if (!it) { closeDrawer(); return; }
  const sig = JSON.stringify([stable(it), Math.round((it.memBytes || 0) / 2e7), pending.get(it.id), detailsCache.get(it.id)?.at]);
  if (sig === drawerSig) return;
  drawerSig = sig;
  const sc = $('.d-inner').scrollTop;
  body.innerHTML = drawerHtml(it);
  $('.d-inner').scrollTop = sc;
  tickUptimes();
}
async function loadDetails(id, force) {
  if (!force && detailsCache.get(id) && Date.now() - detailsCache.get(id).at < 15000) return;
  if (force) detailsCache.delete(id), renderDrawer();
  try { const d = await api(`/api/servers/${encodeURIComponent(id)}/details`); detailsCache.set(id, { ...d, at: Date.now() }); }
  catch (e) { detailsCache.set(id, { probes: [], log: null, logNote: e.message, at: Date.now() }); }
  renderDrawer();
}
let lastFocus = null;
function showDrawer(focus) {
  $('#drawer').setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => requestAnimationFrame(() => { document.body.classList.add('open', 'locked'); $(focus).focus({ preventScroll: true }); }));
}
function openDrawer(id) {
  const it = find(id); if (!it) return;
  lastFocus = document.activeElement;
  drawerId = id; drawerSig = '';
  $('#d-body').innerHTML = '';
  const inner = $('#d-body'); inner.className = 'd-inner'; // body is the scroller
  renderDrawer();
  showDrawer('#drawer');
  loadDetails(id);
  const t = $('#d-title'); if (t) flip(t, labelOf(it));
}
function closeDrawer() {
  if (!drawerId) return;
  drawerId = null;
  document.body.classList.remove('open', 'locked');
  $('#drawer').setAttribute('aria-hidden', 'true');
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
}

/* ---------- add by hand ---------- */
const ADD = '+add';
const host = window.chrome?.webview;   // the Windows app can open a folder picker; a browser cannot give a full path
function addHtml() {
  const input = (name, label, hint, extra = '') => `<label class="f"><span>${label}</span><input name="${name}" type="text" autocomplete="off" spellcheck="false" placeholder="${hint}" ${extra}></label>`;
  return `<div><div class="d-kicker">By hand</div><h2 class="d-title" id="d-title">Add server</h2></div>
    <form id="add-form" novalidate>
      <div class="pick">${input('folder', 'Project folder', 'C:\\code\\my-site', 'class="mono"')}${host ? '<button type="button" class="pill ghost" id="browse">Browse</button>' : ''}</div>
      ${input('command', 'Start command', 'npm run dev', 'class="mono"')}
      ${input('port', 'Port (optional)', '3000', 'inputmode="numeric"')}
      ${input('name', 'Name (optional)', 'Folder name')}
      <p class="form-err" role="alert" hidden></p>
      <button type="submit" class="pill">Add to list</button>
      <p class="hint">It appears under Stopped, ready to start. If it is already running, its row is kept.</p>
    </form>`;
}
function openAdd() {
  lastFocus = document.activeElement;
  drawerId = ADD; drawerSig = '';
  $('#d-body').innerHTML = addHtml();
  showDrawer('#add-form input');
}
$('#add').addEventListener('click', openAdd);
document.addEventListener('click', (e) => { if (e.target.id === 'browse') host.postMessage('pick-folder'); });
host?.addEventListener('message', (e) => {
  const input = $('#add-form [name=folder]');
  if (input && String(e.data).startsWith('folder:')) input.value = String(e.data).slice(7);
});
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'add-form') return;
  e.preventDefault();
  const form = e.target, b = form.querySelector('[type=submit]'), err = form.querySelector('.form-err');
  b.disabled = true; err.hidden = true;
  try {
    const r = await api('/api/add', { method: 'POST', headers: { 'X-Controller': '1', 'content-type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    if (form.isConnected) closeDrawer();
    await refresh(true);
    toast(r.running ? 'Already running, so its row is kept' : `${labelOf(find(r.id))} added`, r.running ? null : { label: 'Start', run: () => act(r.id, 'start') });
  } catch (x) { err.textContent = x.message; err.hidden = false; b.disabled = false; }
});

/* ---------- data ---------- */
async function refresh(fresh) {
  try {
    data = await api('/api/servers' + (fresh ? '?fresh=1' : ''));
    failures = 0; $('#banner').hidden = true;
    render();
  } catch (e) {
    failures++;
    if (failures >= 2) { const b = $('#banner'); b.hidden = false; b.textContent = 'Can’t reach the Server Controller backend. Is node server.js still running? Retrying…'; }
  }
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(async () => { if (!document.hidden) await refresh(); schedule(); }, document.hasFocus() ? 4000 : 15000);
}
addEventListener('focus', async () => { await refresh(); schedule(); });
const invalidate = (id) => { const r = rows.get(id); if (r) r.sig = ''; drawerSig = ''; };

async function act(id, verb, quiet) {
  const it = find(id) || rows.get(id)?.item;
  const label = labelOf(it) || id;
  errors.delete(id);
  pending.set(id, verb); invalidate(id); render();
  try {
    await call(id, verb);
    if (!quiet) toast({ stop: `${label} stopped`, restart: `${label} restarted`, start: `${label} started` }[verb],
      verb === 'stop' && it?.kind === 'process' ? { label: 'Undo', run: () => act(id, 'start') } : null);
  } catch (e) { errors.set(id, e.message); if (drawerId === id) toast(e.message.split('\n')[0]); }
  finally { pending.delete(id); invalidate(id); detailsCache.delete(id); await refresh(true); invalidate(id); render(); if (drawerId === id) loadDetails(id); }
}

async function simple(id, verb, okMsg) {
  try { await call(id, verb); if (okMsg) toast(okMsg); } catch (e) { toast(e.message); }
  await refresh(true);
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const li = b.closest('li.row');
  const id = li ? li.dataset.id : drawerId;
  const it = id && find(id);
  const verb = b.dataset.act;
  if (verb === 'details') return openDrawer(id);
  if (verb === 'dismiss') { errors.delete(id); invalidate(id); return render(); }
  if (verb === 'view') { const u = urlOf(it); if (u) window.open(u, '_blank', 'noopener'); return; }
  if (['restart', 'stop', 'start'].includes(verb)) return act(id, verb);
  if (verb === 'folder') return simple(id, 'open-folder');
  if (verb === 'editor') return simple(id, 'open-editor', 'Opening in VS Code');
  if (verb === 'pin') return simple(id, it.pinned ? 'unpin' : 'pin');
  if (verb === 'forget') { await simple(id, 'forget', 'Forgotten'); return closeDrawer(); }
  if (verb === 'recheck') return loadDetails(id, true);
  if (verb === 'copy') { try { await navigator.clipboard.writeText(urlOf(it)); toast('Copied ' + urlOf(it)); } catch (_) { toast('Couldn’t copy. Select it from the page address instead.'); } }
});
$('#back').addEventListener('click', closeDrawer);
$('#d-close').addEventListener('click', closeDrawer);
$('#refresh').addEventListener('click', async () => { const b = $('#refresh'); b.disabled = true; b.setAttribute('aria-busy', 'true'); await refresh(true); b.disabled = false; b.removeAttribute('aria-busy'); });
$('#stopall').addEventListener('click', async () => {
  const sa = $('#stopall'), local = data.running.filter((s) => s.kind === 'process');
  if (!armed) { armed = true; sa.textContent = `Stop ${local.length}? Click again`; sa.classList.add('arm'); armTimer = setTimeout(() => { armed = false; sa.classList.remove('arm'); render(); }, 4000); return; }
  clearTimeout(armTimer); armed = false; sa.classList.remove('arm'); sa.textContent = 'Stop all';
  const ids = local.map((s) => s.id);
  await Promise.all(ids.map((id) => act(id, 'stop', true)));
  toast(`Stopped ${ids.length} servers`, { label: 'Undo', run: () => ids.forEach((id) => act(id, 'start', true)) });
});
let prevQ = '';
function paintQ() {
  const q = $('#q'), v = q.value;
  let k = 0; while (k < v.length && k < prevQ.length && v[k] === prevQ[k]) k++;   // letters past the shared prefix are new
  const g = $('#ghost'); g.textContent = '';
  [...v].forEach((ch, i) => { const s = document.createElement('i'); s.textContent = ch; if (i >= k && !reduced) { s.className = 'n'; s.style.animationDelay = (i - k) * 15 + 'ms'; } g.append(s); });
  g.scrollLeft = q.scrollLeft; prevQ = v;
  $('#sclear').hidden = !v;
}
$('#q').addEventListener('input', (e) => { paintQ(); filterTo(e.target.value); });
$('#q').addEventListener('scroll', () => { $('#ghost').scrollLeft = $('#q').scrollLeft; });
$('#sclear').addEventListener('click', () => { const q = $('#q'); q.value = ''; paintQ(); filterTo(''); q.focus(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (drawerId) return closeDrawer(); if (document.activeElement === $('#q')) { $('#q').value = ''; paintQ(); filterTo(''); $('#q').blur(); } }
  if (e.key === '/' && !drawerId && document.activeElement !== $('#q') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $('#q').focus(); }
  if (e.key === 'Tab' && drawerId) {   // keep focus inside the open drawer
    const f = [...$('#drawer').querySelectorAll('button:not(:disabled),a[href],input')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === $('#drawer'))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(tickUptimes, 1000);
/* ---------- scroll progress (replaces the native scrollbar) ---------- */
function paintProgress() {
  const max = document.documentElement.scrollHeight - innerHeight, bar = $('#progress');
  bar.hidden = max <= 1;
  if (!bar.hidden) bar.firstElementChild.style.transform = `scaleY(${Math.min(1, Math.max(0, scrollY / max))})`;
}
addEventListener('scroll', paintProgress, { passive: true });
addEventListener('resize', paintProgress);
new ResizeObserver(paintProgress).observe(document.body);   // the page grows and shrinks as servers come and go
refresh().then(schedule);
