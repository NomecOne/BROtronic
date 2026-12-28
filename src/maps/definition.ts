/**
 * Types for the brotronic-general definition files (format 0.1 to 0.4,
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

/** 0.3: raw values (both ends inclusive) at which an equation is proven better than as a whole. */
export interface DefProvenRange {
  from: number;
  to: number;
  /** Key of axis_inputs: holds only for axes and items of this input. Absent = every value of the scaling. */
  input?: string;
  proof: Proof;
  note?: string;
}

export interface DefScaling {
  equation: string;
  inverse?: string;
  units?: string;
  decimals?: number;
  description?: string;
  alt_views?: { equation: string; units?: string; note?: string; proof?: Proof }[];
  proof: Proof;
  /** 0.3: outside these ranges `proof` applies. */
  proven_ranges?: DefProvenRange[];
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
  /** 0.4: sensor of the data values (not of an axis), see DefConstant.input. */
  input?: string;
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
  /** 0.4: sensor of the values, see DefConstant.input. */
  input?: string;
  stock_raw?: string;
  code_refs?: string[];
  community_ids?: string[];
  notes?: string;
  proof: { structure: Proof; meaning: Proof };
  used?: boolean;
  unused_evidence?: Proof;
}

export interface DefConstant {
  id: string;
  name: string;
  description?: string;
  category?: string;
  system?: string;
  address: string;
  element: ElementType;
  base_relative?: { register: string; displacement: string };
  scaling: string;
  /** 0.4: key of axis_inputs: the sensor cell the program compares this value with, adds it to or writes it into. */
  input?: string;
  stock_raw?: string;
  stock_value?: number;
  code_refs?: string[];
  community_ids?: string[];
  used?: boolean;
  unused_evidence?: Proof;
  proof: { structure: Proof; meaning: Proof };
  notes?: string;
}

export interface DefFlag {
  id: string;
  name: string;
  description?: string;
  kind: string;
  address: string;
  mask: string;
  port?: string;
  set_means?: string;
  clear_means?: string;
  stock_raw?: string;
  code_refs?: string[];
  community_ids?: string[];
  proof: { structure: Proof; meaning: Proof };
}

export type ProtectionRule = 'never_edit' | 'patch_only' | 'recompute' | 'append_only' | 'keep_blank' | 'structure';

export interface DefProtectedArea {
  id: string;
  name: string;
  /** end inclusive */
  range: { start: string; end: string };
  rule: ProtectionRule;
  reason: string;
  proof?: Proof;
}

export interface DefChecksum {
  id: string;
  name: string;
  algorithm: 'byte_sum_16';
  range: { start: string; start_pointer?: string; end?: string; end_rule: string };
  per_descriptor?: boolean;
  stored_at: string;
  stored_endian: 'be' | 'le';
  stock_value?: string;
  checked_by?: string;
  proof: Proof;
}

export interface Definition {
  $schema?: string;
  format: 'brotronic-definition';
  format_version: string;
  generated_by?: string;
  version: {
    id: string;
    family: string;
    bosch_hw: string;
    bosch_sw: string;
    bmw_hw?: string;
    ident_revision?: string;
    description?: string;
    ident?: { address: string; regex: string; digits_reversed: boolean; example?: string; other_copies?: string[] };
    image?: {
      size_bytes: number;
      cpu_address_of_file_start: string;
      reference_images?: { sha1: string; path: string; data_ver?: string; calibration_group?: string; classification?: string }[];
    };
    layout: {
      mask_rom_image?: { start: string; end: string };
      program?: { start: string; end: string };
      calibration_start: string;
      calibration_start_pointer?: string;
      calibration_end_exclusive: string;
      table_index: { address: string; entry_count: number; self_pointer: boolean; proof?: Proof };
      base_registers?: Record<string, string>;
    };
    descriptors?: {
      search: {
        start_pointer: string;
        start_adjust: number;
        step: number;
        max_steps_pointer: string;
        max_steps: number;
        window: { start: string; end: string };
        rule?: string;
      };
      word_endian: 'be' | 'le';
      word_order: string[];
      stock: { address: string; raw: string; active?: boolean }[];
      proof?: Proof;
    };
    checksums?: DefChecksum[];
  };
  sources: Record<string, string>;
  scalings: Record<string, DefScaling>;
  axis_inputs: Record<string, DefAxisInput>;
  maps: DefMap[];
  arrays?: DefArray[];
  constants?: DefConstant[];
  flags?: DefFlag[];
  patches?: unknown[];
  protected_areas?: DefProtectedArea[];
}

/** "0xD74A" -> 0xD74A */
export const addr = (s: string): number => parseInt(s, 16);
