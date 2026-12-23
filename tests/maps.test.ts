import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyseRom } from '../src/rom';
import { saveRom } from '../src/edit';
import {
  cellAddress,
  compileEquation,
  decodeBreakpoints,
  decodeMaps,
  Definition,
  definitionFor,
  DecodedMap,
  invertScaling,
  loadMaps,
  physicalToRaw,
  writeCellRaw,
} from '../src/maps';
import { FIXTURES, readCommittedRom } from './helpers/fixtures';

const STOCK_623 = 'b7ae88a5f388c076ac35a0f36fec5be4e1d27701';
const OEM_623 = '1fc4570fbb770068ab4abf27d0e5f4dcd2fbc7af';

interface ExplorerMap {
  no: number;
  entry: number;
  header: number;
  layout: string;
  axes: { input: string; count: number; raw: number[] }[];
  data: number;
  values: number[];
  headerBytes: number[];
}

/** tests/fixtures/explorer/explorer-623-maps.json, written by scripts/export_explorer_maps.py. */
const explorer: { romSha1: string; maps: ExplorerMap[] } = JSON.parse(
  readFileSync(join(FIXTURES, 'explorer', 'explorer-623-maps.json'), 'utf-8'),
);

function load(sha: string) {
  const rom = readCommittedRom(sha);
  const analysis = analyseRom(rom);
  const r = loadMaps(rom, analysis);
  if (!r.ok) throw new Error(r.reason);
  return { rom, analysis, set: r.set };
}

/** Axes of an axis-only map, read from its bytes in the ROM (the explorer lists these maps as raw, without axes):
 *  per axis one descriptor byte (the input), a count and that many m3_delta bytes. */
function axesFromBytes(bytes: number[]): { input: string; count: number; raw: number[] }[] {
  const out: { input: string; count: number; raw: number[] }[] = [];
  for (let i = 0; i < bytes.length;) {
    const count = bytes[i + 1];
    out.push({
      input: bytes[i].toString(16).toUpperCase().padStart(2, '0'),
      count,
      raw: decodeBreakpoints(bytes.slice(i + 2, i + 2 + count)),
    });
    i += 2 + count;
  }
  return out;
}

const axisView = (m: DecodedMap) => m.axes.map(a => ({ input: a.input, count: a.count, raw: a.raw }));

describe('m3_delta breakpoints', () => {
  it('decodes the schema example 0xD74A CB 03 19 19 67 to 103, 128, 153', () => {
    expect(decodeBreakpoints([0x19, 0x19, 0x67])).toEqual([103, 128, 153]);
  });
  it('decodes the forum example D5 02 0E A6 to 76, 90', () => {
    expect(decodeBreakpoints([0x0e, 0xa6])).toEqual([76, 90]);
  });
});

describe('scaling equations', () => {
  it('evaluates the definition grammar', () => {
    expect(compileEquation('x * 40')(100)).toBe(4000);
    expect(compileEquation('(x - 60) * 0.75')(100)).toBe(30);
    expect(compileEquation('1 / (x / 128) * 14.7')(128)).toBeCloseTo(14.7);
    expect(compileEquation('-x + 3')(1)).toBe(2);
  });
  it('refuses anything else', () => {
    expect(() => compileEquation('alert(1)')).toThrow();
    expect(() => compileEquation('x ** 2')).toThrow();
  });
  it('inverts linear and non-linear scalings', () => {
    expect(invertScaling('x * 0.05', undefined, 2.5, 0, 255)).toBe(50);
    expect(invertScaling('x - 128', 'x + 128', -3, 0, 255)).toBe(125);
    expect(invertScaling('1 / (x / 128) * 14.7', undefined, 14.7, 0, 255)).toBe(128);
  });
});

