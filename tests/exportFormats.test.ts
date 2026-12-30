/**
 * Format checks for the TunerPro XDF and RomRaider XML downloads.
 *
 * Neither tool ships a schema we can run offline, so these tests check the
 * structure both tools read (element names, required attributes, references,
 * address bounds) and tie the stock 623 output to bytes read independently
 * from the ROM. Opening the files in the real tools is the owner check in
 * docs/real-tool-check.md.
 */
import { describe, expect, it } from 'vitest';
import { DOMParser } from '@xmldom/xmldom';
import { analyseRom } from '../src/rom';
import { exportRomRaider, exportXdf, generateDefinition, GenResult } from '../src/defgen';
import { compileEquation } from '../src/maps/scaling';
import { CHECKSUM_TITLE, fitTunerPro, INFO_TITLE, SHORTENED_NOTE, splitTunerPro, TUNERPRO_TEXT_MAX, xmlBytes } from '../src/defgen/export/xdf';
import { readCommittedRom } from './helpers/fixtures';

const STOCK_623 = 'b7ae88a5f388c076ac35a0f36fec5be4e1d27701';
const OEM_623 = '1fc4570fbb770068ab4abf27d0e5f4dcd2fbc7af';
const SW_715 = 'ee6f67639dd994b852e93f9772b66b4bc4d01cf7';

function gen(sha: string) {
  const rom = readCommittedRom(sha);
  const g: GenResult = generateDefinition(rom, analyseRom(rom));
  if (!g.ok) throw new Error(g.reason);
  return { rom, def: g.definition };
}

function parse(text: string): Document {
  const errors: string[] = [];
  const doc = new DOMParser({ onError: (level, msg) => { if (level !== 'warning') errors.push(msg); } }).parseFromString(text, 'text/xml');
  expect(errors).toEqual([]);
  return doc as unknown as Document;
}

const kids = (e: Element, name?: string) => Array.from(e.childNodes).filter(n => n.nodeType === 1 && (!name || n.nodeName === name)) as Element[];
const kid = (e: Element, name: string) => {
  const k = kids(e, name);
  expect(k.length, `<${name}> in <${e.nodeName}>`).toBe(1);
  return k[0];
};
const num = (s: string | null) => Number(s);
const hexAttr = (e: Element, a: string) => {
  const v = e.getAttribute(a);
  expect(v, a).toMatch(/^0x[0-9A-Fa-f]+$/);
  return parseInt(v!, 16);
};
const BYTES: Record<string, number> = { '8': 1, '16': 2 };

/** M3.x axis code: top breakpoint = 256 - last byte, each lower = next - own byte. */
function decodeAxis(rom: Uint8Array, bpAddr: number, n: number): number[] {
  const out = new Array<number>(n);
  out[n - 1] = 256 - rom[bpAddr + n - 1];
  for (let i = n - 2; i >= 0; i--) out[i] = out[i + 1] - rom[bpAddr + i];
  return out;
}

const CASES = [['stock 623', STOCK_623], ['OEM 623', OEM_623], ['715', SW_715]] as const;

