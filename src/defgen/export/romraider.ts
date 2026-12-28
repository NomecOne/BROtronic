/**
 * RomRaider ECU definition (XML <roms><rom>) from a generated definition.
 *
 * - romid: internalidaddress / internalidstring = the fixed part of the
 *   Bosch ident (part numbers, without the per-chip data stamp), file offset.
 * - Tables: 2D = curve with a Static Y Axis, 3D = map with Static X Axis
 *   (columns = second header axis) and Static Y Axis (rows = first header
 *   axis); RomRaider reads 3D data row by row with X running fastest, which
 *   is how the DME stores it. 1D = constants.
 * - Axes are static label lists (see AXIS_NOTE). Bit flags are left out
 *   (RomRaider switches compare whole bytes).
 */
import type { DecodedArray, DecodedAxis, DecodedMap, ScalingInfo } from '../../maps/engine';
import type { Definition, ElementType } from '../../maps/definition';
import {
  arrayDescription,
  arrayTitle,
  AXIS_NOTE,
  axisLabels,
  axisName,
  constantDescription,
  constantTitle,
  exportContext,
  hex4,
  inverseExpression,
  mapDescription,
  mapTitle,
  PROOF_NOTE,
  provenNote,
  scalingInfoOf,
  sentence,
  unitsOf,
  xml,
} from './common';

const STORAGE: Record<ElementType, string> = { u8: 'uint8', s8: 'int8', u16le: 'uint16', s16le: 'int16', u16be: 'uint16', s16be: 'int16' };
const ENDIAN = (e: ElementType) => (e.endsWith('le') ? 'little' : 'big');

function scaling(s: ScalingInfo | null, ind: string): string {
  const dec = s ? s.decimals : 0;
  const format = dec > 0 ? '0.' + '0'.repeat(dec) : '0';
  const inv = inverseExpression(s);
  const expr = s?.equation ?? 'x';
  return `${ind}<scaling units="${xml(unitsOf(s))}" expression="${xml(expr)}" to_byte="${xml(inv ?? 'x')}" format="${format}" fineincrement="1" coarseincrement="5" />`;
}

function staticAxis(type: 'Static X Axis' | 'Static Y Axis', name: string, labels: string[], ind: string): string {
  const size = type === 'Static X Axis' ? 'sizex' : 'sizey';
  return [
    `${ind}<table type="${type}" name="${xml(name)}" ${size}="${labels.length}">`,
    ...labels.map(l => `${ind}  <data>${xml(l)}</data>`),
    `${ind}</table>`,
  ].join('\n');
}

const indexLabels = (n: number) => Array.from({ length: n }, (_, i) => String(i));
const axisTitle = (a: DecodedAxis | undefined, fallback: string) => (a ? axisName(a) : fallback);

interface Spec {
  name: string;
  category: string;
  description: string;
  address: number;
  element: ElementType;
  rows: number;
  cols: number;
  rowName: string;
  rowLabels: string[];
  colName: string;
  colLabels: string[];
  scaling: ScalingInfo | null;
}

function table(t: Spec): string {
  const ind = '      ';
  const common = `category="${xml(t.category)}" storagetype="${STORAGE[t.element]}" endian="${ENDIAN(t.element)}" storageaddress="${hex4(t.address)}" userlevel="1"`;
  const noInverse = t.scaling && inverseExpression(t.scaling) === null ? ' Not linear: RomRaider shows the values, but typed values are not converted back exactly.' : '';
  if (t.cols === 1) {
    return [
      `    <table type="2D" name="${xml(t.name)}" ${common} sizey="${t.rows}">`,
      scaling(t.scaling, ind),
      staticAxis('Static Y Axis', t.rowName, t.rowLabels, ind),
      `${ind}<description>${xml(t.description + noInverse)}</description>`,
      `    </table>`,
    ].join('\n');
  }
  return [
    `    <table type="3D" name="${xml(t.name)}" ${common} sizex="${t.cols}" sizey="${t.rows}">`,
    scaling(t.scaling, ind),
    staticAxis('Static X Axis', t.colName, t.colLabels, ind),
    staticAxis('Static Y Axis', t.rowName, t.rowLabels, ind),
    `${ind}<description>${xml(t.description + noInverse)}</description>`,
    `    </table>`,
  ].join('\n');
}