describe('map engine on stock 413/623 (466.29) equals the explorer', () => {
  const { set } = load(STOCK_623);
  const byNo = new Map(explorer.maps.map(m => [m.no, m]));

  it('fixture is for the same ROM and every index entry', () => {
    expect(explorer.romSha1).toBe(STOCK_623);
    expect(set.maps.map(m => m.no)).toEqual(explorer.maps.map(m => m.no));
    expect(set.maps.map(m => [m.entryAddr, m.pointer])).toEqual(explorer.maps.map(m => [m.entry, m.header]));
  });

  it('2D and 3D maps: axes (raw) and data', () => {
    const maps = set.maps.filter(m => m.kind === '2d' || m.kind === '3d');
    expect(maps).toHaveLength(131);
    for (const m of maps) {
      const e = byNo.get(m.no)!;
      expect(e.layout, `map ${m.no}`).toBe(m.kind === '2d' ? '2' : '3');
      expect(axisView(m), `map ${m.no} axes`).toEqual(e.axes);
      expect(m.dataAddr, `map ${m.no} data address`).toBe(e.data);
      expect(m.raw, `map ${m.no} data`).toEqual(e.values);
    }
  });

  it('axis-only maps (0x3563): axes equal, no data of their own', () => {
    const maps = set.maps.filter(m => m.kind === 'axis_only');
    expect(maps.map(m => m.no)).toEqual([128, 136, 137]);
    for (const m of maps) {
      expect(axisView(m), `map ${m.no}`).toEqual(axesFromBytes(byNo.get(m.no)!.values));
      expect(m.dataAddr).toBeNull();
      expect(m.raw).toEqual([]);
    }
  });

  it('data-only maps: data equals the explorer bytes, axes equal the referenced axis-only maps', () => {
    const maps = set.maps.filter(m => m.kind === 'data_only');
    expect(maps).toHaveLength(15);
    for (const m of maps) {
      const e = byNo.get(m.no)!;
      // The explorer reads entry 134 (0xE51A) as a 2D header; its bytes from the pointer are header + values.
      const bytes = e.layout === '2' ? [...e.headerBytes, ...e.values] : e.values;
      expect(m.dataAddr, `map ${m.no}`).toBe(e.header);
      expect(m.raw, `map ${m.no} data`).toEqual(bytes.slice(0, m.raw.length));
      expect(m.raw.length, `map ${m.no} size`).toBe(m.no <= 135 ? 10 : 32);
      const axisMaps = m.no <= 135 ? [128] : [136, 137];
      expect(axisView(m), `map ${m.no} axes`).toEqual(axisMaps.flatMap(n => axesFromBytes(byNo.get(n)!.values)));
      expect([m.rows, m.cols]).toEqual(m.no <= 135 ? [10, 1] : [16, 2]);
    }
  });

  it('labels axes with the input and its scaling, and keeps proof next to values', () => {
    const m = set.byNo.get(4)!;
    expect(m.axes[0].input).toBe('D0');
    expect(m.axes[0].inputName).toMatch(/engine speed/i);
    expect(m.axes[0].scaling?.id).toBe('rpm_x40');
    expect(m.axes[0].scaling?.proof.level).toBe('car-confirmed');
    expect(m.axes[0].scaled?.[0]).toBe(17 * 40);
    expect(m.proof.structure.level).toBe('disasm-confirmed');
    expect(m.proof.meaning.level).toBe('disasm-confirmed');
  });

  it('no map is flagged as OEM update area on a chip without update', () => {
    expect(set.updateAreaStart).toBeNull();
    expect(set.maps.filter(m => m.inUpdateArea)).toEqual([]);
    expect(set.maps.filter(m => m.warnings.length && m.kind !== 'data_only')).toEqual([]);
  });
});