describe('TunerPro XDF structure', () => {
  for (const [name, sha] of CASES) {
    it(`${name}: header, categories, ids, axes and addresses are consistent`, () => {
      const { rom, def } = gen(sha);
      const doc = parse(exportXdf(def, rom));
      const root = doc.documentElement as unknown as Element;
      expect(root.nodeName).toBe('XDFFORMAT');
      expect(root.getAttribute('version')).toBe('1.60');
      expect(kids(root).map(k => k.nodeName).filter((n, i, a) => a.indexOf(n) === i)).toEqual(
        expect.arrayContaining(['XDFHEADER', 'XDFTABLE']),
      );
      expect(kids(root)[0].nodeName).toBe('XDFHEADER');
      for (const k of kids(root)) expect(['XDFHEADER', 'XDFTABLE', 'XDFCONSTANT', 'XDFFLAG', 'XDFCHECKSUM']).toContain(k.nodeName);

      // header: base offset 0 (all exported addresses are file offsets), region = whole file
      const header = kid(root, 'XDFHEADER');
      const base = kid(header, 'BASEOFFSET');
      expect(base.getAttribute('offset')).toBe('0');
      expect(base.getAttribute('subtract')).toBe('0');
      for (const n of ['flags', 'deftitle', 'description', 'author']) expect(kid(header, n).textContent!.length).toBeGreaterThan(0);
      kid(header, 'DEFAULTS');
      const region = kid(header, 'REGION');
      expect(hexAttr(region, 'startaddress')).toBe(0);
      expect(hexAttr(region, 'size')).toBe(rom.length);

      // categories: contiguous 0..n-1, unique names; every CATEGORYMEM points at one (1-based)
      const cats = kids(header, 'CATEGORY');
      expect(cats.map(c => hexAttr(c, 'index'))).toEqual(cats.map((_, i) => i));
      const catNames = cats.map(c => c.getAttribute('name'));
      expect(new Set(catNames).size).toBe(catNames.length);

      const items = kids(root).filter(k => k.nodeName !== 'XDFHEADER');
      const ids = items.map(i => i.getAttribute('uniqueid'));
      expect(new Set(ids).size).toBe(ids.length);
      for (const it of items) {
        expect(it.getAttribute('uniqueid')).toMatch(/^0x[0-9A-F]+$/);
        expect(kid(it, 'title').textContent!.length).toBeGreaterThan(0);
        if (it.nodeName === 'XDFCHECKSUM') continue; // no category, as in the owner's master XDF
        const mem = kid(it, 'CATEGORYMEM');
        expect(num(mem.getAttribute('category'))).toBeGreaterThanOrEqual(1);
        expect(num(mem.getAttribute('category'))).toBeLessThanOrEqual(cats.length);
      }

      const checkData = (e: Element, cells: number) => {
        const bytes = BYTES[e.getAttribute('mmedelementsizebits')!];
        expect(bytes).toBeDefined();
        const addr = hexAttr(e, 'mmedaddress');
        expect(addr + cells * bytes).toBeLessThanOrEqual(rom.length);
        const flags = hexAttr(e, 'mmedtypeflags');
        expect(flags & ~0x07).toBe(0);
        expect(flags & 0x04).toBe(0); // the DME stores row-major; never column-major
        if (bytes === 1) expect(flags & 0x02).toBe(0);
      };

      for (const t of kids(root, 'XDFTABLE')) {
        const axes = kids(t, 'XDFAXIS');
        expect(axes.map(a => a.getAttribute('id'))).toEqual(['x', 'y', 'z']);
        const [x, y, z] = axes;
        const data = kid(z, 'EMBEDDEDDATA');
        const rows = num(data.getAttribute('mmedrowcount'));
        const cols = num(data.getAttribute('mmedcolcount'));
        expect(rows).toBeGreaterThanOrEqual(1);
        expect(cols).toBeGreaterThanOrEqual(1);
        checkData(data, rows * cols);
        // static label axes: counts match the table, labels are indexed 0..n-1
        for (const [ax, n] of [[x, cols], [y, rows]] as const) {
          expect(num(kid(ax, 'indexcount').textContent)).toBe(n);
          const labels = kids(ax, 'LABEL');
          expect(labels.length).toBe(n);
          expect(labels.map(l => num(l.getAttribute('index')))).toEqual(labels.map((_, i) => i));
        }
        for (const ax of axes) {
          const math = kid(ax, 'MATH');
          const eq = math.getAttribute('equation')!;
          expect(kid(math, 'VAR').getAttribute('id')).toBe('X');
          expect(Number.isFinite(compileEquation(eq.replace(/X/g, 'x'))(7)), `equation ${eq}`).toBe(true);
        }
        expect(Number.isInteger(num(kid(z, 'decimalpl').textContent))).toBe(true);
        expect(num(kid(z, 'min').textContent)).toBeLessThanOrEqual(num(kid(z, 'max').textContent));
      }

      for (const c of kids(root, 'XDFCONSTANT')) {
        const d = kid(c, 'EMBEDDEDDATA');
        if (kid(c, 'title').textContent!.startsWith(INFO_TITLE)) {
          expect(d.getAttribute('mmedaddress')).toBeNull(); // text only, like the master's INFO entries
          continue;
        }
        checkData(d, 1);
        expect(d.getAttribute('mmedrowcount')).toBeNull();
        kid(kid(c, 'MATH'), 'VAR');
      }
      for (const f of kids(root, 'XDFFLAG')) {
        const d = kid(f, 'EMBEDDEDDATA');
        expect(hexAttr(d, 'mmedaddress')).toBeLessThan(rom.length);
        const mask = kid(f, 'mask').textContent!;
        expect(mask).toMatch(/^0x[0-9A-Fa-f]{1,2}$/);
        expect(parseInt(mask, 16)).toBeGreaterThan(0);
      }
    });
  }

  // TunerPro RT 5.00.10044 closes without a message on a description of 1030 characters
  for (const [name, sha] of CASES) {
    it(`${name}: every description fits TunerPro's text field`, () => {
      const { rom, def } = gen(sha);
      const text = exportXdf(def, rom);
      const descs = Array.from(text.matchAll(/<description>([^<]*)<\/description>/g), m => m[1]);
      expect(descs.length).toBeGreaterThan(100);
      for (const d of descs) expect(new TextEncoder().encode(d).length, d.slice(0, 80)).toBeLessThanOrEqual(TUNERPRO_TEXT_MAX);
    });
  }

  it('stock 623: the file text goes on in INFO entries instead of being cut', () => {
    const { rom, def } = gen(STOCK_623);
    const doc = parse(exportXdf(def, rom));
    const header = doc.getElementsByTagName('XDFHEADER')[0];
    const info = Array.from(doc.getElementsByTagName('XDFCONSTANT')).filter(c => c.getElementsByTagName('title')[0].textContent!.startsWith(INFO_TITLE));
    expect(info.length).toBeGreaterThan(0);
    const all = [header, ...info].map(e => e.getElementsByTagName('description')[0].textContent).join(' ');
    expect(all).not.toContain(SHORTENED_NOTE);
    for (const s of ['delta code', 'checksum', 'Every other one is', 'Addresses are file offsets.', 'proof level']) expect(all).toContain(s);
  });

  /** What TunerPro does on saving the bin: each XDFCHECKSUM in order, 16-bit byte sum, 2-byte store, flags 0x1 = LSB first. */
  function applyTunerProChecksums(doc: Document, bin: Uint8Array): number {
    const sums = Array.from(doc.getElementsByTagName('XDFCHECKSUM'));
    for (const c of sums) {
      const r = kid(c as unknown as Element, 'REGION');
      const h = (n: string) => parseInt(kid(r, n).textContent!, 16);
      expect(kid(r, 'calculationmethod').textContent).toBe('0x0');
      let s = 0;
      for (let a = h('datastart'); a <= h('dataend'); a++) s = (s + bin[a]) & 0xffff;
      const at = h('storeaddress');
      const lsb = (parseInt(c.getAttribute('flags') ?? '0', 16) & 1) === 1;
      [bin[at], bin[at + 1]] = lsb ? [s & 0xff, s >> 8] : [s >> 8, s & 0xff];
    }
    return sums.length;
  }

  for (const [name, sha, n] of [['stock 623', STOCK_623, 3], ['OEM 623', OEM_623, 4], ['715', SW_715, 3]] as const) {
    it(`${name}: TunerPro's checksum entries rebuild the stored words of the stock file`, () => {
      const { rom, def } = gen(sha);
      const doc = parse(exportXdf(def, rom));
      const words = Array.from(doc.getElementsByTagName('XDFCHECKSUM')).map(c => parseInt(kid(kid(c as unknown as Element, 'REGION'), 'storeaddress').textContent!, 16));
      const bin = rom.slice();
      for (const at of words) bin[at] = bin[at + 1] = 0;
      expect(applyTunerProChecksums(doc, bin)).toBe(n);
      expect(Buffer.from(bin).equals(Buffer.from(rom))).toBe(true);
      // and every stored word has an INFO scalar that reads it with the same byte order
      const info = Array.from(doc.getElementsByTagName('XDFCONSTANT')).filter(c => c.getElementsByTagName('title')[0].textContent!.startsWith(CHECKSUM_TITLE));
      expect(info.map(c => parseInt(c.getElementsByTagName('EMBEDDEDDATA')[0].getAttribute('mmedaddress')!, 16))).toEqual(words);
      for (const c of info) expect(c.getElementsByTagName('description')[0].textContent).toMatch(/Stock values? for Bosch/);
    });
  }

  it('stock 623: the INFO notes give the stock values of software 1267357623', () => {
    const { rom, def } = gen(STOCK_623);
    const text = exportXdf(def, rom);
    expect(text).toContain('Stock value for Bosch 0261200413 / software 1267357623: 0xC82C (all 34 stock images in the BROtronic catalogue).');
    expect(text).toContain('Stock value for Bosch 0261200413 / software 1267357623: 0xD200 (all 34 stock images in the BROtronic catalogue).');
    expect(text).toMatch(/Stock values for Bosch 0261200413 \/ software 1267357623: 15 different ones in 34 stock images[^<]*0xDFC3 \(2\)/);
    expect(text).toContain('This file stored 0xDFC3 when the definition was generated: a stock value.');
    // a changed program word is called out
    const tuned = rom.slice();
    tuned[0xfffc] ^= 1;
    expect(exportXdf(def, tuned)).toContain('not the stock value, so this area was changed');
  });

  it('fitTunerPro keeps whole sentences and the NOT USED note, and says it shortened', () => {
    const long = Array.from({ length: 40 }, (_, i) => `Sentence ${i} says something about the map.`).join(' ') + ' NOT USED: this program does not read this map.';
    const fit = fitTunerPro(long, 300);
    expect(xmlBytes(fit)).toBeLessThanOrEqual(300);
    expect(fit.startsWith('Sentence 0 says')).toBe(true);
    expect(fit).toContain('NOT USED: this program does not read this map.');
    expect(fit.endsWith(SHORTENED_NOTE)).toBe(true);
    expect(fitTunerPro('Short text.', 300)).toBe('Short text.');
    const pieces = splitTunerPro(long, 300);
    expect(pieces.join(' ')).toBe(long);
    for (const p of pieces) expect(xmlBytes(p)).toBeLessThanOrEqual(300);
  });

  it('16-bit and signed elements carry the right type flags', () => {
    const { rom, def } = gen(STOCK_623);
    const doc = parse(exportXdf(def, rom));
    const seen = new Set<string>();
    for (const e of Array.from(doc.getElementsByTagName('EMBEDDEDDATA'))) {
      if (!e.getAttribute('mmedtypeflags')) continue;
      seen.add(`${e.getAttribute('mmedelementsizebits')}:${e.getAttribute('mmedtypeflags')}`);
    }
    // every flag combination used is one of the legal ones for its width
    for (const s of seen) expect(['8:0x00', '8:0x01', '16:0x00', '16:0x01', '16:0x02', '16:0x03']).toContain(s);
  });
});

