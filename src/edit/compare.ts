import { activeDescriptor, analyseRom, RomAnalysis } from '../rom';
import { cpuImage } from '../rom/layout';
import { AddrRange, MapIndexEntry, MapKind, readMapIndex } from '../rom/mapIndex';

export interface DiffRun {
  /** File offsets, end exclusive. */
  start: number;
  end: number;
}

export interface ByteDiff {
  runs: DiffRun[];
  changedBytes: number;
  sizeA: number;
  sizeB: number;
}

/** Runs of differing bytes (the longer file's extra tail counts as changed). */
export function byteDiff(a: Uint8Array, b: Uint8Array): ByteDiff {
  const n = Math.max(a.length, b.length);
  const runs: DiffRun[] = [];
  let changed = 0;
  let open = -1;
  for (let i = 0; i < n; i++) {
    const diff = i >= a.length || i >= b.length || a[i] !== b[i];
    if (diff) {
      changed++;
      if (open < 0) open = i;
    } else if (open >= 0) {
      runs.push({ start: open, end: i });
      open = -1;
    }
  }
  if (open >= 0) runs.push({ start: open, end: n });
  return { runs, changedBytes: changed, sizeA: a.length, sizeB: b.length };
}

export interface MapChange {
  /** 1-based index entry number. */
  no: number;
  kind: MapKind;
  header: AddrRange | null;
  data: AddrRange | null;
  /** Bytes changed in the breakpoints (axis) part. */
  axisBytes: number;
  /** Bytes changed in the data part. */
  dataBytes: number;
}

export type MapDiff =
  | { comparable: false; reason: string }
  | {
      comparable: true;
      /** Same index pointers and map layout in both ROMs. */
      sameStructure: boolean;
      /** Index entries whose layout differs between the two ROMs (not compared). */
      structureChanged: number[];
      changes: MapChange[];
      /** Changed bytes (CPU addresses) outside every known map. */
      outside: DiffRun[];
      /** Entry kinds are inferred from the layout, not read from the code: unproven. */
      proof: 'unproven';
    };

function maps(data: Uint8Array, a: RomAnalysis): MapIndexEntry[] | null {
  const d = activeDescriptor(a);
  if (!d || a.layout.name !== 'M331') return null;
  return readMapIndex(cpuImage(data).cpu, d, undefined, a.layout.calStart ?? d.scalar);
}

const same = (x: AddrRange | null, y: AddrRange | null) => (x === null ? y === null : y !== null && x.start === y.start && x.end === y.end);
const count = (a: Uint8Array, b: Uint8Array, r: AddrRange | null) => {
  let n = 0;
  if (r) for (let i = r.start; i < r.end; i++) if (a[i] !== b[i]) n++;
  return n;
};

/** Which maps differ between two ROMs, by the active descriptor's table index. */
export function mapDiff(dataA: Uint8Array, dataB: Uint8Array): MapDiff {
  const aa = analyseRom(dataA);
  const ab = analyseRom(dataB);
  const ia = maps(dataA, aa);
  const ib = maps(dataB, ab);
  if (!ia || !ib) return { comparable: false, reason: 'map comparison needs two 64K M3.3.1 files with a readable map pointer block' };
  const ca = cpuImage(dataA).cpu;
  const cb = cpuImage(dataB).cpu;
  const structureChanged: number[] = [];
  const changes: MapChange[] = [];
  const known = new Uint8Array(65536);
  const mark = (r: AddrRange | null) => r && known.fill(1, r.start, r.end);
  const n = Math.max(ia.length, ib.length);
  for (let i = 0; i < n; i++) {
    const x = ia[i];
    const y = ib[i];
    if (!x || !y || x.pointer !== y.pointer || x.kind !== y.kind || !same(x.header, y.header) || !same(x.data, y.data)) {
      structureChanged.push(i + 1);
      continue;
    }
    mark(x.header);
    mark(x.data);
    const axisBytes = count(ca, cb, x.header);
    const dataBytes = count(ca, cb, x.data);
    if (axisBytes || dataBytes) changes.push({ no: x.no, kind: x.kind, header: x.header, data: x.data, axisBytes, dataBytes });
  }
  const outside: DiffRun[] = [];
  let open = -1;
  for (let i = 0; i <= 65536; i++) {
    const diff = i < 65536 && ca[i] !== cb[i] && !known[i];
    if (diff && open < 0) open = i;
    if (!diff && open >= 0) {
      outside.push({ start: open, end: i });
      open = -1;
    }
  }
  return { comparable: true, sameStructure: structureChanged.length === 0, structureChanged, changes, outside, proof: 'unproven' };
}
