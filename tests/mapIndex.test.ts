import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { activeDescriptor, analyseRom } from '../src/rom';
import { MapKind, readMapIndex } from '../src/rom/mapIndex';
import { cpuImage } from '../src/rom/layout';
import { FIXTURES, readCommittedRom } from './helpers/fixtures';

const STOCK_623 = 'b7ae88a5f388c076ac35a0f36fec5be4e1d27701';

interface CsvRow {
  no: number;
  entry: number;
  header: number;
  dims: string;
  xCount: number | null;
  yCount: number | null;
  data: number | null;
  size: number | null;
}

/** xref/413_623_466.29_maps.csv from brotronic-general tools/mapxref.py (copied, stock ROM only). */
function loadCsv(): CsvRow[] {
  const lines = readFileSync(join(FIXTURES, 'maps', '413_623_466.29_maps.csv'), 'utf-8').trim().split(/\r?\n/);
  return lines.slice(1).map(l => {
    const c = l.split(',');
    const num = (s: string) => (s === '' ? null : parseInt(s, 16));
    const int = (s: string) => (s === '' ? null : parseInt(s, 10));
    return {
      no: parseInt(c[0], 10), entry: parseInt(c[1], 16), header: parseInt(c[2], 16), dims: c[3],
      xCount: int(c[5]), yCount: int(c[7]), data: num(c[8]), size: int(c[9]),
    };
  });
}

function csvKind(r: CsvRow): MapKind {
  if (r.dims === '2') return 'table2';
  if (r.dims === '3') return 'table3';
  if (r.dims === 'axis') return 'axisOnly';
  // 'direct': the code reads the data itself, at the place the axis-only entry before it left
  if (r.dims === 'data2' || r.dims === 'direct') return 'data2';
  if (r.dims === 'data3') return 'data3';
  return 'unknown';
}

function setup() {
  const rom = readCommittedRom(STOCK_623);
  const a = analyseRom(rom);
  const d = activeDescriptor(a)!;
  return { cpu: cpuImage(rom).cpu, d, csv: loadCsv() };
}

describe('readMapIndex on stock 413/623 (466.29)', () => {
  const { cpu, d, csv } = setup();

  it('finds the same entries as mapxref', () => {
    const idx = readMapIndex(cpu, d);
    expect(idx).toHaveLength(csv.length);
    expect(idx.map(e => [e.no, e.entryAddr, e.pointer])).toEqual(csv.map(r => [r.no, r.entry, r.header]));
  });

  it('with code-derived kinds reproduces every header and data range', () => {
    const hints = new Map(csv.map(r => [r.no, csvKind(r)] as const));
    const idx = readMapIndex(cpu, d, hints);
    for (const r of csv) {
      const e = idx[r.no - 1];
      expect(e.kind, `entry ${r.no}`).toBe(csvKind(r));
      if (e.kind === 'unknown') continue;
      if (r.xCount !== null) expect(e.axes[0].count, `entry ${r.no} x`).toBe(r.xCount);
      if (r.yCount !== null) expect(e.axes[1].count, `entry ${r.no} y`).toBe(r.yCount);
      if (e.kind === 'table2' || e.kind === 'table3') {
        expect(e.data, `entry ${r.no}`).toEqual({ start: r.data, end: r.data! + r.size! });
      }
      if (e.kind === 'data2' || e.kind === 'data3') expect(e.data?.start, `entry ${r.no}`).toBe(r.data);
    }
  });

  it('entry 128 (lookup 0x3563) is axis-only: no data of its own', () => {
    const hints = new Map(csv.map(r => [r.no, csvKind(r)] as const));
    const e = readMapIndex(cpu, d, hints)[127];
    expect(e.kind).toBe('axisOnly');
    expect(e.header).toEqual({ start: 0xe4dc, end: 0xe4e8 });
    expect(e.data).toBeNull();
    // the data-only entries after it hold the data, 10 bytes each on its axis
    const next = readMapIndex(cpu, d, hints)[128];
    expect(next.data).toEqual({ start: 0xe4e8, end: 0xe4f2 });
  });

  it('entries 138 to 143 are data on the two axes of 136 and 137, 16 x 2 each', () => {
    const hints = new Map(csv.map(r => [r.no, csvKind(r)] as const));
    for (const idx of [readMapIndex(cpu, d, hints), readMapIndex(cpu, d)]) {
      for (let no = 138; no <= 143; no++) {
        const e = idx[no - 1];
        expect(e.kind, `entry ${no}`).toBe('data3');
        expect(e.axes.map(a => [a.inputRam, a.count])).toEqual([[0xd0, 16], [0xd5, 2]]);
        expect(e.data).toEqual({ start: 0xe544 + 32 * (no - 138), end: 0xe544 + 32 * (no - 137) });
      }
    }
  });

  it('3D entry 127 has two axes and 20 data bytes', () => {
    const e = readMapIndex(cpu, d, new Map(csv.map(r => [r.no, csvKind(r)] as const)))[126];
    expect(e.axes.map(a => [a.inputRam, a.count])).toEqual([[0xd0, 10], [0xd5, 2]]);
    expect(e.data).toEqual({ start: 0xe4c8, end: 0xe4dc });
  });

  it('layout inference (no hints) agrees with the code on every entry the code uses', () => {
    const idx = readMapIndex(cpu, d);
    const wrong = csv.filter(r => csvKind(r) !== 'unknown' && idx[r.no - 1].kind !== csvKind(r)).map(r => `${r.no}:${csvKind(r)}->${idx[r.no - 1].kind}`);
    expect(wrong).toEqual([]);
  });
});

describe('readMapIndex on an OEM-updated 413/623', () => {
  const OEM = '1fc4570fbb770068ab4abf27d0e5f4dcd2fbc7af';
  const rom = readCommittedRom(OEM);
  const a = analyseRom(rom);
  const d = activeDescriptor(a)!;
  const cpu = cpuImage(rom).cpu;
  const stockIdx = readMapIndex(setup().cpu, setup().d);

  it('reads all 149 entries', () => {
    expect(a.oemUpdate).toBe(true);
    expect(readMapIndex(cpu, d, undefined, a.layout.calStart!)).toHaveLength(149);
  });

  it('relocated maps point into the update area, the rest stay in the original area', () => {
    const idx = readMapIndex(cpu, d, undefined, a.layout.calStart!);
    const orig = a.descriptors[0];
    const moved = idx.filter(e => e.pointer >= orig.end);
    console.log('relocated entries:', moved.length);
    expect(moved).toHaveLength(17);
    for (const e of moved) expect(e.pointer).toBeLessThan(d.index);
    expect(idx.filter(e => e.pointer < orig.end)).toHaveLength(149 - 17);
    expect(idx.map(e => e.entryAddr - d.index)).toEqual(stockIdx.map(e => e.entryAddr - setup().d.index));
  });
});

describe('mapDiff on an OEM-updated chip', () => {
  it('compares a relocated map edit', async () => {
    const { mapDiff } = await import('../src/edit');
    const rom = readCommittedRom('1fc4570fbb770068ab4abf27d0e5f4dcd2fbc7af');
    const a = analyseRom(rom);
    const idx = readMapIndex(cpuImage(rom).cpu, activeDescriptor(a)!, undefined, a.layout.calStart!);
    const e = idx.find(x => x.pointer >= a.descriptors[0].end && x.kind === 'table2')!;
    const edited = rom.slice();
    edited[e.data!.start] ^= 1;
    const d = mapDiff(rom, edited);
    if (!d.comparable) throw new Error(d.reason);
    expect(d.changes.map(c => c.no)).toContain(e.no);
  });
});