describe('cell edit through src/edit', () => {
  it('changes exactly that byte plus the calibration checksum word', () => {
    const { rom, set } = load(STOCK_623);
    const m = set.byNo.get(4)!;
    const a = cellAddress(m, 2, 3);
    const before = rom[a];
    const w = writeCellRaw(rom, m, 2, 3, (before + 7) & 0xff);
    expect(w.ok).toBe(true);
    if (!w.ok) return;
    expect(w.entries).toHaveLength(1);
    expect(w.entries[0]).toMatchObject({ offset: a, address: a, oldValue: before, newValue: (before + 7) & 0xff });
    const saved = saveRom(w.data, w.entries);
    expect(saved.checksumsOk).toBe(true);
    const changed: number[] = [];
    for (let i = 0; i < rom.length; i++) if (saved.data[i] !== rom[i]) changed.push(i);
    // the cell, then the calibration checksum word (its high byte only changes on a carry)
    expect(changed[0]).toBe(a);
    expect(changed.slice(1).every(x => x === 0xe7b0 || x === 0xe7b1)).toBe(true);
    expect(changed).toContain(0xe7b1);
    expect(saved.fixes.map(f => f.wordAddr)).toEqual([0xe7b0]);
    // read back through the engine
    const r = loadMaps(saved.data, analyseRom(saved.data));
    expect(r.ok && r.set.byNo.get(4)!.raw[2 * m.cols + 3]).toBe((before + 7) & 0xff);
  });

  it('refuses values the cell cannot hold', () => {
    const { rom, set } = load(STOCK_623);
    const m = set.byNo.get(1)!;
    expect(writeCellRaw(rom, m, 0, 0, 256).ok).toBe(false);
    expect(writeCellRaw(rom, m, 0, 0, -1).ok).toBe(false);
  });

  it('converts physical values through the map scaling', () => {
    const { set } = load(STOCK_623);
    const m = set.maps.find(x => x.scaling?.equation === '(x - 60) * 0.75')!;
    expect(physicalToRaw(m, 30)).toBe(100);
    expect(physicalToRaw(m, 1000)).toBeNull();
  });
});

describe('OEM-updated 413/623 (372.08, two descriptors)', () => {
  const { analysis, set } = load(OEM_623);
  const stock = load(STOCK_623).set;

  it('reads the table index of the active (update) descriptor', () => {
    expect(analysis.oemUpdate).toBe(true);
    expect(set.descriptor.index).toBe(0xe96a);
    expect(set.updateAreaStart).toBe(0xe7b2);
  });

  it('decodes the relocated maps from the update area and warns', () => {
    const moved = set.maps.filter(m => m.pointer >= 0xe7b2);
    expect(moved.map(m => m.no)).toEqual([1, 2, 8, 10, 11, 27, 35, 37, 38, 52, 53, 54, 70, 71, 114, 115, 121]);
    for (const m of moved) {
      const s = stock.byNo.get(m.no)!;
      expect(m.inUpdateArea, `map ${m.no}`).toBe(true);
      expect(m.warnings.join(' ')).toMatch(/OEM update area/);
      expect(m.axes.map(a => [a.input, a.count]), `map ${m.no}`).toEqual(s.axes.map(a => [a.input, a.count]));
      expect(m.axes.every(a => a.raw.every((v, i) => i === 0 || v >= a.raw[i - 1])), `map ${m.no} ascending`).toBe(true);
      expect(m.dataAddr! >= 0xe7b2 && m.dataAddr! + m.raw.length <= 0xe96a, `map ${m.no} data in update area`).toBe(true);
    }
    // map 1 header 0xE8B6 in the update area
    expect(set.byNo.get(1)!.header).toEqual({ start: 0xe8b6, end: 0xe8b6 + 7 });
  });

  it('keeps maps that were not moved in the original area, without warning', () => {
    const kept = set.maps.filter(m => m.pointer < 0xe7b2);
    expect(kept).toHaveLength(132);
    expect(kept.filter(m => m.inUpdateArea)).toEqual([]);
  });
});