export function exportRomRaider(def: Definition, data: Uint8Array): string {
  const ctx = exportContext(def, data);
  const { set } = ctx;
  const v = def.version;
  const names = new Set<string>();
  const unique = (n: string) => {
    let name = n;
    for (let i = 2; names.has(name); i++) name = `${n} (${i})`;
    names.add(name);
    return name;
  };
  const tables: string[] = [];
  for (const m of set.maps.filter((x: DecodedMap) => x.dataAddr !== null)) {
    tables.push(table({
      name: unique(mapTitle(m)),
      category: m.category || 'Unknown',
      description: mapDescription(m, ctx),
      address: ctx.fileOffset(m.dataAddr!),
      element: m.element,
      rows: m.rows,
      cols: m.cols,
      rowName: axisTitle(m.axes[0], 'index'),
      rowLabels: m.axes[0] ? axisLabels(m.axes[0]) : indexLabels(m.rows),
      colName: axisTitle(m.axes[1], 'index'),
      colLabels: m.axes[1] ? axisLabels(m.axes[1]) : indexLabels(m.cols),
      scaling: m.scaling,
    }));
  }
  for (const a of set.arrays as DecodedArray[]) {
    tables.push(table({
      name: unique(arrayTitle(a)),
      category: a.category || 'Unknown',
      description: arrayDescription(a, ctx),
      address: ctx.fileOffset(a.address),
      element: a.element,
      rows: a.rows,
      cols: a.cols,
      rowName: a.indexInputs[0] ?? 'index',
      rowLabels: indexLabels(a.rows),
      colName: a.indexInputs[1] ?? 'index',
      colLabels: indexLabels(a.cols),
      scaling: a.scaling,
    }));
  }
  for (const c of def.constants ?? []) {
    const s = scalingInfoOf(def, c.scaling);
    tables.push([
      `    <table type="1D" name="${xml(unique(constantTitle(c)))}" category="${xml(c.category || 'Unknown')}" storagetype="${STORAGE[c.element]}" endian="${ENDIAN(c.element)}" storageaddress="${hex4(ctx.fileOffset(parseInt(c.address, 16)))}" userlevel="1">`,
      scaling(s, '      '),
      `      <description>${xml(constantDescription(c, def, ctx))}</description>`,
      `    </table>`,
    ].join('\n'));
  }

  const ident = v.ident;
  const identOffset = ident ? ctx.fileOffset(parseInt(ident.address, 16)) : 0;
  // fixed part of the ident: prefix + reversed Bosch HW, SW and BMW numbers (data stamp varies per chip)
  const idString = ident?.example ? ident.example.slice(0, ident.example.length - (/[0-9]{3}\.[0-9]{2}$/.test(ident.example) ? 9 : 3)) : '';
  const notes = [
    `Generated by BROtronic from the loaded ROM (Bosch ${v.bosch_hw} / software ${v.bosch_sw}).`,
    v.description ? sentence(v.description) : '',
    'Storage addresses are file offsets.',
    AXIS_NOTE,
    PROOF_NOTE,
    provenNote(def),
    'RomRaider does not correct the M3.x calibration checksum: save through BROtronic or fix it before burning.',
  ].filter(Boolean).join(' ');

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!-- ${xml(notes).replace(/--/g, '- -')} -->`,
    `<roms>`,
    `  <rom>`,
    `    <romid>`,
    `      <xmlid>${xml(`BROtronic_${v.id}`)}</xmlid>`,
    `      <internalidaddress>${identOffset.toString(16)}</internalidaddress>`,
    `      <internalidstring>${xml(idString)}</internalidstring>`,
    `      <ecuid>${xml(`${v.bosch_hw}_${v.bosch_sw}`)}</ecuid>`,
    `      <year></year>`,
    `      <market></market>`,
    `      <make>BMW</make>`,
    `      <model>${xml(`Bosch Motronic ${v.family}`)}</model>`,
    `      <submodel>${xml(`${v.bosch_hw} / ${v.bosch_sw}`)}</submodel>`,
    `      <transmission></transmission>`,
    `      <memmodel>Intel 8096</memmodel>`,
    `      <flashmethod>EPROM</flashmethod>`,
    `      <filesize>${data.length / 1024}kb</filesize>`,
    `    </romid>`,
    ...tables,
    `  </rom>`,
    `</roms>`,
    '',
  ].join('\n');
}
