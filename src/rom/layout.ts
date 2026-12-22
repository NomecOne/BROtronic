import { le16 } from './bytes';

/**
 * Chip layouts (brotronic-general catalog/STOCK_CATALOG.md, "Layouts per hardware"):
 * - M331: 64K file = CPU 0x0000-0xFFFF, header at 0x40AC/0x40B4, descriptor walk
 *   (404, 413, 506). Calibration base 0xD002 on 623/715/506, 0xE002 on 609/177,
 *   0xB800/0xC000 on 404.
 * - OLD32: 32K image at CPU 0x8000-0xFFFF, single descriptor at 0xFE20, calibration
 *   from 0xE000 up (412/122, 075/081, 075/934). 64K files hold it in the upper half
 *   (often twice).
 * - OLD64: 64K image (128K files: upper 64K blank), code from 0x2000, single
 *   descriptor at 0xFE20 (412/584, 075/585).
 * - M331-upper32K: upper half of a 64K M331 chip (incomplete dump, no header).
 */
export type LayoutName = 'M331' | 'OLD32' | 'OLD64' | 'M331-upper32K' | 'unknown';

export const M331_VIN_ADDR = 0xfebe;
export const OLD_VIN_ADDR = 0xfeca;
export const OLD_DESCRIPTOR_ADDR = 0xfe20;

/** Header checks catalog_roms.walk_descriptors makes before it walks. */
export function m331HeaderValid(data: Uint8Array): boolean {
  if (data.length !== 65536) return false;
  const start = le16(data, 0x40b4) - 0x0f;
  const steps = le16(data, 0x40b6);
  const sumStart = le16(data, 0x40ac);
  return start >= 0xf000 && start <= 0xfff0 && steps >= 1 && steps <= 32 && sumStart >= 0x8000 && sumStart < 0xfff0;
}

/**
 * The file seen from the CPU: a 64K image indexed by CPU address, plus the
 * file offsets that back each CPU address (two when a 64K file holds the same
 * 32K image twice, so a fix keeps both halves equal).
 */
export interface CpuImage {
  cpu: Uint8Array;
  /** Lowest CPU address present in the file (0x8000 for 32K files). */
  cpuStart: number;
  fileOffsets(cpuAddr: number): number[];
}

export function cpuImage(data: Uint8Array): CpuImage {
  if (data.length === 32768) {
    const cpu = new Uint8Array(65536).fill(0xff);
    cpu.set(data, 0x8000);
    return { cpu, cpuStart: 0x8000, fileOffsets: a => (a >= 0x8000 ? [a - 0x8000] : []) };
  }
  const cpu = data.slice(0, 65536);
  const mirrored = data.length === 65536 && data.subarray(0, 0x8000).every((b, i) => b === data[0x8000 + i]);
  return {
    cpu,
    cpuStart: 0,
    fileOffsets: a => (mirrored ? [a & 0x7fff, a | 0x8000] : [a]),
  };
}
