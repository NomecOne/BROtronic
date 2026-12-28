/**
 * Live definition generator: reads a loaded ROM the way the DME does and
 * writes the definition of THAT file (brotronic-general definition format,
 * schema/definition.schema.json, in the version of the knowledge file).
 *
 * - Identity, layout, descriptors and checksums come from src/rom.
 * - Maps come from the active descriptor's table index and the map headers
 *   in this file (src/rom/mapIndex), so OEM-relocated maps and tunes with
 *   moved maps come out at their real addresses.
 * - Names, scalings, proof levels and `used` flags are joined from the
 *   knowledge base (definitions/<sw>.json) by index number when the program
 *   matches. Without knowledge the definition is structure only and every
 *   meaning and scaling is unproven.
 */
import { analyseRom, Descriptor, RomAnalysis } from '../rom';
import { le16, latin1 } from '../rom/bytes';
import { checksum } from '../rom/descriptors';
import { cpuImage } from '../rom/layout';
import { MapIndexEntry, MapKind, readMapIndex } from '../rom/mapIndex';
import { cpuAddressesOf, protectedRanges } from '../edit/protection';
import { decodeBreakpoints, elementBytes, readElement } from '../maps/engine';
import {
  addr,
  DefArray,
  DefAxisInput,
  DefChecksum,
  DefConstant,
  DefFlag,
  DefHeaderAxis,
  DefMap,
  DefMapKind,
  DefProtectedArea,
  DefReusedAxis,
  DefScaling,
  Definition,
  Evidence,
  Proof,
  ProofLevel,
} from '../maps/definition';
import { knowledgeFor } from './knowledge';

export const GENERATOR = 'BROtronic src/defgen';

/** One result of the live check, in plain words. */
export interface LiveCheck {
  label: string;
  /** true = passed, false = failed, null = information only. */
  ok: boolean | null;
  detail: string;
}

/** An index entry the generator could not turn into a map. */
export interface UnknownEntry {
  no: number;
  entryAddr: number;
  pointer: number;
  reason: string;
}

export interface GenReport {
  checks: LiveCheck[];
  /** 'knowledge': names joined from a knowledge file; 'structure-only': none for this program. */
  mode: 'knowledge' | 'structure-only';
  /** Version id of the knowledge file used (e.g. "413-623"), or null. */
  knowledgeId: string | null;
  mapCount: number;
  /** Maps whose index pointer differs from the knowledge file (moved by an OEM update or a tune). */
  relocated: number;
  /** Maps in the OEM update area. */
  inUpdateArea: number;
  unknowns: UnknownEntry[];
  warnings: string[];
}

export type GenResult =
  | { ok: true; definition: Definition; report: GenReport }
  | { ok: false; reason: string; checks: LiveCheck[] };

