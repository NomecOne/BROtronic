/**
 * The checksums of the loaded ROM for the definition exporters, with the
 * values the stock images of the same software store.
 *
 * Rules (disassembly of 623, definitions/623.json "checksums"; 16-bit byte sums,
 * ranges inclusive):
 * - calibration: calibration start .. END-3 of each descriptor, stored high
 *   byte first at END-2 (every layout; one per descriptor, the original first);
 * - program_low (mask-ROM image): 0x2080 .. 0x3FFF, stored low byte first at 0xFFFA;
 * - program: 0x4000 .. calibration start - 1, stored low byte first at 0xFFFC.
 * The two program sums come from the definition (generate.ts adds them on M3.3.1
 * images, from the knowledge file or when the stored word matches the rule).
 *
 * Stock values: definitions/stock_checksums.json, written by
 * tools/export_stock_checksums.py in brotronic-general from every stock image
 * of its catalogue (it refuses to write when a rule fails on one of them).
 */
import stockFile from '../../../definitions/stock_checksums.json';
import type { Definition } from '../../maps/definition';
import type { RomAnalysis } from '../../rom';
import { hex4 } from './common';

export interface StockWord {
  id: string;
  stored_at: string;
  endian: 'be' | 'le';
  range: string[];
  descriptor?: string;
  values: Record<string, number>;
  matching: number;
  images: number;
}

interface StockVersion {
  bosch_hw: string;
  bosch_sw: string;
  layout: string;
  images: number;
  words: StockWord[];
}

const STOCK = (stockFile as { versions: StockVersion[] }).versions;

export interface RomChecksum {
  id: 'calibration' | 'program_low' | 'program';
  name: string;
  /** CPU addresses, inclusive. */
  start: number;
  end: number;
  storedAt: number;
  endian: 'be' | 'le';
  /** Word in the loaded file, and the sum of its range now. */
  stored: number;
  computed: number;
  proof: string;
  descriptor?: number;
  stock: { version: StockVersion; word: StockWord | undefined } | null;
}

const sum16 = (cpu: Uint8Array, start: number, end: number) => {
  let s = 0;
  for (let a = start; a <= end; a++) s = (s + cpu[a]) & 0xffff;
  return s;
};

/** CPU image of the file (the same rule as src/rom: a 32K file sits at 0x8000). */
function cpuOf(data: Uint8Array, cpuStart: number): Uint8Array {
  const cpu = new Uint8Array(65536).fill(0xff);
  cpu.set(data.subarray(0, 65536 - cpuStart), cpuStart);
  return cpu;
}

export function romChecksums(def: Definition, data: Uint8Array, analysis: RomAnalysis): RomChecksum[] {
  const calStart = analysis.layout.calStart;
  if (calStart === null) return [];
  const cpu = cpuOf(data, analysis.layout.cpuStart);
  const version = STOCK.find(v => v.bosch_hw === def.version.bosch_hw && v.bosch_sw === def.version.bosch_sw) ?? null;
  const stockFor = (storedAt: number) => (version ? { version, word: version.words.find(w => w.stored_at === hex4(storedAt)) } : null);
  const rules = new Map((def.version.checksums ?? []).map(c => [c.id, c] as const));
  const calProof = rules.get('calibration')?.proof.level ?? 'unproven';
  const out: RomChecksum[] = analysis.descriptors.map(d => ({
    id: 'calibration' as const,
    name: analysis.descriptors.length > 1 ? `Calibration checksum, descriptor ${hex4(d.addr)}` : 'Calibration checksum',
    start: calStart,
    end: d.end - 3,
    storedAt: d.end - 2,
    endian: 'be' as const,
    stored: d.stored,
    computed: d.sum,
    proof: calProof,
    descriptor: d.addr,
    stock: stockFor(d.end - 2),
  }));
  for (const id of ['program_low', 'program'] as const) {
    const c = rules.get(id);
    if (!c?.range.end || !/^0x[0-9A-F]+$/i.test(c.stored_at)) continue;
    const [start, end, at] = [c.range.start, c.range.end, c.stored_at].map(s => parseInt(s, 16));
    out.push({
      id,
      name: c.name,
      start,
      end,
      storedAt: at,
      endian: c.stored_endian,
      stored: c.stored_endian === 'le' ? cpu[at] | (cpu[at + 1] << 8) : (cpu[at] << 8) | cpu[at + 1],
      computed: sum16(cpu, start, end),
      proof: c.proof.level,
      stock: stockFor(at),
    });
  }
  return out;
}

/** "0xC82C (34 of 34 stock images)" lists, most common first. */
function valueList(w: StockWord): string {
  return Object.entries(w.values).map(([v, n]) => `${v} (${n})`).join(', ');
}

/**
 * Parameter comment sentences on the stock value: what the stock images of this
 * software store, and whether this file's word is one of them.
 */
export function stockNote(c: RomChecksum): string {
  const sw = `software ${c.stock?.version.bosch_sw ?? ''}`.trim();
  if (!c.stock) return 'No stock image of this software is in the BROtronic catalogue, so no stock value can be given.';
  const { version, word } = c.stock;
  if (!word) return `The ${version.images} stock images of ${sw} in the BROtronic catalogue have no word at ${hex4(c.storedAt)}, so no stock value can be given.`;
  const values = Object.keys(word.values);
  const mine = hex4(c.stored);
  const known = values.includes(mine);
  const head = values.length === 1
    ? `Stock value for Bosch ${version.bosch_hw} / ${sw}: ${values[0]} (all ${word.images} stock images in the BROtronic catalogue).`
    : `Stock values for Bosch ${version.bosch_hw} / ${sw}: ${values.length} different ones in ${word.images} stock images in the BROtronic catalogue, because the calibration also holds data of the car it came from: ${valueList(word)} (value, number of images).`;
  const file = known
    ? `This file stored ${mine} when the definition was generated: a stock value.`
    : values.length === 1
      ? `This file stored ${mine} when the definition was generated: not the stock value, so this area was changed.`
      : `This file stored ${mine} when the definition was generated: none of the stock values, so this calibration was changed or is a stock read the catalogue does not have.`;
  return `${head} ${file}`;
}
