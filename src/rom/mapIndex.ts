import { le16 } from './bytes';
import type { Descriptor } from './descriptors';

/**
 * Map table index of one descriptor (the R6E block).
 *
 * Layout (disasm-confirmed on 413/623 by brotronic-general tools/mapxref.py):
 * the index starts with a pointer to itself, then one little-endian word per
 * map pointing at that map's header. Header = [input descriptor RAM byte]
 * [count n][n breakpoints]; a 3D map has a second [desc][count][breakpoints]
 * block. Data follows the header(s): n bytes for a 2D map (one axis), n1*n2
 * for a 3D map. Three lookup routines change this:
 * - data-only entries (lookups 0x33AE / 0x3431) point straight at data and
 *   reuse the axes of the previous header-bearing entry;
 * - axis-only entries (lookup 0x3563) have a header but no data of their own:
 *   the data-only entries after them hold the data. Two axis-only entries in a
 *   row are the two axes of the data-only entries that follow (136 and 137 for
 *   138 to 143 on 623).
 */
export type MapKind = 'table2' | 'table3' | 'axisOnly' | 'data2' | 'data3' | 'unknown';

export interface MapAxis {
  /** RAM byte the DME reads as the input of this axis. */
  inputRam: number;
  count: number;
  /** CPU address of the first breakpoint. */
  breakpoints: number;
}

export interface AddrRange {
  /** CPU addresses, end exclusive. */
  start: number;
  end: number;
}

export interface MapIndexEntry {
  /** 1-based, as in xref/*_maps.csv. */
  no: number;
  /** CPU address of the index word. */
  entryAddr: number;
  /** Where the index word points (header, or data for data-only entries). */
  pointer: number;
  kind: MapKind;
  /** Header bytes (descriptor, count, breakpoints); null for data-only and unknown entries. */
  header: AddrRange | null;
  axes: MapAxis[];
  /** Data bytes; null for axis-only and unknown entries. */
  data: AddrRange | null;
}

/**
 * Per-entry kinds taken from the code (which lookup routine calls the
 * entry), keyed by 1-based entry number. The code is the only proof of an
 * entry's kind; without hints readMapIndex infers it from the layout.
 */
export type MapKindHints = ReadonlyMap<number, MapKind>;

/** The entry words of the active descriptor's index (self pointer skipped). */
function indexPointers(cpu: Uint8Array, d: Descriptor, calStart: number): { entryAddr: number; pointer: number }[] {
  const out: { entryAddr: number; pointer: number }[] = [];
  for (let a = d.index + 2; a < d.end - 2; a += 2) {
    const p = le16(cpu, a);
    // an OEM update's index points relocated maps back into the original area, below its own scalar base
    if (!(calStart <= p && p < d.index)) break;
    out.push({ entryAddr: a, pointer: p });
  }
  return out;
}

function axisAt(cpu: Uint8Array, p: number): MapAxis {
  return { inputRam: cpu[p], count: cpu[p + 1], breakpoints: p + 2 };
}

/**
 * Reads the map index of descriptor `d` from a 64K CPU image.
 * With `hints` (kinds from the code) the result is exact; without, kinds are
 * inferred from the spacing of the pointers (unproven, see tests/mapIndex).
 * `calStart` is the start of the whole calibration (RomLayout.calStart): on an
 * OEM-updated chip the active descriptor's own base is higher.
 */
export function readMapIndex(cpu: Uint8Array, d: Descriptor, hints?: MapKindHints, calStart: number = d.scalar): MapIndexEntry[] {
  const raw = indexPointers(cpu, d, calStart);
  const sorted = Array.from(new Set(raw.map(r => r.pointer))).sort((a, b) => a - b);
  const spanOf = (p: number) => (sorted[sorted.indexOf(p) + 1] ?? d.index) - p;

  const out: MapIndexEntry[] = [];
  let prev: MapAxis[] = [];
  let prevKind: MapKind = 'unknown';
  // Entries in pointer order, so the inference can follow the memory layout.
  const order = raw.map((r, i) => ({ ...r, i })).sort((a, b) => a.pointer - b.pointer || a.i - b.i);
  const result: MapIndexEntry[] = new Array(raw.length);
  for (const r of order) {
    const no = r.i + 1;
    const span = spanOf(r.pointer);
    const hint = hints?.get(no);
    const kind: MapKind = hint ?? infer(cpu, r.pointer, span, prev, prevKind);
    const e: MapIndexEntry = { no, entryAddr: r.entryAddr, pointer: r.pointer, kind, header: null, axes: [], data: null };
    switch (kind) {
      case 'table2':
      case 'axisOnly': {
        const ax = axisAt(cpu, r.pointer);
        const h = r.pointer + 2 + ax.count;
        e.axes = [ax];
        e.header = { start: r.pointer, end: h };
        if (kind === 'table2') e.data = { start: h, end: h + ax.count };
        break;
      }
      case 'table3': {
        const a1 = axisAt(cpu, r.pointer);
        const q = r.pointer + 2 + a1.count;
        const a2 = axisAt(cpu, q);
        const h = q + 2 + a2.count;
        e.axes = [a1, a2];
        e.header = { start: r.pointer, end: h };
        e.data = { start: h, end: h + a1.count * a2.count };
        break;
      }
      case 'data2':
      case 'data3': {
        e.axes = kind === 'data2' ? prev.slice(-1) : prev;
        const size = e.axes.reduce((n, a) => n * a.count, 1);
        if (prev.length) e.data = { start: r.pointer, end: r.pointer + size };
        break;
      }
      default:
        break;
    }
    if (kind === 'axisOnly' && prevKind === 'axisOnly') prev = [...prev.slice(-1), ...e.axes];
    else if (kind === 'table2' || kind === 'table3' || kind === 'axisOnly') prev = e.axes;
    prevKind = kind;
    result[r.i] = e;
  }
  out.push(...result);
  return out;
}

/** Layout-based guess of an entry's kind (unproven; the code decides). */
function infer(cpu: Uint8Array, p: number, span: number, prev: MapAxis[], prevKind: MapKind): MapKind {
  const dataSize = prev.reduce((n, a) => n * a.count, 1);
  const chained = prev.length > 0 && prevKind !== 'unknown';
  if (chained && span === dataSize && (prevKind === 'axisOnly' || prevKind.startsWith('data') || span !== 2 + 2 * cpu[p + 1])) {
    return prev.length === 2 ? 'data3' : 'data2';
  }
  const n1 = cpu[p + 1];
  if (span === 2 + 2 * n1) return 'table2';
  if (span === 2 + n1) return 'axisOnly';
  const n2 = cpu[p + 3 + n1];
  if (span === 4 + n1 + n2 + n1 * n2) return 'table3';
  if (chained && span === dataSize) return prev.length === 2 ? 'data3' : 'data2';
  return 'unknown';
}