describe('RomRaider XML structure', () => {
  const TYPES = ['1D', '2D', '3D'];
  for (const [name, sha] of CASES) {
    it(`${name}: romid, table types, sizes, scaling and addresses are consistent`, () => {
      const { rom, def } = gen(sha);
      const doc = parse(exportRomRaider(def, rom));
      const root = doc.documentElement as unknown as Element;
      expect(root.nodeName).toBe('roms');
      const roms = kids(root, 'rom');
      expect(roms.length).toBe(1);
      const r = roms[0];
      const romid = kid(r, 'romid');
      for (const n of ['xmlid', 'internalidaddress', 'internalidstring', 'ecuid', 'make', 'model', 'memmodel', 'filesize']) kid(romid, n);
      expect(kid(romid, 'internalidaddress').textContent).toMatch(/^[0-9a-f]+$/);
      expect(kid(romid, 'filesize').textContent).toBe(`${rom.length / 1024}kb`);
      expect(kid(romid, 'xmlid').textContent).toMatch(/^[A-Za-z0-9_-]+$/);

      const tables = kids(r, 'table');
      expect(tables.length).toBeGreaterThan(0);
      const names = new Set<string>();
      for (const t of tables) {
        const type = t.getAttribute('type')!;
        expect(TYPES).toContain(type);
        const tn = t.getAttribute('name')!;
        expect(tn.length).toBeGreaterThan(0);
        expect(names.has(tn), `duplicate name ${tn}`).toBe(false);
        names.add(tn);
        expect(t.getAttribute('category')!.length).toBeGreaterThan(0);
        const storage = t.getAttribute('storagetype')!;
        expect(['uint8', 'int8', 'uint16', 'int16']).toContain(storage);
        expect(['big', 'little']).toContain(t.getAttribute('endian'));
        const bytes = /8$/.test(storage) ? 1 : 2;
        const cols = type === '3D' ? num(t.getAttribute('sizex')) : 1;
        const rows = type === '1D' ? 1 : num(t.getAttribute('sizey'));
        expect(Number.isInteger(cols) && cols >= 1).toBe(true);
        expect(Number.isInteger(rows) && rows >= 1).toBe(true);
        expect(hexAttr(t, 'storageaddress') + rows * cols * bytes).toBeLessThanOrEqual(rom.length);

        const sc = kid(t, 'scaling');
        for (const a of ['units', 'expression', 'to_byte', 'format', 'fineincrement', 'coarseincrement']) expect(sc.getAttribute(a), a).not.toBeNull();
        const f = compileEquation(sc.getAttribute('expression')!);
        expect(Number.isFinite(f(3))).toBe(true);
        expect(Number.isFinite(compileEquation(sc.getAttribute('to_byte')!)(3))).toBe(true);

        const sub = kids(t, 'table');
        const want = type === '1D' ? [] : type === '2D' ? ['Static Y Axis'] : ['Static X Axis', 'Static Y Axis'];
        expect(sub.map(s => s.getAttribute('type'))).toEqual(want);
        for (const s of sub) {
          const n = num(s.getAttribute(s.getAttribute('type') === 'Static X Axis' ? 'sizex' : 'sizey'));
          const data = kids(s, 'data');
          expect(data.length).toBe(n);
          expect(n).toBe(s.getAttribute('type') === 'Static X Axis' ? cols : rows);
          for (const d of data) expect(Number.isFinite(Number(d.textContent))).toBe(true);
        }
      }
    });
  }

  it('the comment does not contain a double hyphen (illegal in XML)', () => {
    const { rom, def } = gen(STOCK_623);
    const text = exportRomRaider(def, rom);
    for (const m of text.matchAll(/<!--([\s\S]*?)-->/g)) expect(m[1]).not.toContain('--');
  });

  it('linear scalings round-trip through to_byte', () => {
    const { rom, def } = gen(STOCK_623);
    const doc = parse(exportRomRaider(def, rom));
    let checked = 0;
    for (const sc of Array.from(doc.getElementsByTagName('scaling'))) {
      const fwd = compileEquation(sc.getAttribute('expression')!);
      const back = compileEquation(sc.getAttribute('to_byte')!);
      const a = fwd(1) - fwd(0);
      const linear = a !== 0 && Math.abs(fwd(100) - (fwd(0) + a * 100)) < 1e-9;
      if (!linear) continue;
      for (const raw of [0, 1, 17, 100, 200]) expect(back(fwd(raw))).toBeCloseTo(raw, 6);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
  });
});

describe('stock 623 map 1 in both downloads', () => {
  const { rom, def } = gen(STOCK_623);
  const map1 = def.maps.find(m => m.index.number === 1)!;

  it('the ROM bytes at 0xD598 decode to 23/51/77/104/184 with data 0 0 4 4 2', () => {
    expect(parseInt(map1.header_address!, 16)).toBe(0xd598);
    expect(rom[0xd599]).toBe(5); // header: [descriptor][count]
    expect(decodeAxis(rom, 0xd59a, 5)).toEqual([23, 51, 77, 104, 184]);
    expect(Array.from(rom.subarray(0xd59f, 0xd59f + 5))).toEqual([0, 0, 4, 4, 2]);
    expect(map1.axes[0]).toMatchObject({ stock_values: [23, 51, 77, 104, 184] });
  });

  it('XDF: map 1 reads 5 raw bytes at file offset 0xD59F with a 5-label axis', () => {
    const doc = parse(exportXdf(def, rom));
    const t = Array.from(doc.getElementsByTagName('XDFTABLE')).find(x => x.getElementsByTagName('title')[0].textContent!.startsWith('#001 '))! as unknown as Element;
    const z = kids(t, 'XDFAXIS').find(a => a.getAttribute('id') === 'z')!;
    const d = kid(z, 'EMBEDDEDDATA');
    expect(hexAttr(d, 'mmedaddress')).toBe(0xd59f);
    expect(num(d.getAttribute('mmedcolcount'))).toBe(5);
    expect(num(d.getAttribute('mmedrowcount'))).toBe(1);
    expect(Array.from(rom.subarray(0xd59f, 0xd59f + 5))).toEqual([0, 0, 4, 4, 2]);
    const x = kids(t, 'XDFAXIS').find(a => a.getAttribute('id') === 'x')!;
    expect(kids(x, 'LABEL').map(l => l.getAttribute('value'))).toEqual(['-30.75', '-9.75', '9.75', '30', '90']);
  });

  it('RomRaider: map 1 is a 2D table of 5 uint8 at 0xD59F', () => {
    const doc = parse(exportRomRaider(def, rom));
    const t = kids(doc.getElementsByTagName('rom')[0] as unknown as Element, 'table').find(x => x.getAttribute('name')!.startsWith('#001 '))!;
    expect(t.getAttribute('type')).toBe('2D');
    expect(t.getAttribute('storagetype')).toBe('uint8');
    expect(hexAttr(t, 'storageaddress')).toBe(0xd59f);
    expect(num(t.getAttribute('sizey'))).toBe(5);
    expect(kids(kid(t, 'table'), 'data').map(d => d.textContent)).toEqual(['-30.75', '-9.75', '9.75', '30', '90']);
  });
});
