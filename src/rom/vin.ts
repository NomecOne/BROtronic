import { hex } from './bytes';

const VIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const VIN_LENGTH = 13;

export interface RomVin {
  /** The 13 record bytes as hex. */
  raw: string;
  /** Decoded VIN, or null when the record is blank (00 or FF: chip never programmed). */
  decoded: string | null;
}

/**
 * VIN record ("programming record"): 13 bytes, drop the first 2 bits, then
 * 17 x 6-bit values, 0-9 = digit, 10-35 = A-Z (catalog/STOCK_CATALOG.md,
 * brotronic-general tools/export_fixtures.decode_vin). Unproven by
 * disassembly; matches the VIN in the folder name on every file that has one.
 */
export function decodeVin(raw: Uint8Array): RomVin {
  const blank = raw.every(b => b === 0x00) || raw.every(b => b === 0xff);
  if (blank) return { raw: hex(raw), decoded: null };
  const bit = (i: number) => (raw[i >> 3] >> (7 - (i & 7))) & 1;
  let out = '';
  for (let k = 0; k < 17; k++) {
    let v = 0;
    for (let j = 0; j < 6; j++) v = (v << 1) | bit(2 + 6 * k + j);
    out += v < VIN_CHARS.length ? VIN_CHARS[v] : '?';
  }
  return { raw: hex(raw), decoded: out };
}
