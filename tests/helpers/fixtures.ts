/**
 * Test fixtures exported by brotronic-general `tools/export_fixtures.py`.
 *
 * - tests/fixtures/expected/<sha1>.json: what the Python tools read from each
 *   catalogued stock ROM (layout, ident, VIN, descriptors, checksums).
 * - tests/fixtures/roms/<sha1>.bin: a small committed set of stock ROMs.
 * - The full catalogue lives in brotronic-general/roms; set BROTRONIC_GENERAL
 *   to that checkout (default ../Brotronic-General). Tests that need it skip
 *   when it is absent.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ExpectedDescriptor {
  addr: number;
  scalar: number;
  r6a: number;
  r6c: number;
  index: number;
  end: number;
  sum: number;
  stored: number;
  ok: boolean;
}

export interface ExpectedRom {
  sha1: string;
  catalogCopy: string;
  classification: string;
  calibrationGroup: string;
  size: number;
  layout: { name: string; cpuStart: number; calStart: number | null; vinAddr: number | null };
  ident: {
    offset: number;
    prefix: string;
    boschHw: string;
    boschSw: string;
    bmwHw: string;
    identX: string;
    dataVer: string;
  } | null;
  vin: { raw: string; decoded: string | null } | null;
  descriptors: ExpectedDescriptor[];
  active: number | null;
  oemUpdate: boolean;
  checksumsOk: boolean;
}

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FIXTURES = join(REPO, 'tests', 'fixtures');
export const EXPECTED_DIR = join(FIXTURES, 'expected');
export const ROMS_DIR = join(FIXTURES, 'roms');

export const GENERAL_ROOT = resolve(REPO, process.env.BROTRONIC_GENERAL ?? join('..', 'Brotronic-General'));
export const GENERAL_AVAILABLE = existsSync(join(GENERAL_ROOT, 'roms'));

export function sha1(data: Uint8Array): string {
  return createHash('sha1').update(data).digest('hex');
}

export function loadExpected(): ExpectedRom[] {
  return readdirSync(EXPECTED_DIR)
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => JSON.parse(readFileSync(join(EXPECTED_DIR, f), 'utf-8')) as ExpectedRom);
}

export function committedRomShas(): string[] {
  return readdirSync(ROMS_DIR)
    .filter(f => f.endsWith('.bin'))
    .map(f => f.slice(0, -4))
    .sort();
}

export function readCommittedRom(sha: string): Uint8Array {
  return new Uint8Array(readFileSync(join(ROMS_DIR, `${sha}.bin`)));
}

export function readCatalogueRom(exp: ExpectedRom): Uint8Array {
  return new Uint8Array(readFileSync(join(GENERAL_ROOT, ...exp.catalogCopy.split('/'))));
}
