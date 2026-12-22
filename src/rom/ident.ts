import { latin1 } from './bytes';

/**
 * Bosch ident string, e.g. "011/163 0701" + reversed digit fields + data version "466.29".
 * Port of catalog_roms.IDENT / decode_ident: the first match anywhere in the file.
 * Sits at about CPU 0xFE39 (0xFE29 on 413/715, 0xFE45 on 412/075).
 */
const IDENT = /([0-9]{3}\/[0-9]{3}) ?([0-9]{4})([0-9]{10})([0-9]{10})([0-9]{7})([0-9]{3})([0-9]{3}\.[0-9]{2})?/;

export interface RomIdent {
  /** File offset of the ident string. */
  offset: number;
  /** "011/163 0701": the last 4 digits look like the data-set revision (unproven). */
  prefix: string;
  /** Bosch hardware number, e.g. 0261200413. */
  boschHw: string;
  /** Bosch software number, e.g. 1267357623. */
  boschSw: string;
  /** BMW part number, e.g. 1703563. */
  bmwHw: string;
  identX: string;
  /** Per-chip stamp ("nodata" when absent); not a calibration version. */
  dataVer: string;
  /** File offsets of each field (for the hex view). */
  fields: { boschHw: number; boschSw: number; bmwHw: number; dataVer: number | null };
}

const rev = (s: string) => s.split('').reverse().join('');

export function decodeIdent(data: Uint8Array): RomIdent | null {
  const m = IDENT.exec(latin1(data));
  if (!m) return null;
  const start = m.index;
  const g2 = start + m[0].indexOf(m[2], m[1].length);
  const hw = g2 + 4;
  const sw = hw + 10;
  const bmw = sw + 10;
  const x = bmw + 7;
  return {
    offset: start,
    prefix: `${m[1]} ${m[2]}`,
    boschHw: rev(m[3]),
    boschSw: rev(m[4]),
    bmwHw: rev(m[5]),
    identX: rev(m[6]),
    dataVer: m[7] ?? 'nodata',
    fields: { boschHw: hw, boschSw: sw, bmwHw: bmw, dataVer: m[7] ? x + 3 : null },
  };
}
