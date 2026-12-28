/**
 * TunerPro XDF (XML flavour, XDFFORMAT 1.60) from a generated definition.
 *
 * - Addresses are file offsets (BASEOFFSET 0).
 * - TunerPro: x = columns, y = rows, data row-major. A curve is one row
 *   (rowcount 1, colcount n) with its axis on x; a 3D map has the first
 *   header axis on y (rows) and the second on x (columns), as the DME
 *   stores it (cell = row * cols + col).
 * - Axes are static LABEL lists (see AXIS_NOTE).
 * - EMBEDDEDDATA mmedtypeflags: 0x01 signed, 0x02 LSB first.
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
  ExportContext,
  exportContext,
  flagDescription,
  flagTitle,
  fmt,
  hex4,
  mapDescription,
  mapTitle,
  physicalRange,
  PROOF_NOTE,
  provenNote,
  scalingInfoOf,
  sentence,
  tunerProEquation,
  unitsOf,
  xml,
} from './common';

const BITS: Record<ElementType, number> = { u8: 8, s8: 8, u16le: 16, s16le: 16, u16be: 16, s16be: 16 };

function typeFlags(e: ElementType): string {
  let f = 0;
  if (e.startsWith('s')) f |= 0x01;
  if (e.endsWith('le')) f |= 0x02;
  return '0x' + f.toString(16).toUpperCase().padStart(2, '0');
}

const math = (eq: string, ind: string) => `${ind}<MATH equation="${xml(tunerProEquation(eq))}">\n${ind}  <VAR id="X" />\n${ind}</MATH>`;

function labelAxis(id: 'x' | 'y', labels: string[], units: string | null, ind: string): string {
  const out = [
    `${ind}<XDFAXIS id="${id}" uniqueid="0x0">`,
    `${ind}  <EMBEDDEDDATA mmedelementsizebits="8" mmedmajorstridebits="-32" mmedminorstridebits="0" />`,
  ];
  if (units) out.push(`${ind}  <units>${xml(units)}</units>`);
  out.push(
    `${ind}  <indexcount>${labels.length}</indexcount>`,
    `${ind}  <outputtype>4</outputtype>`,
    `${ind}  <datatype>0</datatype>`,
    `${ind}  <unittype>0</unittype>`,
    `${ind}  <DALINK index="0" />`,
    ...labels.map((l, i) => `${ind}  <LABEL index="${i}" value="${xml(l)}" />`),
    math('x', ind + '  '),
    `${ind}</XDFAXIS>`,
  );
  return out.join('\n');
}

interface TableSpec {
  title: string;
  description: string;
  category: number;
  address: number;
  element: ElementType;
  rows: number;
  cols: number;
  rowLabels: string[];
  rowUnits: string | null;
  colLabels: string[];
  colUnits: string | null;
  scaling: ScalingInfo | null;
}

function table(t: TableSpec, uid: number): string {
  const ind = '    ';
  const curve = t.cols === 1;
  // a curve is one TunerPro row with the axis on x
  const rowcount = curve ? 1 : t.rows;
  const colcount = curve ? t.rows : t.cols;
  const x = curve ? { labels: t.rowLabels, units: t.rowUnits } : { labels: t.colLabels, units: t.colUnits };
  const y = curve ? { labels: ['value'], units: null } : { labels: t.rowLabels, units: t.rowUnits };
  const [min, max] = physicalRange(t.element, t.scaling);
  const dec = t.scaling ? t.scaling.decimals : 0;
  return [
    `  <XDFTABLE uniqueid="${hex4(uid)}" flags="0x0">`,
    `${ind}<title>${xml(t.title)}</title>`,
    `${ind}<description>${xml(t.description)}</description>`,
    `${ind}<CATEGORYMEM index="0" category="${t.category + 1}" />`,
    labelAxis('x', x.labels, x.units, ind),
    labelAxis('y', y.labels, y.units, ind),
    `${ind}<XDFAXIS id="z">`,
    `${ind}  <EMBEDDEDDATA mmedtypeflags="${typeFlags(t.element)}" mmedaddress="${hex4(t.address)}" mmedelementsizebits="${BITS[t.element]}" mmedrowcount="${rowcount}" mmedcolcount="${colcount}" mmedmajorstridebits="0" mmedminorstridebits="0" />`,
    `${ind}  <units>${xml(unitsOf(t.scaling))}</units>`,
    `${ind}  <decimalpl>${dec}</decimalpl>`,
    `${ind}  <min>${fmt(min, 6)}</min>`,
    `${ind}  <max>${fmt(max, 6)}</max>`,
    `${ind}  <outputtype>1</outputtype>`,
    math(t.scaling?.equation ?? 'x', ind + '  '),
    `${ind}</XDFAXIS>`,
    `  </XDFTABLE>`,
  ].join('\n');
}

const axisUnits = (a: DecodedAxis | undefined) => (a ? axisName(a) : null);

/** Number of XDFTABLE elements exportXdf writes for a definition (maps with data + arrays). */
export function xdfTableCount(ctx: ExportContext): number {
  return ctx.set.maps.filter(m => m.dataAddr !== null).length + ctx.set.arrays.length;
}

