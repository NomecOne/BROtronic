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
 * - Every <description> is fitted to TUNERPRO_TEXT_MAX (fitTunerPro):
 *   TunerPro RT 5.00.10044 closes without a message on a longer one.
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
import { romChecksums, stockNote } from './checksums';

/**
 * Longest description TunerPro RT reads, in bytes of the escaped XML text.
 * Measured on build 5.00.10044.00: a description of 1020 characters of words
 * opened, one of 1030 closed the program while loading the XDF, without a
 * message. The owner's master XDF keeps every description under 1023.
 */
export const TUNERPRO_TEXT_MAX = 1000;

export const SHORTENED_NOTE = '(Shortened for TunerPro; full text on the BROtronic DEFMAN page.)';

/** Axis note for the file header; table descriptions leave AXIS_NOTE out to save room. */
export const XDF_AXIS_NOTE =
  'Axis labels are fixed values decoded from the map headers of this ROM: the M3.x DME stores breakpoints in a delta code ' +
  'that TunerPro cannot read, so after a tune changes breakpoints, generate a new definition from that file in BROtronic (DEFMAN).';

export const INFO_TITLE = 'INFO About this file';
export const INFO_CATEGORY = 'Info';
export const CHECKSUM_TITLE = 'INFO Checksum';
const INFO_POINTER = `(Continued in "${INFO_TITLE}", category ${INFO_CATEGORY}.)`;

/** Sentences kept whatever the length: they change what a tuner does. */
const MUST_KEEP = /^(NOT USED|In the OEM update area|TunerPro recomputes)/;

export const xmlBytes = (s: string) => new TextEncoder().encode(xml(s)).length;

const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z#(])/);

/** Cuts text at a character until it fits (only for a single sentence longer than the field). */
function cutToFit(text: string, max: number): string {
  let cut = text;
  while (xmlBytes(cut) > max) cut = cut.slice(0, -1);
  return cut.trimEnd();
}

/**
 * Text that fits TunerPro's description field: the MUST_KEEP sentences, and
 * the other sentences in order up to the first one that does not fit, then
 * SHORTENED_NOTE.
 */
export function fitTunerPro(text: string, max = TUNERPRO_TEXT_MAX): string {
  if (xmlBytes(text) <= max) return text;
  const sentences = sentencesOf(text);
  const room = max - xmlBytes(SHORTENED_NOTE) - 1;
  let budget = room - sentences.filter(s => MUST_KEEP.test(s)).reduce((n, s) => n + xmlBytes(s) + 1, 0);
  let open = true;
  const out = sentences.filter(s => {
    if (MUST_KEEP.test(s)) return true;
    const n = xmlBytes(s) + 1;
    if (!open || n > budget) { open = false; return false; }
    budget -= n;
    return true;
  });
  return `${cutToFit(out.join(' '), room)} ${SHORTENED_NOTE}`;
}

