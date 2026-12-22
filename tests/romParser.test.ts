import { describe, expect, it } from 'vitest';
import { ROMParser } from '../services/romParser';
import { readCommittedRom } from './helpers/fixtures';

const buf = (d: Uint8Array) => d.slice().buffer as ArrayBuffer;

describe('ROMParser uses src/rom', () => {
  it('identifies a stock 623 and validates its checksum', async () => {
    const rom = await ROMParser.parse(buf(readCommittedRom('b7ae88a5f388c076ac35a0f36fec5be4e1d27701')), '623.bin');
    expect(rom.version?.hw).toBe('0261200413');
    expect(rom.version?.sw).toBe('1267357623');
    expect(rom.checksumValid).toBe(true);
    expect(rom.analysis.layout.name).toBe('M331');
    expect(rom.diagnostics.some(d => d.id === 'checksum_fe14' && d.offset === 0xe7b0)).toBe(true);
  });

  it('shows file offsets for a 32K chip at CPU 0x8000', async () => {
    const rom = await ROMParser.parse(buf(readCommittedRom('a1332dfc570746a6db31d0a010d8aa5b6677b082')), '122.bin');
    expect(rom.version?.sw).toBe('1267357122');
    expect(rom.diagnostics.find(d => d.id === 'descriptor_fe20')?.offset).toBe(0x7e20);
  });

  it('flags and fixes a broken checksum', async () => {
    const data = readCommittedRom('1fc4570fbb770068ab4abf27d0e5f4dcd2fbc7af');
    data[0xd100] ^= 0x01;
    const broken = await ROMParser.parse(buf(data), 'edited.bin');
    expect(broken.checksumValid).toBe(false);
    expect(broken.analysis.oemUpdate).toBe(true);
    const fixed = await ROMParser.parse(buf(ROMParser.fixChecksums(data)), 'fixed.bin');
    expect(fixed.checksumValid).toBe(true);
  });
});
