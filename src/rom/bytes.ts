/** Big-endian 16-bit word (catalog_roms.be16). */
export function be16(b: Uint8Array, a: number): number {
  return ((b[a] << 8) | b[a + 1]) & 0xffff;
}

/** Little-endian 16-bit word (catalog_roms.le16). */
export function le16(b: Uint8Array, a: number): number {
  return (b[a] | (b[a + 1] << 8)) & 0xffff;
}

/** Byte-per-character string, so regex indices equal byte offsets. */
export function latin1(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x2000) {
    s += String.fromCharCode(...b.subarray(i, i + 0x2000));
  }
  return s;
}

export function hex(b: Uint8Array): string {
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}