describe('definition matching', () => {
  it('only 623 has a knowledge file; other versions get structure-only maps from their own table index', () => {
    const other = readCommittedRom('1340a3466c2acd9c1615f93d54fc96eb50c90355');
    const a = analyseRom(other);
    expect(a.ident?.boschSw).not.toBe('1267357623');
    expect(definitionFor(a)).toBeNull();
    const r = loadMaps(other, a);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.set.maps.length).toBeGreaterThan(100);
      expect(r.set.maps.every(m => m.proof.meaning.level === 'unproven')).toBe(true);
    }
    expect(definitionFor(analyseRom(readCommittedRom(STOCK_623)))?.version.bosch_sw).toBe('1267357623');
  });

  it('a file without a Bosch ident gets a plain message', () => {
    const blank = new Uint8Array(65536).fill(0xff);
    const r = loadMaps(blank, analyseRom(blank));
    expect(r.ok).toBe(false);
  });

  it('supports second_map (schema 0.2) and the 0.1 fallback the same way', () => {
    const rom = readCommittedRom(STOCK_623);
    const a = analyseRom(rom);
    const def = definitionFor(a)!;
    const withSecond: Definition = JSON.parse(JSON.stringify(def));
    const without: Definition = JSON.parse(JSON.stringify(def));
    for (const d of [withSecond, without]) {
      for (const m of d.maps) {
        for (const ax of m.axes) {
          if (ax.source === 'reuse_previous' && ax.dimensions === 2) {
            if (d === withSecond) ax.second_map = 137;
            else delete ax.second_map;
          }
        }
      }
    }
    const s1 = decodeMaps(rom, a, withSecond)!;
    const s2 = decodeMaps(rom, a, without)!;
    for (let no = 138; no <= 145; no++) {
      expect(axisView(s1.byNo.get(no)!)).toEqual(axisView(s2.byNo.get(no)!));
      expect(s1.byNo.get(no)!.raw).toEqual(s2.byNo.get(no)!.raw);
      expect(s1.byNo.get(no)!.warnings.filter(w => /axis/i.test(w))).toEqual([]);
    }
  });

  it('arrays in definitions/623.json decode to their stock bytes, with scalings that compile', () => {
    const rom = readCommittedRom(STOCK_623);
    const a = analyseRom(rom);
    const def = definitionFor(a)!;
    const s = decodeMaps(rom, a, def)!;
    expect(s.arrays.length).toBe((def.arrays ?? []).length);
    for (const ar of def.arrays ?? []) {
      const got = s.arrays.find(x => x.id === ar.id)!;
      expect(got.address, ar.id).toBe(parseInt(ar.address, 16));
      if (ar.stock_raw) {
        const bytes = Array.from(rom.subarray(got.address, got.address + ar.size_bytes), b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
        expect(bytes, ar.id).toBe(ar.stock_raw);
      }
      expect(got.scaled?.every(Number.isFinite) ?? true, ar.id).toBe(true);
    }
  });

  it('maps 144 and 145 (spare cylinder 7/8 slots) are marked unused, warned and still editable', () => {
    const rom = readCommittedRom(STOCK_623);
    const a = analyseRom(rom);
    const s = decodeMaps(rom, a, definitionFor(a)!)!;
    expect(s.maps.filter(m => !m.used).map(m => m.no)).toEqual([144, 145]);
    for (const no of [144, 145]) {
      const m = s.byNo.get(no)!;
      expect(m.unusedEvidence?.evidence?.length, `map ${no}`).toBeGreaterThan(0);
      expect(m.warnings.join(' ')).toMatch(/does not read this map/);
      expect(writeCellRaw(rom, m, 0, 0, (m.raw[0] + 1) & 0xff).ok).toBe(true);
    }
    expect(s.maps.filter(m => m.used).every(m => m.unusedEvidence === null)).toBe(true);
    expect(s.arrays.filter(x => !x.used).map(x => [x.id, x.unusedEvidence?.level])).toEqual([['cylinder_trim_spare', 'disasm-confirmed']]);
  });

  it('reads arrays (schema 0.2) through the base register', () => {
    const rom = readCommittedRom(STOCK_623);
    const a = analyseRom(rom);
    const def: Definition = JSON.parse(JSON.stringify(definitionFor(a)!));
    def.arrays = [{
      id: 'maf_table', name: 'MAF table', address: '0xD290', base_relative: { register: 'R6C', displacement: '0x0002' },
      element: 'u16le', rows: 4, cols: 1, size_bytes: 8, scaling: 'raw_byte',
      proof: { structure: { level: 'unproven' }, meaning: { level: 'unproven' } },
    }];
    const s = decodeMaps(rom, a, def)!;
    expect(s.arrays[0].address).toBe(0xd290);
    expect(s.arrays[0].raw).toEqual([0, 2, 4, 6].map(k => rom[0xd290 + k] | (rom[0xd291 + k] << 8)));
  });
});
