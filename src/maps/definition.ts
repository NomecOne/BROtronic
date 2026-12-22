/**
 * Types for the brotronic-general definition files (format 0.1 / 0.2,
 * brotronic-general docs/definition-schema.md). Only the fields the map
 * engine reads are typed; the files carry more.
 */

export type ProofLevel = 'unproven' | 'disasm-confirmed' | 'sim-confirmed' | 'car-confirmed';

export const PROOF_LEVELS: readonly ProofLevel[] = ['unproven', 'disasm-confirmed', 'sim-confirmed', 'car-confirmed'];

export interface Evidence {
  /** Key of the definition's `sources` object. */
  source: string;
  ref?: string;
  note?: string;
}

export interface Proof {
  level: ProofLevel;
  evidence?: Evidence[];
  conflicts?: string[];
}

export type ElementType = 'u8' | 's8' | 'u16le' | 's16le' | 'u16be' | 's16be';

export interface DefScaling {
  equation: string;
  inverse?: string;
  units?: string;
  decimals?: number;
  description?: string;
  alt_views?: { equation: string; units?: string; note?: string; proof?: Proof }[];
  proof: Proof;
}

export interface DefAxisInput {
  ram: string;
  name: string;
  description?: string;
  scaling: string;
  proof: Proof;
}

export interface DefHeaderAxis {
  source: 'header';
  descriptor_address: string;
  input: string;
  count: number;
  breakpoints_address: string;
  encoding: 'm3_delta';
  stock_raw?: string;
  stock_values?: number[];
}

export interface DefReusedAxis {
  source: 'reuse_previous';
  /** Index number of the map whose position the code computed just before. */
  from_map: number;
  /** 0.2: index number of the axis-only map giving the second dimension (columns). */
  second_map?: number;
  interpolated?: boolean;
  dimensions: 1 | 2;
  evidence_site?: string;
}

export type DefMapKind = '2d' | '3d' | 'data_only' | 'axis_only';

export interface DefMap {
  id: string;
  name: string;
  description?: string;
  category?: string;
  system?: string;
  kind: DefMapKind;
  index: { number: number; entry_address: string; offset: string };
  pointer: string;
  header_address?: string;
  axes: (DefHeaderAxis | DefReusedAxis)[];
  data?: { address: string; element: ElementType; rows: number; cols: number; size_bytes: number; order?: string; stock_raw?: string };
  scaling?: string;
  lookup?: { routines: string[]; code_sites: string[] };
  community_ids?: string[];
  proof: { structure: Proof; meaning: Proof };
  notes?: string;
  /** 0.2: false = in the calibration layout but not read by this program (default true). */
  used?: boolean;
  /** 0.2: why the item is believed unused (required when used is false). */
  unused_evidence?: Proof;
}

export interface DefArrayInput {
  source: 'ram' | 'adc' | 'loop' | 'code';
  ram?: string;
  adc_channel?: number;
  resolution_bits?: number;
  transform?: string;
  interpolated?: boolean;
  name?: string;
  note?: string;
}

export interface DefArray {
  id: string;
  name: string;
  description?: string;
  category?: string;
  system?: string;
  address: string;
  base_relative?: { register: string; displacement: string };
  element: ElementType;
  rows: number;
  cols: number;
  size_bytes: number;
  order?: string;
  index_inputs?: DefArrayInput[];
  scaling?: string;
  stock_raw?: string;
  code_refs?: string[];
  community_ids?: string[];
  notes?: string;
  proof: { structure: Proof; meaning: Proof };
  used?: boolean;
  unused_evidence?: Proof;
}

export interface Definition {
  format: 'brotronic-definition';
  format_version: string;
  generated_by?: string;
  version: {
    id: string;
    family: string;
    bosch_hw: string;
    bosch_sw: string;
    bmw_hw?: string;
    description?: string;
    layout: {
      calibration_start: string;
      calibration_end_exclusive: string;
      table_index: { address: string; entry_count: number; self_pointer: boolean; proof: Proof };
    };
  };
  sources: Record<string, string>;
  scalings: Record<string, DefScaling>;
  axis_inputs: Record<string, DefAxisInput>;
  maps: DefMap[];
  arrays?: DefArray[];
}

/** "0xD74A" -> 0xD74A */
export const addr = (s: string): number => parseInt(s, 16);
