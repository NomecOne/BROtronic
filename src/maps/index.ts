/**
 * Map engine entry point. The definition of each ROM is generated live from
 * that file by src/defgen (table index, headers, descriptors), with names
 * and scalings joined from the knowledge base in definitions/<sw>.json.
 */
import type { RomAnalysis } from '../rom';
import type { Definition } from './definition';
import { generateDefinition } from '../defgen/generate';
import { KNOWLEDGE, knowledgeFor } from '../defgen/knowledge';
import { decodeMaps, MapSet } from './engine';

export * from './definition';
export * from './engine';
export * from './edit';
export * from './proven';
export * from './sensorTable';
export { compileEquation, invertScaling } from './scaling';

/** Knowledge files the app ships, one per program. */
export const DEFINITIONS: readonly Definition[] = KNOWLEDGE;

/** The knowledge file for a ROM (matched on Bosch hardware and software number), or null. */
export function definitionFor(analysis: RomAnalysis): Definition | null {
  return knowledgeFor(analysis);
}

export type EngineResult =
  | { ok: true; set: MapSet }
  | { ok: false; reason: string };

/** Decodes the maps of a ROM from its generated definition, or says why it cannot. */
export function loadMaps(data: Uint8Array, analysis: RomAnalysis): EngineResult {
  const gen = generateDefinition(data, analysis);
  if (!gen.ok) return { ok: false, reason: gen.reason };
  const set = decodeMaps(data, analysis, gen.definition);
  if (!set) return { ok: false, reason: 'No valid map pointer block found in this file, so the maps cannot be located.' };
  return { ok: true, set };
}
