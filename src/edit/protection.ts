import { le16 } from '../rom/bytes';
import { analyseRom, RomAnalysis } from '../rom';
import { cpuImage } from '../rom/layout';

/** Why a byte may not be written by hand. */
export type ProtectedArea = 'descriptors' | 'ident' | 'checksum';

export interface ProtectedRange {
  /** CPU addresses, end exclusive. */
  start: number;
  end: number;
  area: ProtectedArea;
  /** Plain-language reason shown to the user. */
  reason: string;
}

/** The ident block: old-layout descriptor (0xFE20), Bosch ident string, VIN record (0xFEBE / 0xFECA). */
export const IDENT_AREA_START = 0xfe20;
export const IDENT_AREA_END = 0xff00;

/** Ranges of the 64K CPU image that hand edits must not touch. */
export function protectedRanges(a: RomAnalysis, data: Uint8Array): ProtectedRange[] {
  const out: ProtectedRange[] = [];
  if (a.layout.name === 'M331') {
    // walk_descriptors: from [0x40B4]-0x0F down over [0x40B6] blocks of 16 bytes
    const start = le16(data, 0x40b4) - 0x0f;
    const steps = le16(data, 0x40b6);
    out.push({
      start: start - steps * 16,
      end: start,
      area: 'descriptors',
      reason: 'map pointer blocks: the DME finds the maps through them, one wrong byte moves every map',
    });
    out.push({ start: 0x40ac, end: 0x40ae, area: 'descriptors', reason: 'start of the checksummed area' });
    out.push({ start: 0x40b4, end: 0x40b8, area: 'descriptors', reason: 'location and number of the map pointer blocks' });
  }
  let identStart = IDENT_AREA_START;
  let identEnd = IDENT_AREA_END;
  // a.ident.offset is a file offset; the ident block is read at its CPU address
  const identCpu = a.ident ? cpuAddressesOf(data, a.ident.offset)[0] : undefined;
  if (identCpu !== undefined) {
    identStart = Math.min(identStart, identCpu);
    identEnd = Math.max(identEnd, identCpu + 66);
  }
  out.push({ start: identStart, end: identEnd, area: 'ident', reason: 'part number, version and VIN block: the DME and the tester read it to identify the chip' });
  for (const d of a.descriptors) {
    out.push({ start: d.end - 2, end: d.end, area: 'checksum', reason: 'stored checksum: the save function writes it for you' });
  }
  return out;
}

/** CPU addresses a file offset backs (two for a 32K image stored twice in a 64K file, none beyond 64K). */
export function cpuAddressesOf(data: Uint8Array, offset: number): number[] {
  if (offset < 0 || offset >= data.length) return [];
  if (data.length === 32768) return [offset + 0x8000];
  if (offset >= 65536) return [];
  const mirrored = cpuImage(data).fileOffsets(0x8000).length === 2;
  return [mirrored ? offset | 0x8000 : offset];
}

export interface WriteRefusal {
  area: ProtectedArea | 'range';
  reason: string;
}

/** null when the byte may be written, otherwise why not. */
export function checkWrite(data: Uint8Array, offset: number, analysis: RomAnalysis = analyseRom(data)): WriteRefusal | null {
  if (!Number.isInteger(offset) || offset < 0 || offset >= data.length) {
    return { area: 'range', reason: 'address is outside the file' };
  }
  const ranges = protectedRanges(analysis, data);
  for (const cpu of cpuAddressesOf(data, offset)) {
    const hit = ranges.find(r => cpu >= r.start && cpu < r.end);
    if (hit) return { area: hit.area, reason: hit.reason };
  }
  return null;
}
