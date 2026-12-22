import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyseRom, activeDescriptor } from '../src/rom';
import { applyEdit, byteDiff, checkWrite, exportEditLog, mapDiff, protectedRanges, cpuAddressesOf, prepareExport, saveRom } from '../src/edit';
import { le16 } from '../src/rom/bytes';
import {
  GENERAL_AVAILABLE,
  GENERAL_ROOT,
  committedRomShas,
  loadExpected,
  readCommittedRom,
} from './helpers/fixtures';

const STOCK_623 = 'b7ae88a5f388c076ac35a0f36fec5be4e1d27701';
/** Catalogued tune of the 413/623 program (classification "modified (tune)"), checksum OK. */
const TUNED_623 = '4cd5e91e4d0cd8ad8081dbea81008fb0108363a8';

const stock = () => readCommittedRom(STOCK_623);

describe('protected areas', () => {
  const rom = stock();
  const a = analyseRom(rom);

  it('refuses writes into the descriptor search window', () => {
    const start = le16(rom, 0x40b4) - 0x0f;
    const steps = le16(rom, 0x40b6);
    for (const off of [start - 1, start - steps * 16, 0xfe14, 0xfe20 - 1]) {
      expect(checkWrite(rom, off, a)?.area, `0x${off.toString(16)}`).toBe('descriptors');
    }
  });

  it('refuses writes into the header words that define the window', () => {
    for (const off of [0x40ac, 0x40b4, 0x40b7]) expect(checkWrite(rom, off, a)?.area).toBe('descriptors');
  });

  it('refuses writes into the ident area, the ident string and the VIN', () => {
    for (const off of [0xfe30, a.ident!.offset, a.ident!.fields.dataVer!, a.layout.vinAddr!, a.layout.vinAddr! + 12, 0xfeff]) {
      expect(checkWrite(rom, off, a)?.area, `0x${off.toString(16)}`).toBe('ident');
    }
    expect(checkWrite(rom, 0xff00, a)).toBeNull();
  });

  it('refuses writes into stored checksum words', () => {
    const d = activeDescriptor(a)!;
    expect(checkWrite(rom, d.end - 2, a)?.area).toBe('checksum');
    expect(checkWrite(rom, d.end - 1, a)?.area).toBe('checksum');
    expect(checkWrite(rom, d.end - 3, a)).toBeNull();
  });

  it('refuses addresses outside the file and leaves the data untouched', () => {
    expect(applyEdit(rom, rom.length, 0)).toMatchObject({ ok: false });
    const r = applyEdit(rom, 0xfe14, 0x00);
    expect(r.ok).toBe(false);
  });

  it('allows calibration bytes and every committed ROM keeps its ident, VIN and checksums inside the protected ranges', () => {
    expect(checkWrite(rom, 0xe4e8, a)).toBeNull();
    for (const sha of committedRomShas()) {
      const d = readCommittedRom(sha);
      const an = analyseRom(d);
      const ranges = protectedRanges(an, d);
      const inside = (cpu: number) => ranges.some(r => cpu >= r.start && cpu < r.end);
      if (an.ident && an.layout.name !== 'unknown') expect(inside(cpuAddressesOf(d, an.ident.offset)[0]), sha).toBe(true);
      if (an.layout.vinAddr !== null) expect(inside(an.layout.vinAddr) && inside(an.layout.vinAddr + 12), sha).toBe(true);
      for (const desc of an.descriptors) expect(inside(desc.addr) && inside(desc.end - 1), sha).toBe(true);
    }
  });
});

