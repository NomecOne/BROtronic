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
  lookups: string;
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
      xCount: int(c[5]), yCount: int(c[7]), data: num(c[8]), size: int(c[9]), lookups: c[12] ?? '',
    };
  });
}

function csvKind(r: CsvRow): MapKind {
  if (r.dims === '2') return r.lookups.includes('3563') ? 'axisOnly' : 'table2';
  if (r.dims === '3') return 'table3';
  if (r.dims === 'data2') return 'data2';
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
