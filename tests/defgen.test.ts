import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020';
import { DOMParser } from '@xmldom/xmldom';
import { analyseRom } from '../src/rom';
import { le16 } from '../src/rom/bytes';
import { exportJson, exportRomRaider, exportXdf, generateDefinition, GenResult } from '../src/defgen';
import { INFO_TITLE } from '../src/defgen/export/xdf';
import { decodeMaps } from '../src/maps';
import type { DefHeaderAxis, DefMap, DefReusedAxis, Definition } from '../src/maps';
import { committedRomShas, GENERAL_AVAILABLE, loadExpected, readCatalogueRom, readCommittedRom } from './helpers/fixtures';

const STOCK_623 = 'b7ae88a5f388c076ac35a0f36fec5be4e1d27701';
const OEM_623 = '1fc4570fbb770068ab4abf27d0e5f4dcd2fbc7af';
const SW_715 = 'ee6f67639dd994b852e93f9772b66b4bc4d01cf7';
const SW_609 = '1cb4fbc568e3f595f12a786b61dd38beda4d69b3';
const SW_122 = 'a1332dfc570746a6db31d0a010d8aa5b6677b082';
// in the full catalogue only
const SW_177 = '1fb8127006d42ee52d3e8ffb8891647b9d7a32f1';
const SW_584 = 'f5b6054407462ff75b7b02cf8ec8a86cb6bfd765';

