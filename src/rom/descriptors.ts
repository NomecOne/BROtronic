import { be16, le16 } from './bytes';
import { OLD_DESCRIPTOR_ADDR } from './layout';

/**
 * One 16-byte descriptor record: five big-endian words.
 * On M331 (disasm-confirmed, routine 0x2EDB): scalar base (R68), R6A, R6C,
 * table index (R6E, the active map table), END of the checksummed calibration.
 * On OLD32/OLD64 word 0 is the calibration start (unproven by disassembly).
 */
export interface Descriptor {
  /** CPU address of the record. */
  addr: number;
  scalar: number;
  r6a: number;
  r6c: number;
  index: number;
  end: number;
  /** Checksum computed over sumStart..end-3. */
  sum: number;
  /** Checksum stored big-endian at end-2. */
  stored: number;
  ok: boolean;
}

/** 16-bit byte sum over cpu[sumStart, end-2), as catalog_roms: sum(data[sum_start:end - 2]) & 0xFFFF. */
export function checksum(cpu: Uint8Array, sumStart: number, end: number): number {
  let s = 0;
  for (let a = sumStart; a < end - 2; a++) s = (s + cpu[a]) & 0xffff;
  return s;
}

function record(cpu: Uint8Array, a: number, sumStart: number): Descriptor | null {
  const w = [0, 1, 2, 3, 4].map(i => be16(cpu, a + i * 2));
  if (!w.every(x => x >= sumStart && x <= 0xffff) || w[4] <= w[0]) return null;
  const end = w[4];
  const sum = checksum(cpu, sumStart, end);
  const stored = be16(cpu, end - 2);
  return { addr: a, scalar: w[0], r6a: w[1], r6c: w[2], index: w[3], end, sum, stored, ok: sum === stored };
}

/**
 * Port of catalog_roms.walk_descriptors for a 64K M331 image whose header
 * passed m331HeaderValid. Walks down from [0x40B4]-0x0F in 16-byte steps
 * ([0x40B6] at most) to the first all-FF block, keeping only blocks that look
 * like descriptors. Returned highest first: index 0 is the original
 * descriptor, the last one is active (closest to the FF block).
 */
export function walkDescriptors(data: Uint8Array): Descriptor[] {
  const start = le16(data, 0x40b4) - 0x0f;
  const steps = le16(data, 0x40b6);
  const sumStart = le16(data, 0x40ac);
  const out: Descriptor[] = [];
  let a = start;
  for (let i = 0; i < steps; i++) {
    a -= 0x10;
    if (data.subarray(a, a + 16).every(b => b === 0xff)) break;
    const d = record(data, a, sumStart);
    if (d) out.push(d);
  }
  return out;
}

/** Single descriptor at CPU 0xFE20 (OLD32/OLD64); word 0 is the checksum start. */
export function oldDescriptor(cpu: Uint8Array): Descriptor | null {
  const sumStart = be16(cpu, OLD_DESCRIPTOR_ADDR);
  if (sumStart < 0x8000 || sumStart >= 0xfff0) return null;
  return record(cpu, OLD_DESCRIPTOR_ADDR, sumStart);
}
