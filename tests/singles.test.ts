import { describe, expect, it } from 'vitest';
import { analyseRom } from '../src/rom';
import { loadMaps } from '../src/maps';
import { generateDefinition } from '../src/defgen';
import { readCommittedRom } from './helpers/fixtures';

const STOCK_623 = 'b7ae88a5f388c076ac35a0f36fec5be4e1d27701';
const OEM_623 = '1fc4570fbb770068ab4abf27d0e5f4dcd2fbc7af';

function load(sha: string) {
  const rom = readCommittedRom(sha);
  const a = analyseRom(rom);
  const r = loadMaps(rom, a);
  if (!r.ok) throw new Error(r.reason);
  const g = generateDefinition(rom, a);
  if (!g.ok) throw new Error(g.reason);
  return { rom, set: r.set, def: g.definition };
}

describe('single values and switches', () => {
  it('decodes every constant and flag of the definition', () => {
    const { set, def } = load(STOCK_623);
    expect(set.constants.length).toBe((def.constants ?? []).length);
    expect(set.flags.length).toBe((def.flags ?? []).length);
    expect(set.constants.length).toBeGreaterThan(0);
    expect(set.flags.length).toBeGreaterThan(0);
  });

  it('reads the injector constant raw from the stock ROM', () => {
    const { set } = load(STOCK_623);
    const k = set.constants.find(c => c.id === 'injector_constant')!;
    expect(k.address).toBe(0xd030);
    expect(k.raw).toBe(43478);
    expect(k.scaling).not.toBeNull();
    expect(k.proof.meaning.level).toBeDefined();
  });

  it('shows an unproven scaling as unproven, not as a value', () => {
    const { set } = load(STOCK_623);
    for (const c of set.constants) {
      expect(c.scalingProven).toBe(!!c.scaling && c.scaling.proof.level !== 'unproven');
    }
  });

  it('reads the closed-loop switch with its mask from the stock ROM', () => {
    const { set } = load(STOCK_623);
    const f = set.flags.find(x => x.id === 'o2_closed_loop')!;
    expect(f.address).toBe(0xd00b);
    expect(f.mask).toBe(0x04);
    expect(f.byte).toBe(0x5f);
    expect(f.set).toBe(true);
    expect(f.stateMeaning).toBe(f.setMeans);
  });

  it('follows the moved base on the OEM-updated chip', () => {
    const { set } = load(OEM_623);
    const f = set.flags.find(x => x.id === 'o2_closed_loop')!;
    expect(f.address).toBe(0xe7bb);
    const k = set.constants.find(c => c.id === 'injector_constant')!;
    expect(k.address).toBe(0xe7e0);
    expect(k.raw).toBe(43478);
  });

  it('carries the notes of maps and arrays', () => {
    const { set, def } = load(STOCK_623);
    for (const m of set.maps) expect(m.notes).toBe(def.maps.find(x => x.index.number === m.no)!.notes ?? '');
    expect(set.maps.some(m => m.notes.length > 0)).toBe(true);
  });
});