export function exportXdf(def: Definition, data: Uint8Array): string {
  const ctx = exportContext(def, data);
  const { set } = ctx;
  const cats: string[] = [];
  const cat = (name: string | undefined) => {
    const n = name || 'Unknown';
    let i = cats.indexOf(n);
    if (i < 0) i = cats.push(n) - 1;
    return i;
  };
  const body: string[] = [];
  let uid = 0x1000;

  const mapsWithData = set.maps.filter((m: DecodedMap) => m.dataAddr !== null);
  for (const m of mapsWithData) {
    body.push(table({
      title: mapTitle(m),
      description: mapDescription(m, ctx),
      category: cat(m.category),
      address: ctx.fileOffset(m.dataAddr!),
      element: m.element,
      rows: m.rows,
      cols: m.cols,
      rowLabels: m.axes[0] ? axisLabels(m.axes[0]) : Array.from({ length: m.rows }, (_, i) => String(i)),
      rowUnits: axisUnits(m.axes[0]),
      colLabels: m.axes[1] ? axisLabels(m.axes[1]) : Array.from({ length: m.cols }, (_, i) => String(i)),
      colUnits: axisUnits(m.axes[1]),
      scaling: m.scaling,
    }, uid++));
  }
  for (const a of set.arrays as DecodedArray[]) {
    body.push(table({
      title: arrayTitle(a),
      description: arrayDescription(a, ctx),
      category: cat(a.category),
      address: ctx.fileOffset(a.address),
      element: a.element,
      rows: a.rows,
      cols: a.cols,
      rowLabels: Array.from({ length: a.rows }, (_, i) => String(i)),
      rowUnits: a.indexInputs[0] ?? 'index',
      colLabels: Array.from({ length: a.cols }, (_, i) => String(i)),
      colUnits: a.indexInputs[1] ?? 'index',
      scaling: a.scaling,
    }, uid++));
  }
  for (const c of def.constants ?? []) {
    const s = scalingInfoOf(def, c.scaling);
    const e = c.element;
    body.push([
      `  <XDFCONSTANT uniqueid="${hex4(uid++)}">`,
      `    <title>${xml(constantTitle(c))}</title>`,
      `    <description>${xml(constantDescription(c, def, ctx))}</description>`,
      `    <CATEGORYMEM index="0" category="${cat(c.category) + 1}" />`,
      `    <EMBEDDEDDATA mmedtypeflags="${typeFlags(e)}" mmedaddress="${hex4(ctx.fileOffset(parseInt(c.address, 16)))}" mmedelementsizebits="${BITS[e]}" mmedmajorstridebits="0" mmedminorstridebits="0" />`,
      `    <units>${xml(unitsOf(s))}</units>`,
      `    <decimalpl>${s ? s.decimals : 0}</decimalpl>`,
      `    <outputtype>1</outputtype>`,
      `    <datatype>0</datatype>`,
      `    <unittype>0</unittype>`,
      `    <DALINK index="0" />`,
      math(s?.equation ?? 'x', '    '),
      `  </XDFCONSTANT>`,
    ].join('\n'));
  }
  for (const f of def.flags ?? []) {
    body.push([
      `  <XDFFLAG uniqueid="${hex4(uid++)}">`,
      `    <title>${xml(flagTitle(f))}</title>`,
      `    <description>${xml(flagDescription(f))}</description>`,
      `    <CATEGORYMEM index="0" category="${cat('Switches') + 1}" />`,
      `    <EMBEDDEDDATA mmedaddress="${hex4(ctx.fileOffset(parseInt(f.address, 16)))}" mmedelementsizebits="8" mmedmajorstridebits="0" mmedminorstridebits="0" />`,
      `    <mask>${xml(f.mask)}</mask>`,
      `  </XDFFLAG>`,
    ].join('\n'));
  }

  const v = def.version;
  const axisOnly = set.maps.filter(m => m.kind === 'axis_only').length;
  const headerDesc = [
    `Generated by BROtronic from the loaded ROM: Bosch ${v.bosch_hw} / software ${v.bosch_sw}${v.ident?.example ? ` (ident ${v.ident.example})` : ''}.`,
    v.description ? sentence(v.description) : '',
    `Maps from this file's table index at ${v.layout.table_index.address} (${set.maps.length} entries; ${axisOnly} axis-only entries have no data and are left out).`,
    'Addresses are file offsets.',
    AXIS_NOTE,
    PROOF_NOTE,
    provenNote(def),
    'TunerPro does not correct the M3.x calibration checksum (16-bit byte sum, stored high byte first at descriptor END - 2): save through BROtronic or fix it with a checksum tool before burning.',
  ].filter(Boolean).join(' ');

  return [
    `<!-- Written by BROtronic (src/defgen) from the loaded ROM. -->`,
    `<XDFFORMAT version="1.60">`,
    `  <XDFHEADER>`,
    `    <flags>0x1</flags>`,
    `    <fileversion>${xml(def.format_version)}</fileversion>`,
    `    <deftitle>${xml(`BROtronic ${v.id} ${v.family} (generated from the ROM)`)}</deftitle>`,
    `    <description>${xml(headerDesc)}</description>`,
    `    <author>BROtronic (generated)</author>`,
    `    <BASEOFFSET offset="0" subtract="0" />`,
    `    <DEFAULTS datasizeinbits="8" sigdigits="2" outputtype="1" signed="0" lsbfirst="0" float="0" />`,
    `    <REGION type="0xFFFFFFFF" startaddress="0x0" size="0x${data.length.toString(16).toUpperCase()}" regionflags="0x0" name="Binary File" desc="This region describes the bin file edited by this XDF" />`,
    ...cats.map((c, i) => `    <CATEGORY index="0x${i.toString(16).toUpperCase()}" name="${xml(c)}" />`),
    `  </XDFHEADER>`,
    ...body,
    `</XDFFORMAT>`,
    '',
  ].join('\n');
}
