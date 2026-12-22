import { describe, expect, it } from 'vitest';
import { activeDescriptor, analyseRom, fixChecksums, RomAnalysis } from '../src/rom';
import {
  ExpectedRom,
  GENERAL_AVAILABLE,
  committedRomShas,
  loadExpected,
  readCatalogueRom,
  readCommittedRom,
} from './helpers/fixtures';

const expected = new Map(loadExpected().map(e => [e.sha1, e]));

/** The analysis in the exporter's JSON shape. */
function asFixture(a: RomAnalysis) {
  return {
    size: a.size,
    layout: a.layout,
    ident: a.ident && {
      offset: a.ident.offset,
      prefix: a.ident.prefix,
      boschHw: a.ident.boschHw,
      boschSw: a.ident.boschSw,
      bmwHw: a.ident.bmwHw,
      identX: a.ident.identX,
      dataVer: a.ident.dataVer,
    },
    vin: a.vin,
    descriptors: a.descriptors,
    active: a.active,
    oemUpdate: a.oemUpdate,
    checksumsOk: a.checksumsOk,
  };
}

function expectedPart(e: ExpectedRom) {
  const { sha1: _s, catalogCopy: _c, classification: _k, calibrationGroup: _g, ...rest } = e;
  return rest;
}

describe('ROM backend matches the Python tools (committed ROMs)', () => {
  it.each(committedRomShas())('%s', sha => {
    const e = expected.get(sha)!;
    expect(asFixture(analyseRom(readCommittedRom(sha)))).toEqual(expectedPart(e));
  });

  it('covers every layout and an OEM-updated chip', () => {
    const shas = committedRomShas();
    const names = new Set(shas.map(s => expected.get(s)!.layout.name));
    expect([...names].sort()).toEqual(['M331', 'OLD32', 'OLD64']);
    expect(shas.some(s => expected.get(s)!.oemUpdate)).toBe(true);
  });
});

describe.skipIf(!GENERAL_AVAILABLE)('ROM backend matches the Python tools (full stock catalogue)', () => {
  it.each([...expected.values()].map(e => [e.sha1.slice(0, 8), e] as const))('%s', (_, e) => {
    expect(asFixture(analyseRom(readCatalogueRom(e)))).toEqual(expectedPart(e));
  });
});

describe('active descriptor', () => {
  it('is the update descriptor on an OEM-updated 623', () => {
    const a = analyseRom(readCommittedRom('1fc4570fbb770068ab4abf27d0e5f4dcd2fbc7af'));
    expect(a.oemUpdate).toBe(true);
    expect(activeDescriptor(a)?.addr).toBe(0xfdf4);
    expect(activeDescriptor(a)?.index).toBe(0xe96a);
  });

  it('is the 0xFE14 descriptor on a plain 623', () => {
    const a = analyseRom(readCommittedRom('b7ae88a5f388c076ac35a0f36fec5be4e1d27701'));
    expect(a.oemUpdate).toBe(false);
    expect(activeDescriptor(a)?.addr).toBe(0xfe14);
    expect(activeDescriptor(a)?.index).toBe(0xe67e);
  });
});

describe('checksum fix', () => {
  it.each(committedRomShas())('round-trips on %s', sha => {
    const rom = readCommittedRom(sha);
    // A stock ROM is left byte-identical.
    expect(fixChecksums(rom)).toEqual(rom);

    // Change one calibration byte: checksum breaks, the fix repairs it.
    const a = analyseRom(rom);
    const edited = rom.slice();
    const cpuAddr = a.layout.calStart! + 0x10;
    const fileAddr = rom.length === 32768 ? cpuAddr - 0x8000 : cpuAddr;
    edited[fileAddr] ^= 0x01;
    if (rom.length === 65536 && a.layout.name === 'OLD32') edited[fileAddr & 0x7fff] = edited[fileAddr];
    expect(analyseRom(edited).checksumsOk).toBe(false);

    const fixed = fixChecksums(edited);
    const after = analyseRom(fixed);
    expect(after.checksumsOk).toBe(true);
    expect(after.descriptors.map(d => d.addr)).toEqual(a.descriptors.map(d => d.addr));
    // Only the edited byte and checksum words differ from the original.
    const diffs = [...fixed.keys()].filter(i => fixed[i] !== rom[i]);
    expect(diffs).toContain(fileAddr);
    expect(diffs.length).toBeLessThanOrEqual(1 + 2 * a.descriptors.length * 2);
  });

  it('keeps both halves equal on a 64K file holding the 32K image twice', () => {
    const rom = readCommittedRom('e2bb2c08f2193a75f6dee27b0fdd3a78757ebc54');
    const edited = rom.slice();
    edited[0xeaf0] ^= 0xff;
    edited[0x6af0] ^= 0xff;
    const fixed = fixChecksums(edited);
    expect(fixed.subarray(0, 0x8000)).toEqual(fixed.subarray(0x8000));
    expect(analyseRom(fixed).checksumsOk).toBe(true);
  });
});
