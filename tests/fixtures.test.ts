import { describe, expect, it } from 'vitest';
import {
  GENERAL_AVAILABLE,
  committedRomShas,
  loadExpected,
  readCatalogueRom,
  readCommittedRom,
  sha1,
} from './helpers/fixtures';

const expected = loadExpected();

describe('fixtures', () => {
  it('has one expected-JSON per catalogued stock ROM', () => {
    expect(expected.length).toBeGreaterThan(100);
    for (const e of expected) expect(e.classification).toMatch(/^(stock|oem-updated stock)/);
  });

  it.each(committedRomShas())('committed ROM %s matches its SHA-1 and has expected values', sha => {
    expect(sha1(readCommittedRom(sha))).toBe(sha);
    expect(expected.some(e => e.sha1 === sha)).toBe(true);
  });
});

describe.skipIf(!GENERAL_AVAILABLE)('full catalogue (BROTRONIC_GENERAL)', () => {
  it.each(expected.map(e => [e.sha1.slice(0, 8), e] as const))('catalogue ROM %s matches its pinned SHA-1', (_, e) => {
    expect(sha1(readCatalogueRom(e))).toBe(e.sha1);
  });
});