const REPO = join(__dirname, '..');
const schema = JSON.parse(readFileSync(join(REPO, 'schema', 'definition.schema.json'), 'utf-8'));
const knowledge623: Definition = JSON.parse(readFileSync(join(REPO, 'definitions', '623.json'), 'utf-8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

function gen(sha: string) {
  const rom = committedRomShas().includes(sha) ? readCommittedRom(sha) : readCatalogueRom(loadExpected().find(e => e.sha1 === sha)!);
  const g: GenResult = generateDefinition(rom, analyseRom(rom));
  if (!g.ok) throw new Error(g.reason);
  return { rom, def: g.definition, report: g.report };
}

const schemaErrors = (d: unknown) => (validate(d) ? [] : (validate.errors ?? []).slice(0, 10).map(e => `${e.instancePath} ${e.message}`));

function parseXml(text: string) {
  const errors: string[] = [];
  const doc = new DOMParser({ onError: (level, msg) => { if (level !== 'warning') errors.push(msg); } }).parseFromString(text, 'text/xml');
  expect(errors).toEqual([]);
  return doc;
}

/** Addresses, axes and sizes of a map (what must match the knowledge file on the stock chip). */
function shape(m: DefMap) {
  return {
    no: m.index.number,
    kind: m.kind,
    entry: m.index.entry_address,
    offset: m.index.offset,
    pointer: m.pointer,
    header: m.header_address ?? null,
    axes: m.axes.map(a =>
      a.source === 'header'
        ? { d: (a as DefHeaderAxis).descriptor_address, input: a.input, count: a.count, bp: a.breakpoints_address, raw: a.stock_raw, values: a.stock_values }
        : { from: (a as DefReusedAxis).from_map, second: (a as DefReusedAxis).second_map ?? null, dims: (a as DefReusedAxis).dimensions ?? 1 },
    ),
    data: m.data ? { address: m.data.address, rows: m.data.rows, cols: m.data.cols, size: m.data.size_bytes, raw: m.data.stock_raw } : null,
  };
}

describe('generated definitions are schema-valid', () => {
  it('the knowledge file itself validates (sanity check of the validator)', () => {
    expect(schemaErrors(knowledge623)).toEqual([]);
    const broken = JSON.parse(JSON.stringify(knowledge623));
    broken.maps[0].pointer = '0xd598';
    expect(schemaErrors(broken).length).toBeGreaterThan(0);
  });
  for (const sha of committedRomShas()) {
    it(`${sha.slice(0, 8)} validates`, () => {
      const { def } = gen(sha);
      expect(schemaErrors(def)).toEqual([]);
      expect(schemaErrors(JSON.parse(exportJson(def)))).toEqual([]);
    });
  }
});

describe('stock 623 (466.29)', () => {
  const { def, report } = gen(STOCK_623);

  it('equals definitions/623.json on addresses, axes and sizes of every map', () => {
    expect(def.maps.length).toBe(knowledge623.maps.length);
    expect(def.maps.map(shape)).toEqual(knowledge623.maps.map(shape));
    expect(report.unknowns).toEqual([]);
    expect(report.relocated).toBe(0);
    expect(report.mode).toBe('knowledge');
  });

  it('keeps names, scalings, proof and used flags from the knowledge file', () => {
    for (const k of knowledge623.maps) {
      const m = def.maps.find(x => x.index.number === k.index.number)!;
      expect([m.id, m.name, m.scaling, m.proof, m.used]).toEqual([k.id, k.name, k.scaling, k.proof, k.used]);
    }
    expect(def.maps.filter(m => m.used === false).map(m => m.index.number)).toEqual([144, 145]);
  });

  it('equals the knowledge file on layout, arrays, constants and flags', () => {
    const v = def.version;
    const kv = knowledge623.version;
    expect([v.id, v.bosch_hw, v.bosch_sw, v.bmw_hw, v.family]).toEqual([kv.id, kv.bosch_hw, kv.bosch_sw, kv.bmw_hw, kv.family]);
    expect(v.layout.calibration_start).toBe(kv.layout.calibration_start);
    expect(v.layout.calibration_end_exclusive).toBe(kv.layout.calibration_end_exclusive);
    expect(v.layout.table_index.address).toBe(kv.layout.table_index.address);
    expect(v.layout.table_index.entry_count).toBe(kv.layout.table_index.entry_count);
    expect(v.layout.base_registers).toEqual(kv.layout.base_registers);
    expect(v.ident?.address).toBe(kv.ident?.address);
    expect(v.descriptors?.stock).toEqual(kv.descriptors?.stock);
    expect(v.descriptors?.search.window).toEqual(kv.descriptors?.search.window);
    const sums = (d: Definition) => d.version.checksums!.map(c => [c.id, c.range.start, c.range.end, c.stock_value]);
    expect(sums(def)).toEqual(sums(knowledge623));
    const at = (xs: { id: string; address: string; stock_raw?: string }[] = []) => xs.map(x => [x.id, x.address, x.stock_raw]);
    expect(at(def.arrays)).toEqual(at(knowledge623.arrays));
    expect(at(def.constants)).toEqual(at(knowledge623.constants));
    expect(at(def.flags)).toEqual(at(knowledge623.flags));
  });

  it('ident regex matches the file and the knowledge example', () => {
    const re = new RegExp(def.version.ident!.regex);
    expect(re.test(def.version.ident!.example!)).toBe(true);
    expect(re.test(knowledge623.version.ident!.example!)).toBe(true);
  });

  it('protected areas cover the table index, checksum word, descriptor window and ident block', () => {
    const pa = Object.fromEntries((def.protected_areas ?? []).map(p => [p.id, [p.range.start, p.range.end, p.rule]]));
    const kpa = Object.fromEntries((knowledge623.protected_areas ?? []).map(p => [p.id, [p.range.start, p.range.end, p.rule]]));
    for (const id of ['mask_rom_image', 'program', 'table_index', 'calibration_checksum', 'update_area', 'descriptor_window']) {
      expect(pa[id], id).toEqual(kpa[id]);
    }
    expect(pa.id_block?.[2]).toBe('never_edit');
  });

  it('every live check passes', () => {
    expect(report.checks.filter(c => c.ok === false)).toEqual([]);
  });
});

describe('OEM-updated 623 (1fc4570f)', () => {
  const { rom, def, report } = gen(OEM_623);
  const a = analyseRom(rom);
  const active = a.descriptors[a.active!];

  it('reads the update descriptor and gives the relocated addresses', () => {
    expect(def.version.layout.table_index.address).toBe('0xE96A');
    expect(def.version.layout.base_registers?.R68).toBe('0xE7B2');
    expect(report.relocated).toBe(17);
    expect(report.inUpdateArea).toBe(17);
    for (const m of def.maps) {
      expect(m.pointer, `map ${m.index.number}`).toBe('0x' + le16(rom, active.index + 2 * m.index.number).toString(16).toUpperCase().padStart(4, '0'));
    }
    const m1 = def.maps.find(m => m.index.number === 1)!;
    expect(m1.header_address).toBe('0xE8B6');
    expect(m1.name).toBe(knowledge623.maps[0].name);
    const moved = def.maps.filter(m => parseInt(m.pointer, 16) >= 0xe7b2);
    expect(moved).toHaveLength(17);
    for (const m of moved) {
      const k = knowledge623.maps.find(x => x.index.number === m.index.number)!;
      expect(m.pointer).not.toBe(k.pointer);
      expect(m.id).toBe(k.id);
    }
  });

  it('moves scalar constants and flags with the new R68 base', () => {
    const inj = def.constants!.find(c => c.id === 'injector_constant')!;
    expect(inj.address).toBe('0xE7E0');
    expect(inj.stock_value).toBe(43478);
    expect(def.flags!.find(f => f.id === 'o2_closed_loop')!.address).toBe('0xE7BB');
    expect(def.arrays!.find(x => x.id === 'maf_table')!.address).toBe('0xD290');
  });

  it('checks both descriptor checksums live', () => {
    expect(report.checks.filter(c => c.label.startsWith('Checksum of block')).map(c => c.ok)).toEqual([true, true]);
  });
});

describe('programs without a knowledge file get a structure-only definition', () => {
  for (const [name, sha] of [['715', SW_715], ['609', SW_609]] as const) {
    it(`${name}: maps from the table index, every meaning and scaling unproven`, () => {
      const { def, report } = gen(sha);
      expect(report.mode).toBe('structure-only');
      expect(def.version.bosch_sw.endsWith(name)).toBe(true);
      expect(def.maps.length).toBeGreaterThan(100);
      for (const m of def.maps) {
        expect(m.name).toMatch(/structure only/);
        expect(m.proof.meaning.level).toBe('unproven');
        expect(m.proof.structure.level).toBe('unproven');
      }
      for (const s of Object.values(def.scalings)) expect(s.proof.level).toBe('unproven');
      expect(def.arrays).toEqual([]);
      expect(def.constants).toEqual([]);
      // the knowledge-free walk agrees with the descriptor's table index
      expect(def.maps.length + report.unknowns.length).toBe(def.version.layout.table_index.entry_count);
    });
  }
});

describe('knock tables without a knowledge file: data on the axes of the two axis-only entries before them', () => {
  // software, image, rows entry (engine speed), columns entry (load), first and last data entry, address of the first, rows, columns.
  // Checked against the ROM bytes and the routine that reads them (one lookup per axis, then the tables at the joined position).
  const cases = [
    ['413/715', SW_715, 137, 138, 139, 146, 0xe554, 16, 2],
    ['413/609', SW_609, 135, 136, 137, 144, 0xf53c, 16, 2],
    ['413/177', SW_177, 133, 134, 135, 142, 0xf516, 16, 2],
    ['412/122', SW_122, 122, 123, 124, 129, 0xf8a0, 4, 4],
    ['412/584', SW_584, 123, 124, 125, 130, 0xd9ac, 4, 4],
  ] as const;
  const hex = (n: number) => '0x' + n.toString(16).toUpperCase();
  for (const [name, sha, rowsMap, colsMap, first, last, at, rows, cols] of cases) {
    it.skipIf(!committedRomShas().includes(sha) && !GENERAL_AVAILABLE)(`${name}: entries ${first} to ${last} are ${rows} x ${cols}`, () => {
      const { rom, def, report } = gen(sha);
      expect(report.unknowns).toEqual([]);
      const input = (no: number) => (def.maps.find(m => m.index.number === no)!.axes[0] as DefHeaderAxis);
      expect([input(rowsMap).input, input(rowsMap).count, input(colsMap).input, input(colsMap).count]).toEqual(['D0', rows, 'D5', cols]);
      const decoded = decodeMaps(rom, analyseRom(rom), def)!;
      for (let no = first; no <= last; no++) {
        const m = def.maps.find(x => x.index.number === no)!;
        const start = at + (no - first) * rows * cols;
        expect(m.kind).toBe('data_only');
        expect(m.axes).toEqual([{ source: 'reuse_previous', from_map: rowsMap, second_map: colsMap, interpolated: true, dimensions: 2, evidence_site: m.index.entry_address }]);
        expect(m.data).toMatchObject({ address: hex(start), rows, cols, size_bytes: rows * cols, order: 'first_axis_major' });
        expect(m.data!.stock_raw!.split(' ')).toHaveLength(rows * cols);
        expect(m.name).toBe(`Map ${no}: shared-axis data ${rows} x ${cols}, input D0 x D5 (structure only)`);
        expect(m.notes).toContain(`maps ${rowsMap} (rows) and ${colsMap} (columns)`);
        // what the editor shows
        const d = decoded.maps.find(x => x.no === no)!;
        expect([d.rows, d.cols, d.raw.length, d.axes.map(a => a.input)]).toEqual([rows, cols, rows * cols, ['D0', 'D5']]);
      }
    });
  }
});

describe('exports', () => {
  const cases = [['stock 623', STOCK_623], ['OEM 623', OEM_623], ['715', SW_715]] as const;
  for (const [name, sha] of cases) {
    it(`${name}: XDF is well-formed with one table per map with data and per array, at the data addresses`, () => {
      const { rom, def } = gen(sha);
      const doc = parseXml(exportXdf(def, rom));
      expect(doc.documentElement!.nodeName).toBe('XDFFORMAT');
      const tables = Array.from(doc.getElementsByTagName('XDFTABLE'));
      const withData = def.maps.filter(m => m.data);
      expect(tables.length).toBe(withData.length + (def.arrays ?? []).length);
      const z = tables.map(t => Array.from(t.getElementsByTagName('XDFAXIS')).find(x => x.getAttribute('id') === 'z')!.getElementsByTagName('EMBEDDEDDATA')[0]);
      const addrs = z.map(e => parseInt(e.getAttribute('mmedaddress')!, 16));
      expect(addrs.slice(0, withData.length)).toEqual(withData.map(m => parseInt(m.data!.address, 16)));
      withData.forEach((m, i) => {
        const cells = Number(z[i].getAttribute('mmedrowcount')) * Number(z[i].getAttribute('mmedcolcount'));
        expect(cells, `map ${m.index.number}`).toBe(m.data!.rows * m.data!.cols);
        const title = tables[i].getElementsByTagName('title')[0].textContent!;
        expect(title).toContain(`[${m.proof.meaning.level}]`);
        if (m.used === false) expect(title).toContain('[NOT USED]');
      });
      const values = Array.from(doc.getElementsByTagName('XDFCONSTANT')).filter(c => !c.getElementsByTagName('title')[0].textContent!.startsWith(INFO_TITLE));
      expect(values.length).toBe((def.constants ?? []).length);
      expect(doc.getElementsByTagName('XDFFLAG').length).toBe((def.flags ?? []).length);
    });

    it(`${name}: RomRaider XML parses, with the ident and one table per item`, () => {
      const { rom, def } = gen(sha);
      const doc = parseXml(exportRomRaider(def, rom));
      const romid = doc.getElementsByTagName('romid')[0];
      const idAddr = parseInt(romid.getElementsByTagName('internalidaddress')[0].textContent!, 16);
      const idStr = romid.getElementsByTagName('internalidstring')[0].textContent!;
      expect(idStr.length).toBeGreaterThan(20);
      expect(String.fromCharCode(...rom.subarray(idAddr, idAddr + idStr.length))).toBe(idStr);
      const top = Array.from(doc.getElementsByTagName('rom')[0].childNodes).filter(n => n.nodeName === 'table') as unknown as Element[];
      const withData = def.maps.filter(m => m.data);
      expect(top.length).toBe(withData.length + (def.arrays ?? []).length + (def.constants ?? []).length);
      expect(top.slice(0, withData.length).map(t => parseInt(t.getAttribute('storageaddress')!, 16))).toEqual(withData.map(m => parseInt(m.data!.address, 16)));
      const names = top.map(t => t.getAttribute('name'));
      expect(new Set(names).size).toBe(names.length);
      withData.forEach((m, i) => {
        const t = top[i];
        expect(t.getAttribute('type')).toBe(m.data!.cols > 1 ? '3D' : '2D');
        if (m.data!.cols > 1) {
          expect(Number(t.getAttribute('sizex'))).toBe(m.data!.cols);
          expect(Number(t.getAttribute('sizey'))).toBe(m.data!.rows);
        } else expect(Number(t.getAttribute('sizey'))).toBe(m.data!.rows);
      });
    });
  }

  it('XDF axis labels are the decoded breakpoints of this ROM (static)', () => {
    const { rom, def } = gen(STOCK_623);
    const doc = parseXml(exportXdf(def, rom));
    const m4 = def.maps.find(m => m.index.number === 4)!; // 3D, rows D0 x cols D6
    const t = Array.from(doc.getElementsByTagName('XDFTABLE')).find(x => x.getElementsByTagName('title')[0].textContent!.startsWith('#004'))!;
    const axis = (id: string) => Array.from(t.getElementsByTagName('XDFAXIS')).find(x => x.getAttribute('id') === id)!;
    expect(Number(axis('y').getElementsByTagName('indexcount')[0].textContent)).toBe((m4.axes[0] as DefHeaderAxis).count);
    expect(Number(axis('x').getElementsByTagName('indexcount')[0].textContent)).toBe((m4.axes[1] as DefHeaderAxis).count);
    expect(doc.getElementsByTagName('description')[0].textContent).toMatch(/delta code/);
  });

  it('715: a table on two shared axes has both axes in the XDF and the RomRaider file', () => {
    const { rom, def } = gen(SW_715);
    const values = (no: number) => (def.maps.find(m => m.index.number === no)!.axes[0] as DefHeaderAxis).stock_values!;
    const [rows, cols] = [values(137), values(138)];
    const xdf = parseXml(exportXdf(def, rom));
    const t = Array.from(xdf.getElementsByTagName('XDFTABLE')).find(x => x.getElementsByTagName('title')[0].textContent!.startsWith('#139'))!;
    const labels = (id: string) => {
      const ax = Array.from(t.getElementsByTagName('XDFAXIS')).find(x => x.getAttribute('id') === id)!;
      return Array.from(ax.getElementsByTagName('LABEL')).map(l => Number(l.getAttribute('value')));
    };
    expect(labels('y')).toEqual(rows);
    expect(labels('x')).toEqual(cols);
    const rr = parseXml(exportRomRaider(def, rom));
    const top = Array.from(rr.getElementsByTagName('table')).find(x => parseInt(x.getAttribute('storageaddress') ?? '', 16) === 0xe554)!;
    const axis = (kind: string) => {
      const a = Array.from(top.getElementsByTagName('table')).find(x => new RegExp(`${kind} Axis`).test(x.getAttribute('type') ?? ''))!;
      return Array.from(a.getElementsByTagName('data')).map(d => Number(d.textContent));
    };
    expect([top.getAttribute('type'), top.getAttribute('sizey'), top.getAttribute('sizex')]).toEqual(['3D', '16', '2']);
    expect(axis('Y')).toEqual(rows);
    expect(axis('X')).toEqual(cols);
  });

  it('unproven scalings are marked in the units', () => {
    const { rom, def } = gen(SW_715);
    const doc = parseXml(exportXdf(def, rom));
    const units = Array.from(doc.getElementsByTagName('XDFAXIS')).filter(x => x.getAttribute('id') === 'z').map(x => x.getElementsByTagName('units')[0].textContent);
    expect(units.every(u => /\(unproven\)/.test(u ?? ''))).toBe(true);
  });
});