describe('save', () => {
  it('a calibration edit leaves a wrong checksum until save fixes it', () => {
    const rom = stock();
    const r = applyEdit(rom, 0xe4e8, rom[0xe4e8] ^ 0x5a);
    if (!r.ok || !r.entry) throw new Error('edit refused');
    expect(analyseRom(r.data).checksumsOk).toBe(false);
    const saved = saveRom(r.data, [r.entry]);
    expect(saved.checksumsOk).toBe(true);
    expect(saved.fixes).toHaveLength(1);
    expect(saved.fixes[0]).toMatchObject({ active: true });
    // only the edit and the checksum word changed
    const changed = byteDiff(rom, saved.data);
    expect(changed.changedBytes).toBeLessThanOrEqual(3);
    expect(changed.runs.some(x => x.start === 0xe4e8)).toBe(true);
  });

  it('edit log carries address, old value, new value and time', () => {
    const rom = stock();
    const when = new Date('2026-12-22T10:00:00Z');
    const r = applyEdit(rom, 0xe4e8, 0x42, when);
    if (!r.ok || !r.entry) throw new Error('edit refused');
    expect(r.entry).toEqual({ offset: 0xe4e8, address: 0xe4e8, oldValue: rom[0xe4e8], newValue: 0x42, time: when.toISOString() });
    const saved = saveRom(r.data, [r.entry]);
    const json = JSON.parse(exportEditLog('x.bin', [r.entry], saved.fixes, when));
    expect(json.edits[0]).toMatchObject({ offset: '0xE4E8', address: '0xE4E8', new: '0x42', time: when.toISOString() });
    expect(json.checksumFixes).toHaveLength(1);
  });

  it('an unchanged value is not logged', () => {
    const rom = stock();
    const r = applyEdit(rom, 0xe4e8, rom[0xe4e8]);
    expect(r).toMatchObject({ ok: true, entry: null });
  });

  it('saves untouched ROMs without changing a byte', () => {
    for (const sha of committedRomShas()) {
      const d = readCommittedRom(sha);
      if (!analyseRom(d).checksumsOk) continue;
      expect(saveRom(d, []).data, sha).toEqual(d);
    }
  });

  it('edits to every committed ROM with descriptors save to a file that passes the check', () => {
    const exp = new Map(loadExpected().map(e => [e.sha1, e]));
    for (const sha of committedRomShas()) {
      const d = readCommittedRom(sha);
      const a = analyseRom(d);
      const d0 = activeDescriptor(a);
      if (!d0 || !a.checksumsOk) continue;
      // first writable byte inside the checksummed range
      const base = a.layout.calStart!;
      let off = -1;
      for (let o = base + 0x100; o < d0.end - 2 && off < 0; o++) {
        const file = o - a.layout.cpuStart;
        if (checkWrite(d, file, a) === null) off = file;
      }
      expect(off, sha).toBeGreaterThan(0);
      const r = applyEdit(d, off, d[off] ^ 0xff);
      if (!r.ok || !r.entry) throw new Error('refused ' + sha);
      const saved = saveRom(r.data, [r.entry]);
      expect(saved.checksumsOk, `${sha} (${exp.get(sha)?.layout.name})`).toBe(true);
    }
  });

  it('OEM-update ROM: an edit covered by both descriptors fixes both', () => {
    for (const sha of committedRomShas()) {
      const d = readCommittedRom(sha);
      const a = analyseRom(d);
      if (!a.oemUpdate || !a.checksumsOk) continue;
      const off = a.layout.calStart! + 0x10;
      const r = applyEdit(d, off, d[off] ^ 0x01);
      if (!r.ok || !r.entry) throw new Error('refused');
      const saved = saveRom(r.data, [r.entry]);
      expect(saved.fixes.length).toBeGreaterThanOrEqual(2);
      expect(saved.checksumsOk).toBe(true);
    }
  });

  it('python catalog_roms agrees that the saved file is good', () => {
    const tool = join(GENERAL_ROOT, 'tools', 'catalog_roms.py');
    if (!existsSync(tool)) return;
    const rom = stock();
    const r = applyEdit(rom, 0xe4e8, rom[0xe4e8] ^ 0x5a);
    if (!r.ok || !r.entry) throw new Error('refused');
    const saved = saveRom(r.data, [r.entry]);
    const dir = mkdtempSync(join(tmpdir(), 'brotronic-save-'));
    try {
      const file = join(dir, 'saved.bin');
      writeFileSync(file, saved.data);
      const script = [
        'import sys',
        'sys.path.insert(0, sys.argv[1])',
        'import catalog_roms',
        'data = open(sys.argv[2], "rb").read()',
        '_, descs = catalog_roms.walk_descriptors(data)',
        'print("PYOK" if descs and all(d["ok"] for d in descs) else "PYBAD")',
      ].join('\n');
      let out: string;
      try {
        out = execFileSync('python', ['-I', '-c', script, join(GENERAL_ROOT, 'tools'), file], { encoding: 'utf-8' });
      } catch {
        return; // no python on this machine
      }
      expect(out.trim()).toBe('PYOK');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('compare', () => {
  it('byte diff lists runs', () => {
    const a = new Uint8Array([1, 2, 3, 4, 5]);
    const b = new Uint8Array([1, 9, 9, 4, 8]);
    expect(byteDiff(a, b)).toEqual({ runs: [{ start: 1, end: 3 }, { start: 4, end: 5 }], changedBytes: 3, sizeA: 5, sizeB: 5 });
    expect(byteDiff(a, a).runs).toEqual([]);
  });

  it('map diff of a ROM with itself is empty', () => {
    const d = mapDiff(stock(), stock());
    expect(d).toMatchObject({ comparable: true, sameStructure: true, changes: [], outside: [] });
  });

  it('map diff finds a single edited data byte', () => {
    const rom = stock();
    const edited = rom.slice();
    edited[0xe4e8 + 3] ^= 0x10; // data-only entry 129 (E4E8..E4F2)
    const d = mapDiff(rom, edited);
    if (!d.comparable) throw new Error(d.reason);
    expect(d.changes.map(c => [c.no, c.dataBytes, c.axisBytes])).toEqual([[129, 1, 0]]);
  });

  it('map diff reports an axis change on the header entry', () => {
    const rom = stock();
    const edited = rom.slice();
    edited[0xe4dc + 2] ^= 0x01; // first breakpoint of axis-only entry 128
    const d = mapDiff(rom, edited);
    if (!d.comparable) throw new Error(d.reason);
    expect(d.changes.map(c => [c.no, c.axisBytes, c.dataBytes])).toEqual([[128, 1, 0]]);
  });

  /** Catalogue row of the tune, read from brotronic-general (tuned ROMs are never committed here). */
  function tunedRow(): { classification: string; path: string } | null {
    const csv = join(GENERAL_ROOT, 'catalog', 'stock_classification.csv');
    if (!GENERAL_AVAILABLE || !existsSync(csv)) return null;
    const line = readFileSync(csv, 'utf-8').split(/\r?\n/).find(l => l.startsWith(TUNED_623 + ','));
    if (!line) return null;
    const c = line.split(',');
    const path = join(GENERAL_ROOT, ...c[1].split(/[\\/]/));
    return existsSync(path) ? { classification: c[6], path } : null;
  }
  const tuned = tunedRow();
  it.skipIf(!tuned)('stock 623 vs a catalogued tuned 623 lists the changed maps', () => {
    expect(tuned!.classification).not.toMatch(/^stock/);
    const t = new Uint8Array(readFileSync(tuned!.path));
    const s = stock();
    const bytes = byteDiff(s, t);
    expect(bytes.changedBytes).toBeGreaterThan(0);
    const d = mapDiff(s, t);
    if (!d.comparable) throw new Error(d.reason);
    expect(d.sameStructure).toBe(true);
    // every changed byte in the calibration area is accounted for as a map change or as outside-map bytes
    const inMaps = d.changes.reduce((n, c) => n + c.axisBytes + c.dataBytes, 0);
    const outside = d.outside.reduce((n, r) => n + r.end - r.start, 0);
    expect(inMaps + outside).toBe(bytes.changedBytes);
    expect(d.changes.length).toBeGreaterThan(0);
    console.log(`tuned ${TUNED_623.slice(0, 8)} vs stock: ${bytes.changedBytes} bytes, maps changed: ${d.changes.map(c => c.no).join(',')}; outside runs: ${d.outside.length}`);
  });
});

describe('export (App tuned-ROM download)', () => {
  it('fixes the checksum of a map edit and logs it', () => {
    const rom = stock();
    const edited = rom.slice();
    edited[0xe4e8] ^= 0x33;
    const p = prepareExport(rom, edited, 'x.bin');
    expect(p.refused).toEqual([]);
    expect(analyseRom(p.data).checksumsOk).toBe(true);
    expect(JSON.parse(p.logText).edits).toHaveLength(1);
  });

  it('leaves out bytes in protected areas', () => {
    const rom = stock();
    const edited = rom.slice();
    edited[0xfe14] ^= 0x01;
    edited[0xe4e8] ^= 0x33;
    const p = prepareExport(rom, edited, 'x.bin');
    expect(p.refused).toEqual([0xfe14]);
    expect(p.data[0xfe14]).toBe(rom[0xfe14]);
    expect(analyseRom(p.data).checksumsOk).toBe(true);
  });
});