const H4 = (n: number) => '0x' + (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');
const H2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
const hexBytes = (cpu: Uint8Array, start: number, end: number) => Array.from(cpu.subarray(start, end), H2).join(' ');
const ev = (source: string, ref: string, note?: string): Evidence => (note ? { source, ref, note } : { source, ref });
const proof = (level: ProofLevel, ...evidence: Evidence[]): Proof => ({ level, evidence });
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const GEN_SOURCES: Record<string, string> = {
  GEN: `${GENERATOR}: definition generated in the browser from the loaded file (descriptor walk, table index walk, map headers)`,
  LIVE: 'live check of the loaded file: checksums and pointers recomputed when the definition was generated',
};

const SIZES = [32768, 65536, 131072];

/** Family by Bosch hardware number (brotronic-general catalog/STOCK_CATALOG.md "Layouts per hardware"). */
function familyOf(boschHw: string, layout: string): 'M3.1' | 'M3.3' | 'M3.3.1' {
  const hw = boschHw.slice(-3);
  if (hw === '413' || hw === '506') return 'M3.3.1';
  if (hw === '404' || hw === '075') return 'M3.3';
  if (hw === '412') return 'M3.1';
  return layout === 'M331' ? 'M3.3.1' : 'M3.1';
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function kindHint(m: DefMap): MapKind {
  switch (m.kind) {
    case '2d': return 'table2';
    case '3d': return 'table3';
    case 'axis_only': return 'axisOnly';
    default: {
      const r = m.axes.find((a): a is DefReusedAxis => a.source === 'reuse_previous');
      return r?.dimensions === 2 ? 'data3' : 'data2';
    }
  }
}

function defKind(k: MapKind): DefMapKind | null {
  switch (k) {
    case 'table2': return '2d';
    case 'table3': return '3d';
    case 'axisOnly': return 'axis_only';
    case 'data2':
    case 'data3': return 'data_only';
    default: return null;
  }
}

function headerAxis(cpu: Uint8Array, p: number): DefHeaderAxis {
  const count = cpu[p + 1];
  const bytes = Array.from(cpu.subarray(p + 2, p + 2 + count));
  return {
    source: 'header',
    descriptor_address: H4(p),
    input: H2(cpu[p]),
    count,
    breakpoints_address: H4(p + 2),
    encoding: 'm3_delta',
    stock_raw: bytes.map(H2).join(' '),
    stock_values: decodeBreakpoints(bytes),
  };
}

/** The entries a data-only entry takes its axes from, in words. */
const axisSource = (r: DefReusedAxis) => (r.second_map === undefined ? `map ${r.from_map}, the header` : `maps ${r.from_map} (rows) and ${r.second_map} (columns), the headers`);

function baseOf(d: Descriptor, reg: string): number | null {
  switch (reg.toUpperCase()) {
    case 'R68': return d.scalar;
    case 'R6A': return d.r6a;
    case 'R6C': return d.r6c;
    case 'R6E': return d.index;
    default: return null;
  }
}

/** Generates the definition of one loaded ROM. */
export function generateDefinition(data: Uint8Array, analysis: RomAnalysis = analyseRom(data)): GenResult {
  const checks: LiveCheck[] = [];
  const id = analysis.ident;
  const layout = analysis.layout;
  const cpu = cpuImage(data).cpu;

  checks.push(id
    ? { label: 'Part numbers', ok: true, detail: `Bosch ${id.boschHw} / software ${id.boschSw}, BMW ${id.bmwHw}, data stamp ${id.dataVer}` }
    : { label: 'Part numbers', ok: false, detail: 'No Bosch ident string found in the file' });
  checks.push(layout.name === 'unknown' || layout.calStart === null
    ? { label: 'Chip layout', ok: false, detail: `Layout ${layout.name}: no calibration start found` }
    : { label: 'Chip layout', ok: true, detail: `${layout.name}, ${data.length / 1024} KB file, calibration from ${H4(layout.calStart)}` });
  checks.push(analysis.descriptors.length
    ? {
        label: 'Map pointer blocks',
        ok: true,
        detail: `${analysis.descriptors.length} found (${analysis.descriptors.map(d => H4(d.addr)).join(', ')}); the DME uses ${H4(analysis.descriptors[analysis.active!].addr)}`,
      }
    : { label: 'Map pointer blocks', ok: false, detail: 'No map pointer block (descriptor) found' });
  analysis.descriptors.forEach(d => {
    checks.push({
      label: `Checksum of block ${H4(d.addr)}`,
      ok: d.ok,
      detail: d.ok ? `stored ${H4(d.stored)} = computed` : `stored ${H4(d.stored)}, computed ${H4(d.sum)}: the DME will refuse this calibration`,
    });
  });
  if (analysis.descriptors.length) {
    checks.push({
      label: 'OEM update',
      ok: null,
      detail: analysis.oemUpdate
        ? 'Yes: BMW/Bosch added a second data set; the DME reads the moved maps from the update area'
        : 'No: the chip runs its original data set',
    });
  }

  const fail = (reason: string): GenResult => ({ ok: false, reason, checks });
  if (!id) return fail('No Bosch ident string found, so the program cannot be named.');
  if (!SIZES.includes(data.length)) return fail(`File size ${data.length} bytes is not a 32, 64 or 128 KB chip image.`);
  if (analysis.active === null || layout.calStart === null) return fail('No map pointer block (descriptor) found, so the maps cannot be located.');

  const d = analysis.descriptors[analysis.active];
  const original = analysis.descriptors[0];
  const calStart = layout.calStart;
  const k = knowledgeFor(analysis);
  const warnings: string[] = [];
  const kSources = k ? clone(k.sources) : {};
  const sources: Record<string, string> = { ...kSources, ...GEN_SOURCES };
  const m331 = layout.name === 'M331';

  // ---------------------------------------------------------------- checksums
  const kSum = (cid: string) => k?.version.checksums?.find(c => c.id === cid);
  const checksums: DefChecksum[] = [];
  {
    const base = kSum('calibration');
    const c: DefChecksum = base ? clone(base) : {
      id: 'calibration',
      name: 'Calibration checksum',
      algorithm: 'byte_sum_16',
      range: { start: H4(calStart), end_rule: 'descriptor END - 3' },
      per_descriptor: true,
      stored_at: 'descriptor END - 2',
      stored_endian: 'be',
      proof: proof('unproven', ev('LIVE', `descriptor ${H4(d.addr)}`, d.ok ? `computed sum ${H4(d.sum)} equals the stored word` : `computed ${H4(d.sum)}, stored ${H4(d.stored)}`)),
    };
    c.range.start = H4(calStart);
    if (m331 && !base) c.range.start_pointer = '0x40AC';
    c.range.end = H4(d.end - 3);
    c.stock_value = H4(d.stored);
    checksums.push(c);
  }
  if (m331) {
    const prog: { cid: string; name: string; start: number; end: number; at: number; endRule: string }[] = [
      { cid: 'program_low', name: 'Mask-ROM image checksum', start: 0x2080, end: 0x3fff, at: 0xfffa, endRule: 'fixed: 0x3FFF' },
      { cid: 'program', name: 'Program checksum', start: 0x4000, end: calStart - 1, at: 0xfffc, endRule: '[0x40B0] - 1 (calibration start - 1)' },
    ];
    for (const p of prog) {
      const sum = checksum(cpu, p.start, p.end + 3);
      const stored = le16(cpu, p.at);
      const ok = sum === stored;
      checks.push({ label: p.name, ok, detail: ok ? `stored ${H4(stored)} at ${H4(p.at)} = computed` : `stored ${H4(stored)} at ${H4(p.at)}, computed ${H4(sum)}` });
      const base = kSum(p.cid);
      if (!base && !ok) continue;
      const c: DefChecksum = base ? clone(base) : {
        id: p.cid,
        name: p.name,
        algorithm: 'byte_sum_16',
        range: { start: H4(p.start), end_rule: p.endRule },
        per_descriptor: false,
        stored_at: H4(p.at),
        stored_endian: 'le',
        proof: proof('unproven', ev('LIVE', H4(p.at), `computed sum ${H4(sum)} equals the stored word; rule taken from 623, not checked in this program's code`)),
      };
      c.range.start = H4(p.start);
      c.range.end = H4(p.end);
      c.stock_value = H4(stored);
      checksums.push(c);
    }
  }

  // ---------------------------------------------------------------- maps
  const kMaps = new Map((k?.maps ?? []).map(m => [m.index.number, m] as const));
  const hints = new Map<number, MapKind>();
  kMaps.forEach((m, no) => hints.set(no, kindHint(m)));
  const entries = readMapIndex(cpu, d, k ? hints : undefined, calStart);
  checks.push({
    label: 'Table index',
    ok: entries.length > 0,
    detail: `${entries.length} entries at ${H4(d.index)}${k ? '' : ' (map kinds inferred from the layout, unproven)'}`,
  });

  const unknowns: UnknownEntry[] = [];
  const headerAxes = new Map<number, DefHeaderAxis[]>();
  const kinds = new Map<number, DefMapKind>();
  for (const e of entries) {
    const kind = defKind(e.kind);
    const bad = (reason: string) => unknowns.push({ no: e.no, entryAddr: e.entryAddr, pointer: e.pointer, reason });
    if (!kind) {
      bad('kind not recognised from the layout (no header or data size fits)');
      continue;
    }
    if (kind !== 'data_only') {
      const axes = [headerAxis(cpu, e.pointer)];
      if (kind === '3d') axes.push(headerAxis(cpu, e.header!.start + 2 + axes[0].count));
      if (axes.some(a => a.count === 0)) {
        bad('header holds an axis with 0 points');
        continue;
      }
      headerAxes.set(e.no, axes);
    }
    kinds.set(e.no, kind);
  }

  // entry whose header holds an axis, by breakpoint address: a data-only entry without knowledge takes its axes from there
  const axisOwner = new Map<number, number>();
  for (const e of [...entries].sort((x, y) => x.pointer - y.pointer || x.no - y.no)) {
    for (const a of headerAxes.get(e.no) ?? []) axisOwner.set(addr(a.breakpoints_address), e.no);
  }

  const structureProof = (e: MapIndexEntry): Proof => proof('unproven', ev('GEN', `table index entry ${e.no} at ${H4(e.entryAddr)}`, 'kind inferred from the spacing of the pointers; the code of this program was not checked'));
  const meaningProof = (): Proof => proof('unproven', ev('GEN', 'structure only', 'no knowledge file for this program: what the map does is not known'));

  const axisInputs: Record<string, DefAxisInput> = k ? clone(k.axis_inputs) : {};
  const scalings: Record<string, DefScaling> = k ? clone(k.scalings) : {};
  if (!scalings.raw_byte) {
    scalings.raw_byte = { equation: 'x', units: 'raw', decimals: 0, description: 'Stored value without conversion.', proof: proof('unproven', ev('GEN', 'default scaling', 'no conversion known')) };
  }

  const maps: DefMap[] = [];
  let relocated = 0;
  let inUpdate = 0;
  const updateStart = analysis.oemUpdate ? original.end : null;
  for (const e of entries) {
    const kind = kinds.get(e.no);
    if (!kind) continue;
    const km = kMaps.get(e.no);
    let axes: (DefHeaderAxis | DefReusedAxis)[];
    let dataAxes: DefHeaderAxis[];
    let dataAddr: number | null;
    if (kind === 'data_only') {
      const kReuse = km?.kind === 'data_only' ? km.axes.find((a): a is DefReusedAxis => a.source === 'reuse_previous') : undefined;
      let reuse: DefReusedAxis;
      if (kReuse) reuse = clone(kReuse);
      else {
        const [from, second] = e.axes.map(a => axisOwner.get(a.breakpoints));
        if (from === undefined) {
          unknowns.push({ no: e.no, entryAddr: e.entryAddr, pointer: e.pointer, reason: 'data without a header and no axis before it' });
          continue;
        }
        reuse = { source: 'reuse_previous', from_map: from, interpolated: true, dimensions: e.axes.length as 1 | 2, evidence_site: H4(e.entryAddr) };
        // the two axes come from two axis-only entries, not from one table
        if (second !== undefined && second !== from) reuse.second_map = second;
      }
      const first = headerAxes.get(reuse.from_map) ?? [];
      if (reuse.dimensions === 2 && reuse.second_map !== undefined) dataAxes = [first[0], (headerAxes.get(reuse.second_map) ?? [])[0]].filter(Boolean);
      else if (reuse.dimensions === 2 && first.length === 2) dataAxes = first;
      else if (reuse.dimensions === 2) {
        const next = headerAxes.get(reuse.from_map + 1);
        dataAxes = next && kinds.get(reuse.from_map + 1) === 'axis_only' ? [first[0], next[0]] : first.slice(0, 1);
      } else dataAxes = first.slice(0, 1);
      if (!dataAxes.length) {
        unknowns.push({ no: e.no, entryAddr: e.entryAddr, pointer: e.pointer, reason: `axis map ${reuse.from_map} not found` });
        continue;
      }
      axes = [reuse];
      dataAddr = e.pointer;
    } else {
      dataAxes = headerAxes.get(e.no)!;
      axes = dataAxes;
      dataAddr = kind === 'axis_only' ? null : e.pointer + dataAxes.reduce((n, a) => n + 2 + a.count, 0);
    }

    const element = km?.data?.element ?? 'u8';
    const rows = dataAxes[0].count;
    const cols = dataAxes.length > 1 ? dataAxes[1].count : 1;
    const size = rows * cols * elementBytes(element);
    let data: DefMap['data'];
    if (dataAddr !== null) {
      data = { address: H4(dataAddr), element, rows, cols, size_bytes: size };
      if (cols > 1 || km?.data?.order) data.order = 'first_axis_major';
      data.stock_raw = hexBytes(cpu, dataAddr, dataAddr + size);
      if (dataAddr + size > d.end) warnings.push(`Map ${e.no}: data runs past the end of the calibration (${H4(dataAddr + size - 1)}).`);
    }

    let m: DefMap;
    if (km) {
      m = clone(km);
      if (km.pointer !== H4(e.pointer)) relocated++;
      const want = km.axes.filter((a): a is DefHeaderAxis => a.source === 'header');
      want.forEach((w, i) => {
        const got = dataAxes[i];
        if (kind !== 'data_only' && got && (got.input !== w.input || got.count !== w.count)) {
          warnings.push(`Map ${e.no} (${km.name}): axis ${i + 1} is input ${got.input} with ${got.count} points in this file, the knowledge file has ${w.input} with ${w.count}.`);
        }
      });
      if (km.kind !== kind) warnings.push(`Map ${e.no}: kind ${kind} in this file, ${km.kind} in the knowledge file.`);
    } else {
      const shape = kind === 'axis_only' ? `axis only, ${rows} points` : cols > 1 ? `${rows} x ${cols}` : `${rows} points`;
      const inputs = dataAxes.map(a => a.input).join(' x ');
      const label = kind === '3d' ? 'table' : kind === '2d' ? 'curve' : kind === 'axis_only' ? 'axis' : 'shared-axis data';
      m = {
        id: `map${String(e.no).padStart(3, '0')}_${kind}_${H4(e.pointer).slice(2).toLowerCase()}`,
        name: `Map ${e.no}: ${label} ${shape}, input ${inputs} (structure only)`,
        description: 'Position, size and axes read from this file. What the map does and how to scale it are not known (unproven).',
        category: 'Unknown',
        system: 'unknown',
        kind,
        index: { number: e.no, entry_address: '', offset: '' },
        pointer: '',
        axes: [],
        proof: { structure: structureProof(e), meaning: meaningProof() },
      };
      if (kind !== 'axis_only') m.scaling = 'raw_byte';
      if (kind === 'data_only') m.notes = `Axes taken from ${axisSource(axes[0] as DefReusedAxis)} just before this data in memory (layout rule, unproven); evidence_site is the index entry, no code site is known.`;
    }
    m.kind = kind;
    m.index = { number: e.no, entry_address: H4(e.entryAddr), offset: H4(e.entryAddr - d.index) };
    m.pointer = H4(e.pointer);
    if (kind === 'data_only') delete m.header_address;
    else m.header_address = H4(e.pointer);
    m.axes = axes;
    if (data) m.data = data;
    else delete m.data;
    for (const a of dataAxes) {
      if (!axisInputs[a.input]) {
        axisInputs[a.input] = { ram: `0x${a.input}`, name: `RAM 0x${a.input}`, description: 'Input not identified (unproven).', scaling: 'raw_byte', proof: proof('unproven', ev('GEN', `map ${e.no}`, 'descriptor byte read from the map header')) };
      }
    }
    const end = data ? dataAddr! + size : e.header ? e.header.end : e.pointer;
    if (updateStart !== null && end > updateStart) inUpdate++;
    maps.push(m);
  }
  checks.push({
    label: 'Maps',
    ok: unknowns.length === 0 ? true : null,
    detail: `${maps.length} maps decoded${unknowns.length ? `, ${unknowns.length} index entries not understood` : ''}${relocated ? `, ${relocated} at other addresses than the stock chip` : ''}`,
  });
  checks.push(k
    ? { label: 'Knowledge', ok: true, detail: `Names, scalings and proof levels from definitions/${k.version.bosch_sw.slice(-3)}.json (${k.version.id})` }
    : { label: 'Knowledge', ok: null, detail: 'No knowledge file for this program: structure only, every meaning and scaling unproven' });

  // ---------------------------------------------------------------- arrays, constants, flags
  const kBase = k?.version.layout.base_registers ?? {};
  const regions: { reg: string; start: number; end: number }[] = [];
  if (k) {
    const r = (x: string) => (kBase[x] ? addr(kBase[x]) : null);
    const order = ['R68', 'R6A', 'R6C', 'R6E'];
    order.forEach((reg, i) => {
      const s = r(reg);
      const n = i + 1 < order.length ? r(order[i + 1]) : null;
      if (s !== null && n !== null && reg !== 'R6E') regions.push({ reg, start: s, end: n });
    });
  }
  /** Address of a knowledge item in this file: base register + displacement. */
  const place = (address: string, rel?: { register: string; displacement: string }): { a: number; guessed: boolean } => {
    if (rel) {
      const b = baseOf(d, rel.register);
      if (b !== null) return { a: b + addr(rel.displacement), guessed: false };
    }
    const a = addr(address);
    const region = regions.find(x => a >= x.start && a < x.end);
    if (!region) return { a, guessed: false };
    const b = baseOf(d, region.reg)!;
    return { a: a - region.start + b, guessed: b !== region.start };
  };
  const guessedNote = (reg: string) => `Moved with base register ${reg} of the active data set (base taken from the address, unproven).`;

  const arrays: DefArray[] = (k?.arrays ?? []).map(src => {
    const ar = clone(src);
    const { a } = place(ar.address, ar.base_relative);
    ar.address = H4(a);
    if (ar.stock_raw !== undefined) ar.stock_raw = hexBytes(cpu, a, a + ar.size_bytes);
    return ar;
  });
  const constants: DefConstant[] = (k?.constants ?? []).map(src => {
    const c = clone(src);
    const { a, guessed } = place(c.address, c.base_relative);
    c.address = H4(a);
    const n = elementBytes(c.element);
    if (c.stock_raw !== undefined) c.stock_raw = hexBytes(cpu, a, a + n);
    if (c.stock_value !== undefined) c.stock_value = readElement(cpu, a, c.element);
    if (guessed) c.notes = [c.notes, guessedNote(regions.find(r => addr(src.address) >= r.start && addr(src.address) < r.end)!.reg)].filter(Boolean).join(' ');
    return c;
  });
  const flags: DefFlag[] = (k?.flags ?? []).map(src => {
    const f = clone(src);
    const { a, guessed } = place(f.address);
    f.address = H4(a);
    if (f.stock_raw !== undefined) f.stock_raw = H2(cpu[a]);
    if (guessed) f.description = [f.description, guessedNote(regions.find(r => addr(src.address) >= r.start && addr(src.address) < r.end)!.reg)].filter(Boolean).join(' ');
    return f;
  });

  // ---------------------------------------------------------------- protected areas
  const kArea = new Map((k?.protected_areas ?? []).map(p => [p.id, p] as const));
  const areas: DefProtectedArea[] = [];
  const area = (pid: string, name: string, start: number, endIncl: number, rule: DefProtectedArea['rule'], reason: string) => {
    if (endIncl < start) return;
    const p: DefProtectedArea = { id: pid, name, range: { start: H4(start), end: H4(endIncl) }, rule, reason };
    const kp = kArea.get(pid)?.proof;
    p.proof = kp ? clone(kp) : proof('unproven', ev('LIVE', `${H4(start)}-${H4(endIncl)}`, 'range computed from this file'));
    areas.push(p);
  };
  const progStart = m331 ? 0x4000 : layout.name === 'OLD64' ? 0x2000 : 0x8000;
  if (m331) area('mask_rom_image', 'Mask-ROM image', 0x2000, 0x3fff, 'never_edit', 'Common Bosch image; covered by the mask-ROM checksum.');
  area('program', 'Program code', progStart, calStart - 1, 'patch_only', 'Engine program; change only through a listed patch, then recompute the program checksum.');
  analysis.descriptors.forEach((x, i) => {
    const active = i === analysis.active;
    const sfx = active ? '' : `_${H4(x.addr).slice(2).toLowerCase()}`;
    const of = active ? '' : ` of block ${H4(x.addr)} (not used by the DME)`;
    area(`table_index${sfx}`, `Table of tables${of}`, x.index, x.end - 3, 'structure', 'Map pointers; moving a pointer moves a map.');
    area(`calibration_checksum${sfx}`, `Calibration checksum word${of}`, x.end - 2, x.end - 1, 'recompute', 'Written by the editor after every change.');
  });
  const ranges = protectedRanges(analysis, data);
  const window = ranges.find(r => r.area === 'descriptors' && r.end - r.start > 16);
  if (window) {
    const maxEnd = Math.max(...analysis.descriptors.map(x => x.end));
    area('update_area', 'Blank EPROM update area', maxEnd, window.start - 1, 'keep_blank', 'All FF on a clean chip; only an OEM update descriptor may point into it.');
    area('descriptor_window', 'Descriptor search window', window.start, window.end - 1, 'structure', 'Holds the map pointer blocks; the blank block below the active one must stay FF or the DME picks the wrong data set or resets.');
  }
  for (const r of ranges) {
    if (r.area === 'descriptors' && r !== window) area(`header_${H4(r.start).slice(2).toLowerCase()}`, 'Layout header words', r.start, r.end - 1, 'structure', r.reason);
    if (r.area === 'ident') area('id_block', 'Ident block', r.start, r.end - 1, 'never_edit', r.reason);
  }

  // ---------------------------------------------------------------- identity
  const text = latin1(data);
  const identCpu = cpuAddressesOf(data, id.offset)[0] ?? id.offset;
  const fixedEnd = id.fields.bmwHw + 7;
  const fullEnd = id.fields.dataVer !== null ? id.fields.dataVer + 6 : fixedEnd + 3;
  const vid = `${id.boschHw.slice(-3)}-${id.boschSw.slice(-3)}`;
  const kv = k?.version;
  const descStart = m331 ? le16(data, 0x40b4) - 0x0f : 0xfe20;
  const steps = m331 ? le16(data, 0x40b6) : 1;

  const definition: Definition = {
    $schema: '../schema/definition.schema.json',
    format: 'brotronic-definition',
    format_version: k?.format_version ?? '0.3',
    generated_by: `${GENERATOR}, live from the loaded file (data stamp ${id.dataVer})${k ? `; names, scalings and proof joined from definitions/${id.boschSw.slice(-3)}.json` : '; structure only'}. stock_raw and stock_values are the bytes of the loaded file.`,
    version: {
      id: vid,
      family: kv?.family ?? familyOf(id.boschHw, layout.name),
      bosch_hw: id.boschHw,
      bosch_sw: id.boschSw,
      ...(/^[0-9]{7}$/.test(id.bmwHw) ? { bmw_hw: id.bmwHw } : {}),
      ident_revision: id.prefix.slice(-4),
      description: kv?.description ?? `Structure-only definition for Bosch ${id.boschHw} / software ${id.boschSw}: map positions, sizes and axes read from this file; what the maps do and their scalings are not known (unproven).`,
      ident: {
        address: H4(identCpu),
        regex: escapeRe(text.slice(id.offset, fixedEnd)) + '[0-9]{3}([0-9]{3}\\.[0-9]{2})?',
        digits_reversed: true,
        example: text.slice(id.offset, fullEnd),
      },
      image: { size_bytes: data.length, cpu_address_of_file_start: H4(layout.cpuStart) },
      layout: {
        ...(m331 ? { mask_rom_image: { start: '0x2000', end: '0x3FFF' } } : {}),
        program: { start: H4(progStart), end: H4(calStart - 1) },
        calibration_start: H4(calStart),
        ...(m331 ? { calibration_start_pointer: '0x40AC' } : {}),
        calibration_end_exclusive: H4(original.end),
        table_index: {
          address: H4(d.index),
          entry_count: entries.length,
          self_pointer: le16(cpu, d.index) === d.index,
          proof: kv?.layout.table_index.proof ? clone(kv.layout.table_index.proof) : proof('unproven', ev('GEN', `index at ${H4(d.index)}`, 'pointers walked until one leaves the calibration; layout as on 623')),
        },
        base_registers: { R68: H4(d.scalar), R6A: H4(d.r6a), R6C: H4(d.r6c), R6E: H4(d.index) },
      },
      descriptors: {
        search: m331
          ? {
              start_pointer: '0x40B4', start_adjust: -15, step: -16, max_steps_pointer: '0x40B6', max_steps: steps,
              window: { start: H4(descStart - steps * 16), end: H4(descStart - 1) },
              rule: `start = [0x40B4] - 0x0F = ${H4(descStart)}; step down 16 bytes at a time, at most [0x40B6] = ${steps} times; the first all-FF block ends the walk and the block just above it is the active descriptor.`,
            }
          : {
              start_pointer: '0xFE20', start_adjust: 0, step: 0, max_steps_pointer: '0xFE20', max_steps: 1,
              window: { start: '0xFE20', end: '0xFE2F' },
              rule: 'Single descriptor at 0xFE20 (old layout); word 0 is the calibration start (unproven).',
            },
        word_endian: 'be',
        word_order: ['R68', 'R6A', 'R6C', 'R6E', 'END'],
        stock: analysis.descriptors.map((x, i) => ({ address: H4(x.addr), raw: hexBytes(cpu, x.addr, x.addr + 10), active: i === analysis.active })),
        proof: kv?.descriptors?.proof ? clone(kv.descriptors.proof) : proof('unproven', ev('LIVE', 'descriptor walk', `${analysis.descriptors.length} block(s) found in this file`)),
      },
      checksums,
    },
    sources,
    scalings,
    axis_inputs: axisInputs,
    maps,
    arrays,
    constants,
    flags,
    patches: [],
    protected_areas: areas,
  };

  return {
    ok: true,
    definition,
    report: {
      checks,
      mode: k ? 'knowledge' : 'structure-only',
      knowledgeId: k?.version.id ?? null,
      mapCount: maps.length,
      relocated,
      inUpdateArea: inUpdate,
      unknowns,
      warnings,
    },
  };
}
