/* explorer/rom.js - read a user's own ROM image in the browser (nothing is uploaded; no network use).
 * Hand-written, loaded by index.html through <script> (works from file://) and by tests/test_explorer_rom.mjs
 * through require(). Ports tools/catalog_roms.py (ident, descriptor walk, checksum) and the map / constant
 * decoding rules of tools/build_explorer.py (_axis, _decode_map, eval_equation, out_cals).
 *
 * ECU_ROM.analyse(bytes, ECU) -> {size, ident, descriptors, active, oem_update, checksum_ok, supported, reason, result}
 * result (only when supported): {maps: {id: override}, cals: {id: override}, changed_maps, changed_cals, warnings}
 */
(function (root) {
'use strict';

function be16(b, a) { return (b[a] << 8) | b[a + 1]; }
function le16(b, a) { return b[a] | (b[a + 1] << 8); }
function hex(v, w) { var s = v.toString(16).toUpperCase(); while (s.length < (w || 4)) s = '0' + s; return s; }

// 32-bit FNV-1a, same as fnv32() in tools/build_explorer.py
function fnv32(b, n) {
  var h = 0x811C9DC5;
  for (var i = 0; i < n; i++) { h = (h ^ b[i]) >>> 0; h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

// ------------------------------------------------------------------ ident (catalog_roms.decode_ident)
var IDENT = /(\d{3}\/\d{3}) ?(\d{4})(\d{10})(\d{10})(\d{7})(\d{3})(\d{3}\.\d{2})?/;
function rev(s) { return s.split('').reverse().join(''); }
function decodeIdent(b) {
  var s = '', i, CH = 8192;
  for (i = 0; i < b.length; i += CH) s += String.fromCharCode.apply(null, Array.prototype.slice.call(b, i, i + CH));
  var m = IDENT.exec(s);
  if (!m) return null;
  return { ident_offset: m.index, ident_prefix: m[1] + ' ' + m[2], bosch_hw: rev(m[3]), bosch_sw: rev(m[4]), bmw_hw: rev(m[5]),
    ident_x: rev(m[6]), data_ver: m[7] || 'nodata' };
}

// ------------------------------------------------------------------ descriptors (catalog_roms.walk_descriptors)
function walkDescriptors(b) {
  if (b.length !== 65536) return { active: null, descs: [] };
  var start = le16(b, 0x40B4) - 0x0F, steps = le16(b, 0x40B6), sumStart = le16(b, 0x40AC);
  if (!(start >= 0xF000 && start <= 0xFFF0) || !(steps >= 1 && steps <= 32) || !(sumStart >= 0x8000 && sumStart < 0xFFF0)) return { active: null, descs: [] };
  var descs = [], a = start, k, i;
  for (k = 0; k < steps; k++) {
    a -= 0x10;
    var blank = true;
    for (i = 0; i < 16; i++) if (b[a + i] !== 0xFF) { blank = false; break; }
    if (blank) break;
    var w = [], ok = true;
    for (i = 0; i < 5; i++) w.push(be16(b, a + i * 2));
    for (i = 0; i < 5; i++) if (!(w[i] >= sumStart && w[i] <= 0xFFFF)) ok = false;
    if (!ok || w[4] <= w[0]) continue;
    var sum = 0, end = w[4];
    for (i = sumStart; i < end - 2; i++) sum += b[i];
    sum &= 0xFFFF;
    var stored = be16(b, end - 2);
    descs.push({ addr: a, scalar: w[0], r6a: w[1], r6c: w[2], index: w[3], end: end, sum: sum, stored: stored, ok: sum === stored });
  }
  // the active descriptor is the lowest one (closest to the FF block)
  return { active: descs.length ? descs.length - 1 : null, descs: descs };
}

// ------------------------------------------------------------------ equations (build_explorer.eval_equation)
function round4(v) {
  var t = v * 10000, f = Math.floor(t);
  if (Math.abs(t - f) === 0.5) { return ((f % 2 === 0) ? f : f + 1) / 10000; }   // Python rounds exact ties to even
  return Number(v.toFixed(4));
}
function evalScale(eq, x) { return String(eq).trim().toLowerCase() === 'x' ? x : evalEquation(eq, x); }   // identity scaling shows the raw value (build_explorer does the same)
function evalEquation(eq, x) {
  if (!eq) return null;
  var s = String(eq).trim().replace(/X/g, 'x');
  if (s === 'x' || s === '') return null;
  var pos = 0, bad = false;
  function ws() { while (pos < s.length && /\s/.test(s[pos])) pos++; }
  function expr() {
    var v = term(); ws();
    while (!bad && pos < s.length && (s[pos] === '+' || s[pos] === '-')) { var op = s[pos++]; var r = term(); v = op === '+' ? v + r : v - r; ws(); }
    return v;
  }
  function term() {
    var v = unary(); ws();
    while (!bad && pos < s.length && (s[pos] === '*' || s[pos] === '/')) {
      if (s[pos] === '*' && s[pos + 1] === '*') { bad = true; return 0; }
      if (s[pos] === '/' && s[pos + 1] === '/') { bad = true; return 0; }
      var op = s[pos++]; var r = unary(); v = op === '*' ? v * r : v / r; ws();
    }
    return v;
  }
  function unary() { ws(); if (s[pos] === '-') { pos++; return -unary(); } return atom(); }
  function atom() {
    ws();
    if (s[pos] === '(') { pos++; var v = expr(); ws(); if (s[pos] !== ')') { bad = true; return 0; } pos++; return v; }
    if (s[pos] === 'x') { pos++; return x; }
    var m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(pos));
    if (!m) { bad = true; return 0; }
    pos += m[0].length; return parseFloat(m[0]);
  }
  var v = expr(); ws();
  if (bad || pos !== s.length || !isFinite(v)) return null;
  return round4(v);
}

// ------------------------------------------------------------------ the 623 program
function parseHexMap(o) { var r = {}; Object.keys(o || {}).forEach(function (k) { r[k] = parseInt(o[k], 16); }); return r; }

// the software versions that have a page of their own (the version selector): 'Bosch HW/Bosch SW' -> name
var PAGES = { '0261200413/1267357623': '623', '0261200413/1267358715': '715', '0261203506/1267357965': '965' };

function identify(bytes) {
  var info = { size: bytes.length, ident: decodeIdent(bytes), descriptors: [], active: null, oem_update: null, checksum_ok: null };
  var w = walkDescriptors(bytes);
  info.descriptors = w.descs; info.active = w.active;
  if (w.descs.length) {
    info.oem_update = w.descs.length > 1;
    info.checksum_ok = w.descs.every(function (d) { return d.ok; });
    info.active_checksum_ok = w.descs[w.active].ok;
  }
  return info;
}

function analyse(bytes, ECU) {
  var info = identify(bytes), S = ((ECU || {}).meta || {}).rom_support;
  info.supported = false; info.result = null;
  if (!S) { info.reason = 'this explorer build has no ROM support data'; return info; }
  var id = info.ident;
  if (!id) { info.reason = 'no Bosch ident string found: this does not look like a Motronic ROM image of a supported size'; return info; }
  if (id.bosch_hw !== S.hw || id.bosch_sw !== S.sw) {
    var own = PAGES[id.bosch_hw + '/' + id.bosch_sw];
    if (own) {
      info.reason = 'this is a ' + own + ' chip (data ' + id.data_ver + '); this page shows ' + (S.name || '623') + '. Choose ' + own + ' at the top, then load the file again.';
      return info;
    }
    info.reason = 'version not supported yet (HW ' + id.bosch_hw + ', SW ' + id.bosch_sw + ', data ' + id.data_ver + '). Only the ' + (S.name || '623') + ' program (HW ' + S.hw + ', SW ' + S.sw + ') can be shown for now.';
    return info;
  }
  if (bytes.length !== S.size) { info.reason = 'the file is ' + bytes.length + ' bytes; the ' + (S.name || '623') + ' image is ' + S.size + ' bytes'; return info; }
  if (info.active === null) { info.reason = 'no descriptor found in this image, so the active map area cannot be located'; return info; }
  if (le16(bytes, 0x40AC) !== parseInt(S.cal_start, 16)) { info.reason = 'the calibration start (' + hex(le16(bytes, 0x40AC)) + ') differs from the ' + (S.name || '623') + ' image (' + S.cal_start + ')'; return info; }
  info.supported = true;
  info.program_same = fnv32(bytes, S.program_len) === parseInt(S.program_fnv, 16);
  try { info.result = decode(bytes, ECU, info.descriptors[info.active]); }
  catch (e) { info.supported = false; info.reason = 'decoding failed: ' + (e && e.message); }
  return info;
}

// ------------------------------------------------------------------ decoding (build_explorer: _axis, _decode_map, out_cals)
function axis(b, a, S, tmpl) {
  var d = b[a], n = b[a + 1], bs = [], vals = [], i;
  for (i = 0; i < n; i++) bs.push(b[a + 2 + i]);
  for (i = 0; i < n; i++) vals.push(0);
  if (n) { vals[n - 1] = 256 - bs[n - 1]; for (i = n - 2; i >= 0; i--) vals[i] = vals[i + 1] - bs[i]; }
  var key = hex(d, 2), sc = (S.axis_scaling || {})[key];
  var ax = { desc: key, count: n, bytes: bs, raw: vals, addr: hex(a), label: (tmpl && tmpl.desc === key) ? tmpl.label : 'RAM ' + key,
    scaled: sc && sc.equation ? vals.map(function (v) { return evalEquation(sc.equation, v); }) : null,
    units: sc ? sc.units : null, scale_eq: sc ? sc.equation : null, scale_status: sc ? sc.status : null, scale_sources: sc ? sc.sources : null, scale_scope: sc ? sc.scope : null };
  if (tmpl && tmpl.desc === key && tmpl.cell) ax.cell = tmpl.cell;   // the cell that is handed over in this register
  return ax;
}

function decode(b, ECU, d) {
  var S = ECU.meta.rom_support, base = parseHexMap(ECU.meta.base), M = ECU.maps, C = ECU.cals, id, i, k;
  var warnings = [], out = { maps: {}, cals: {}, changed_maps: [], changed_cals: [], warnings: warnings, bases: { R68: d.scalar, R6A: d.r6a, R6C: d.r6c, R6E: d.index } };
  // header pointers first: the bound of a headerless map is the next header
  var ptr = {}, hdrs = [];
  Object.keys(M).forEach(function (mid) {
    var e = d.index + parseInt(M[mid].offset, 16);
    if (e + 1 >= b.length) throw new Error('index entry ' + hex(e) + ' is outside the image');
    ptr[mid] = le16(b, e); hdrs.push(ptr[mid]);
  });
  hdrs = hdrs.filter(function (v, k2) { return hdrs.indexOf(v) === k2; }).sort(function (x, y) { return x - y; });
  Object.keys(M).sort().forEach(function (mid) {
    var m = M[mid], p = ptr[mid], bound = hdrs[hdrs.indexOf(p) + 1] !== undefined ? hdrs[hdrs.indexOf(p) + 1] : d.index;
    var r = { header: hex(p), index_entry: hex(d.index + parseInt(m.offset, 16)), bound: hex(bound) };
    if (p + 2 >= b.length) { warnings.push('map ' + mid + ': header pointer ' + hex(p) + ' is outside the image, showing the built-in values'); return; }
    var axes = [], data, shape;
    if (m.layout === '2') {
      var ax = axis(b, p, S, (m.axes || [])[0]); axes = [ax]; data = p + 2 + ax.count; shape = [ax.count];
    } else if (m.layout === '3') {
      var a1 = axis(b, p, S, (m.axes || [])[0]), a2 = axis(b, p + 2 + a1.count, S, (m.axes || [])[1]);
      axes = [a1, a2]; data = p + 4 + a1.count + a2.count; shape = [a1.count, a2.count];
    } else {
      var n = Math.max(0, Math.min(bound - p, 256)); data = p; shape = [n];
    }
    var cnt = 1; shape.forEach(function (q) { cnt *= q; });
    var end = data + cnt;
    if (end > b.length) { warnings.push('map ' + mid + ': runs past the end of the image, showing the built-in values'); return; }
    var vals = Array.prototype.slice.call(b, data, end);
    var scale = null;
    if (m.scale) {
      var sv = vals.map(function (v) { return evalScale(m.scale.equation, v); });
      if (sv.some(function (v) { return v !== null; })) scale = { equation: m.scale.equation, units: m.scale.units, from: m.scale.from, level: m.scale.level, values: sv };
    }
    r.data = hex(data); r.end = hex(end); r.shape = shape; r.axes = axes; r.values = vals; r.scale = scale;
    r.header_bytes = Array.prototype.slice.call(b, p, data);
    var same = (hex(data) === m.data) && vals.length === m.values.length && vals.every(function (v, q) { return v === m.values[q]; }) &&
      JSON.stringify(axes.map(function (a) { return a.raw; })) === JSON.stringify((m.axes || []).map(function (a) { return a.raw; }));
    r.changed = !same; r.relocated = hex(p) !== m.header;
    if (!same) out.changed_maps.push(mid);
    out.maps[mid] = r;
  });
  // constants: base-relative (R68 / R6A / R6C regions; the index table and the ident tail from R6E up are not relocated), so an OEM-updated chip finds them in its update area
  var regions = [['R6C', base.R6C, d.r6c], ['R6A', base.R6A, d.r6a], ['R68', base.R68, d.scalar]];
  Object.keys(C).forEach(function (cid) {
    var c = C[cid], a = parseInt(cid, 16), ua = a, q;
    for (q = 0; q < regions.length; q++) if (a < base.R6E && a >= regions[q][1]) { ua = regions[q][2] + (a - regions[q][1]); break; }
    if (ua + Math.min(c.size, 512) > b.length) { warnings.push('constant ' + cid + ': outside the image, showing the built-in value'); return; }
    var raw = Array.prototype.slice.call(b, ua, ua + Math.min(c.size, 512)), val = null;
    if (c.size === 1) val = raw[0]; else if (c.size === 2) val = le16(b, ua);
    var scaled = (c.scale_eq && val !== null) ? evalScale(c.scale_eq, val) : null;
    var same = JSON.stringify(raw) === JSON.stringify(c.bytes);
    out.cals[cid] = { bytes: raw, value: val, scaled: scaled, user_addr: hex(ua), changed: !same };
    if (!same) out.changed_cals.push(cid);
  });
  return out;
}

var api = { analyse: analyse, identify: identify, decodeIdent: decodeIdent, walkDescriptors: walkDescriptors, evalEquation: evalEquation, fnv32: fnv32 };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ECU_ROM = api;
})(typeof window !== 'undefined' ? window : this);
