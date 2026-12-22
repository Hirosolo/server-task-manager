'use strict';
// Small local preferences: pinned projects and the hand-arranged order. Stored in data/prefs.json.
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'data', 'prefs.json');
let cache = null;
const load = () => cache || (cache = (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { return { pins: [] }; } })());
const save = () => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(cache, null, 1)); };
const keyOf = (it) => String(it.dir || it.id).toLowerCase();
const isPinned = (it) => load().pins.includes(keyOf(it));
function setPinned(it, on) {
  const p = load(); const k = keyOf(it);
  p.pins = p.pins.filter((x) => x !== k); if (on) p.pins.push(k); save();
}
const rank = (id) => { const i = (load().order || []).indexOf(id); return i < 0 ? Infinity : i; };
// `ids` is one list as the user arranged it; ids from other lists keep their places after it.
function setOrder(ids) {
  const p = load();
  p.order = [...ids, ...(p.order || []).filter((x) => !ids.includes(x))].slice(0, 200);
  save();
}
function renameIds(map) {
  const p = load();
  if (!p.order) return;
  p.order = [...new Set(p.order.map((x) => map.get(x) || x))];
  save();
}
module.exports = { renameIds, isPinned, setPinned, rank, setOrder };
