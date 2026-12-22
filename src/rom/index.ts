/**
 * ROM backend: identifies a BMW Bosch Motronic M3.1/M3.3/M3.3.1 image the way
 * the DME reads it. Ported from brotronic-general tools/catalog_roms.py and
 * tools/export_fixtures.py; tests/rom.test.ts checks every result against the
 * fixtures those tools export.
 */
import { le16 } from './bytes';
import { checksum, Descriptor, oldDescriptor, walkDescriptors } from './descriptors';
import { decodeIdent, RomIdent } from './ident';
import { cpuImage, LayoutName, m331HeaderValid, M331_VIN_ADDR, OLD_VIN_ADDR } from './layout';
import { decodeVin, RomVin, VIN_LENGTH } from './vin';

export type { Descriptor } from './descriptors';
export type { RomIdent } from './ident';
export type { LayoutName } from './layout';
export type { RomVin } from './vin';
export { decodeIdent } from './ident';
export { decodeVin } from './vin';

export interface RomLayout {
  name: LayoutName;
  /** Lowest CPU address held by the file (0x8000 for 32K files). */
  cpuStart: number;
  /** Start of the checksummed calibration (null when unknown). */
  calStart: number | null;
  /** CPU address of the VIN record (null when unknown). */
  vinAddr: number | null;
}

export interface RomAnalysis {
  size: number;
  layout: RomLayout;
  ident: RomIdent | null;
  vin: RomVin | null;
  /** Highest first; index 0 is the original descriptor. */
  descriptors: Descriptor[];
  /** Index of the descriptor the DME uses (the lowest one), or null. */
  active: number | null;
  /** True when the chip carries an OEM update descriptor (more than one). */
  oemUpdate: boolean;
  /** True when there is at least one descriptor and every checksum matches. */
  checksumsOk: boolean;
}

export function analyseRom(data: Uint8Array): RomAnalysis {
  const ident = decodeIdent(data);
  const image = cpuImage(data);
  let name: LayoutName;
  let descriptors: Descriptor[];
  let calStart: number | null;
  let vinAddr: number | null;
  let cpuStart: number;
  if (m331HeaderValid(data)) {
    name = 'M331';
    descriptors = walkDescriptors(data);
    calStart = le16(data, 0x40ac);
    vinAddr = M331_VIN_ADDR;
    cpuStart = 0;
  } else {
    const d = oldDescriptor(image.cpu);
    descriptors = d ? [d] : [];
    cpuStart = image.cpuStart;
    if (d) {
      name = d.scalar >= 0xe000 ? 'OLD32' : 'OLD64';
      calStart = d.scalar;
      vinAddr = OLD_VIN_ADDR;
    } else {
      name = data.length === 32768 ? 'M331-upper32K' : 'unknown';
      calStart = null;
      vinAddr = null;
    }
  }
  return {
    size: data.length,
    layout: { name, cpuStart, calStart, vinAddr },
    ident,
    vin: vinAddr === null ? null : decodeVin(image.cpu.subarray(vinAddr, vinAddr + VIN_LENGTH)),
    descriptors,
    active: descriptors.length ? descriptors.length - 1 : null,
    oemUpdate: descriptors.length > 1,
    checksumsOk: descriptors.length > 0 && descriptors.every(d => d.ok),
  };
}

/** The descriptor the DME uses, or null. */
export function activeDescriptor(a: RomAnalysis): Descriptor | null {
  return a.active === null ? null : a.descriptors[a.active];
}

/**
 * Returns a copy of the file with every descriptor's checksum rewritten.
 * Fixes the original descriptor first: an OEM update's range covers the
 * original checksum word, so the order matters.
 */
export function fixChecksums(data: Uint8Array): Uint8Array {
  const a = analyseRom(data);
  const out = data.slice();
  if (a.layout.calStart === null) return out;
  const image = cpuImage(out);
  const cpu = image.cpu;
  for (const d of a.descriptors) {
    const s = checksum(cpu, a.layout.calStart, d.end);
    const bytes = [(s >> 8) & 0xff, s & 0xff];
    for (let i = 0; i < 2; i++) {
      cpu[d.end - 2 + i] = bytes[i];
      for (const f of image.fileOffsets(d.end - 2 + i)) out[f] = bytes[i];
    }
  }
  return out;
}