/** Text in pieces that each fit TunerPro's description field, cut between sentences. */
export function splitTunerPro(text: string, max = TUNERPRO_TEXT_MAX): string[] {
  const pieces: string[] = [];
  let cur = '';
  for (const s of sentencesOf(text)) {
    const next = cur ? `${cur} ${s}` : s;
    if (xmlBytes(next) <= max) { cur = next; continue; }
    if (cur) pieces.push(cur);
    cur = s;
    while (xmlBytes(cur) > max) {
      const head = cutToFit(cur, max);
      pieces.push(head);
      cur = cur.slice(head.length).trimStart();
    }
  }
  if (cur) pieces.push(cur);
  return pieces;
}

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
    `${ind}<description>${xml(fitTunerPro(t.description))}</description>`,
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
      description: mapDescription(m, ctx).replace(` ${AXIS_NOTE}`, ''),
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
      `    <description>${xml(fitTunerPro(constantDescription(c, def, ctx)))}</description>`,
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
      `    <description>${xml(fitTunerPro(flagDescription(f)))}</description>`,
      `    <CATEGORYMEM index="0" category="${cat('Switches') + 1}" />`,
      `    <EMBEDDEDDATA mmedaddress="${hex4(ctx.fileOffset(parseInt(f.address, 16)))}" mmedelementsizebits="8" mmedmajorstridebits="0" mmedminorstridebits="0" />`,
      `    <mask>${xml(f.mask)}</mask>`,
      `  </XDFFLAG>`,
    ].join('\n'));
  }

  // checksums: TunerPro entries (header, XDF > Checksums) and INFO scalars that show each stored word
  const sums = romChecksums(def, data, ctx.analysis).filter(c =>
    [c.start, c.end, c.storedAt + 1].every(a => ctx.fileOffset(a) >= 0 && ctx.fileOffset(a) < data.length));
  const checksumXml = sums.map((c, i) => [
    `  <XDFCHECKSUM uniqueid="${hex4(0x0E00 + i)}"${c.endian === 'le' ? ' flags="0x1"' : ''}>`,
    `    <title>${xml(c.name)}</title>`,
    `    <REGION>`,
    `      <datastart>${hex4(ctx.fileOffset(c.start))}</datastart>`,
    `      <dataend>${hex4(ctx.fileOffset(c.end))}</dataend>`,
    `      <storeaddress>${hex4(ctx.fileOffset(c.storedAt))}</storeaddress>`,
    `      <calculationmethod>0x0</calculationmethod>`,
    `    </REGION>`,
    `  </XDFCHECKSUM>`,
  ].join('\n'));
  const checksumInfo = sums.map((c, i) => [
    `  <XDFCONSTANT uniqueid="${hex4(0x0E80 + i)}">`,
    `    <title>${xml(`${CHECKSUM_TITLE}: ${c.name} at ${hex4(c.storedAt)}`)}</title>`,
    `    <description>${xml(fitTunerPro([
      `${c.name}: 16-bit sum of the bytes ${hex4(c.start)} to ${hex4(c.end)} (file offsets ${hex4(ctx.fileOffset(c.start))} to ${hex4(ctx.fileOffset(c.end))}), stored ${c.endian === 'be' ? 'high' : 'low'} byte first at ${hex4(c.storedAt)}; rule ${c.proof}.`,
      stockNote(c),
      c.stored === c.computed
        ? 'The stored word equaled the sum of its range when the definition was generated.'
        : `When the definition was generated the stored word did not equal the sum of its range (${hex4(c.computed)}): the DME would refuse this ROM until the checksum is fixed.`,
      'View only: TunerPro writes this word when it saves the bin (XDF > View/Edit XDF Header Info > Checksums).',
    ].join(' ')))}</description>`,
    `    <CATEGORYMEM index="0" category="${cat(INFO_CATEGORY) + 1}" />`,
    `    <EMBEDDEDDATA mmedtypeflags="${c.endian === 'le' ? '0x02' : '0x00'}" mmedaddress="${hex4(ctx.fileOffset(c.storedAt))}" mmedelementsizebits="16" mmedmajorstridebits="0" mmedminorstridebits="0" />`,
    `    <outputtype>3</outputtype>`,
    `    <datatype>0</datatype>`,
    `    <unittype>0</unittype>`,
    `    <DALINK index="0" />`,
    math('x', '    '),
    `  </XDFCONSTANT>`,
  ].join('\n'));

  const v = def.version;
  const axisOnly = set.maps.filter(m => m.kind === 'axis_only').length;
  // most important first: the header holds the first piece, INFO entries the rest
  const fileText = [
    `Generated by BROtronic from the loaded ROM: Bosch ${v.bosch_hw} / software ${v.bosch_sw}${v.ident?.example ? ` (ident ${v.ident.example})` : ''}.`,
    sums.length
      ? `TunerPro recomputes the ${sums.length} checksums of this ROM when it saves the bin (XDF > View/Edit XDF Header Info > Checksums); the "${CHECKSUM_TITLE}" entries in category ${INFO_CATEGORY} show the stored words and the stock values.`
      : 'This definition has no checksum rule for this ROM: fix the checksums through BROtronic or a checksum tool before burning.',
    XDF_AXIS_NOTE,
    provenNote(def),
    PROOF_NOTE,
    'Addresses are file offsets.',
    `Maps from this file's table index at ${v.layout.table_index.address} (${set.maps.length} entries; ${axisOnly} axis-only entries have no data and are left out).`,
    v.description ? sentence(v.description) : '',
  ].filter(Boolean).join(' ');
  const [first, ...rest] = splitTunerPro(fileText, TUNERPRO_TEXT_MAX - xmlBytes(` ${INFO_POINTER}`));
  const headerDesc = rest.length ? `${first} ${INFO_POINTER}` : first;
  // like the INFO entries of the owner's master XDF: no address, the text is the content
  const info = rest.map((text, i) => [
    `  <XDFCONSTANT uniqueid="${hex4(0x0F00 + i)}">`,
    `    <title>${xml(`${INFO_TITLE} (${i + 2} of ${rest.length + 1})`)}</title>`,
    `    <description>${xml(text)}</description>`,
    `    <CATEGORYMEM index="0" category="${cat(INFO_CATEGORY) + 1}" />`,
    `    <EMBEDDEDDATA mmedelementsizebits="8" mmedmajorstridebits="0" mmedminorstridebits="0" />`,
    `    <outputtype>2</outputtype>`,
    `    <datatype>0</datatype>`,
    `    <unittype>0</unittype>`,
    `    <DALINK index="0" />`,
    math('x', '    '),
    `  </XDFCONSTANT>`,
  ].join('\n'));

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
    ...info,
    ...checksumInfo,
    ...checksumXml,
    ...body,
    `</XDFFORMAT>`,
    '',
  ].join('\n');
}
