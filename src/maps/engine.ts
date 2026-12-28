/**
 * Map engine: reads every map the way the DME does.
 *
 * - The active descriptor's table index decides where each map lives (an
 *   OEM-updated chip points some entries into its update area).
 * - Axes come from the map's own header in the ROM: descriptor byte (input
 *   RAM address), count n, n breakpoint bytes in the m3_delta encoding
 *   (brotronic-general tools/build_explorer.py `_axis`; code 0x33C2-0x3403).
 * - The definition gives only what the ROM cannot: which lookup routine reads
 *   an entry (its kind), what the inputs and values mean, and the proof.
 *
 * Lookup routines on 623 (disasm-confirmed): 0x33C2 2D, 0x343C 3D,
 * 0x33AE / 0x3431 data-only on the previous position, 0x3563 axis-only.
 */
import { le16, be16 } from '../rom/bytes';
import type { Descriptor, RomAnalysis } from '../rom';
import { cpuImage } from '../rom/layout';
import { addr, DefArray, DefConstant, DefFlag, DefHeaderAxis, DefMap, DefMapKind, DefProvenRange, DefReusedAxis, DefScaling, Definition, ElementType, Proof } from './definition';
import { compileEquation } from './scaling';
import { sensorTableIsStock } from './sensorTable';

/** A scaling with its proof, ready to show. */
export interface ScalingInfo {
  id: string;
  equation: string;
  inverse?: string;
  units: string;
  decimals: number;
  description?: string;
  proof: Proof;
  altViews: { equation: string; units?: string; note?: string; proof?: Proof }[];
  /** Raw values proven better than the scaling as a whole; empty for most scalings (see proven.ts). */
  provenRanges: DefProvenRange[];
  /**
   * The scaled value is shown although the formula is not proven, always with
   * its raw count and the words that say so: the scaling has proven points, or
   * the item is tied to a sensor (`input`, format 0.4).
   */
  marked: boolean;
  /** This file has another sensor table than the stock chip: the measured points do not hold for it. */
  otherSensorTable: boolean;
}

export interface DecodedAxis {
  /** Descriptor byte as hex, e.g. "D0". */
  input: string;
  /** What the input is, from axis_inputs (or "RAM 0xNN" when the definition has none). */
  inputName: string;
  inputDescription?: string;
  /** Proof of what the input RAM byte holds. */
  inputProof: Proof | null;
  count: number;
  /** CPU address of the descriptor byte. */
  headerAddr: number;
  /** CPU address of the first breakpoint byte. */
  breakpointsAddr: number;
  /** Stored breakpoint bytes. */
  bytes: number[];
  /** Decoded breakpoints (raw input units). */
  raw: number[];
  scaling: ScalingInfo | null;
  /** raw through the scaling (null without a scaling). */
  scaled: number[] | null;
  /** Index number of the map whose header holds this axis. */
  ownerMap: number;
}

export interface DecodedMap {
  /** 1-based number in the table index. */
  no: number;
  id: string;
  name: string;
  description: string;
  /** Notes of the definition (where proof results are written). */
  notes: string;
  category: string;
  system: string;
  kind: DefMapKind;
  /** CPU address of the index word. */
  entryAddr: number;
  /** Where the index word points in this ROM. */
  pointer: number;
  /** Header bytes (CPU, end exclusive); null for data-only maps. */
  header: { start: number; end: number } | null;
  /** Axes, first axis = rows. Data-only maps carry the axes they reuse. */
  axes: DecodedAxis[];
  /** First data byte (CPU address); null for axis-only maps. */
  dataAddr: number | null;
  element: ElementType;
  rows: number;
  cols: number;
  /** Raw cell values, row-major (first axis major). */
  raw: number[];
  /** Sensor of the values (axis input key), when the definition ties them to one. */
  input?: string;
  scaling: ScalingInfo | null;
  /** Raw through the scaling (null without a scaling). */
  scaled: number[] | null;
  proof: { structure: Proof; meaning: Proof };
  /** Data-only maps read without interpolation (code reads the cell directly). */
  interpolated: boolean;
  communityIds: string[];
  lookupRoutines: string[];
  codeSites: string[];
  /** Header or data lies in the OEM update area (beyond the original calibration end). */
  inUpdateArea: boolean;
  /** False when the definition says this program never reads the map. */
  used: boolean;
  /** Why it is believed unused (null when used). */
  unusedEvidence: Proof | null;
  /** Plain-language warnings for the user. */
  warnings: string[];
}

export interface DecodedArray {
  id: string;
  name: string;
  description: string;
  notes: string;
  category: string;
  system: string;
  address: number;
  element: ElementType;
  rows: number;
  cols: number;
  raw: number[];
  /** Sensor of the values (axis input key), when the definition ties them to one. */
  input?: string;
  scaling: ScalingInfo | null;
  scaled: number[] | null;
  indexInputs: string[];
  proof: { structure: Proof; meaning: Proof };
  inUpdateArea: boolean;
  used: boolean;
  unusedEvidence: Proof | null;
}

/** One single value (constant) read from the ROM. */
export interface DecodedConstant {
  id: string;
  name: string;
  description: string;
  category: string;
  system: string;
  /** CPU address in this file. */
  address: number;
  element: ElementType;
  /** Value as stored. */
  raw: number;
  /** Sensor of the value (axis input key), when the definition ties it to one. */
  input?: string;
  /** What that sensor is, e.g. "coolant temperature". */
  inputName?: string;
  /** Raw through the scaling (null without a scaling). */
  scaled: number | null;
  scaling: ScalingInfo | null;
  /** True when the scaling is proven beyond "unproven": only then is the scaled value the one to trust. */
  scalingProven: boolean;
  proof: { structure: Proof; meaning: Proof };
  notes: string;
  inUpdateArea: boolean;
  used: boolean;
  unusedEvidence: Proof | null;
}

/** One switch (one bit of a byte) read from the ROM. */
export interface DecodedFlag {
  id: string;
  name: string;
  description: string;
  kind: string;
  address: number;
  mask: number;
  /** The whole byte. */
  byte: number;
  /** Masked bits are set. */
  set: boolean;
  setMeans: string;
  clearMeans: string;
  /** What the current state means (set_means or clear_means), when the definition gives it. */
  stateMeaning: string;
  port?: string;
  proof: { structure: Proof; meaning: Proof };
  notes: string;
  inUpdateArea: boolean;
}

export interface MapSet {
  definition: Definition;
  /** Descriptor whose table index was read. */
  descriptor: Descriptor;
  /** Start of the OEM update area (original descriptor END), or null on a chip without update. */
  updateAreaStart: number | null;
  maps: DecodedMap[];
  arrays: DecodedArray[];
  /** Single values, in definition order. */
  constants: DecodedConstant[];
  /** Switches, in definition order. */
  flags: DecodedFlag[];
  /** Maps by index number. */
  byNo: Map<number, DecodedMap>;
}

const ELEMENT_BYTES: Record<ElementType, number> = { u8: 1, s8: 1, u16le: 2, s16le: 2, u16be: 2, s16be: 2 };
export const elementBytes = (e: ElementType) => ELEMENT_BYTES[e];

export function elementRange(e: ElementType): [number, number] {
  switch (e) {
    case 'u8': return [0, 255];
    case 's8': return [-128, 127];
    case 'u16le':
    case 'u16be': return [0, 65535];
    default: return [-32768, 32767];
  }
}

export function readElement(cpu: Uint8Array, a: number, e: ElementType): number {
  switch (e) {
    case 'u8': return cpu[a];
    case 's8': return (cpu[a] << 24) >> 24;
    case 'u16le': return le16(cpu, a);
    case 'u16be': return be16(cpu, a);
    case 's16le': return (le16(cpu, a) << 16) >> 16;
    case 's16be': return (be16(cpu, a) << 16) >> 16;
  }
}

/** Bytes of one element, in memory order. */
export function encodeElement(value: number, e: ElementType): number[] {
  const v = value & 0xffff;
  switch (e) {
    case 'u8':
    case 's8': return [value & 0xff];
    case 'u16le':
    case 's16le': return [v & 0xff, v >> 8];
    default: return [v >> 8, v & 0xff];
  }
}

/**
 * m3_delta breakpoints: last = 256 - b[n-1], each earlier = next - b[i]
 * (port of build_explorer.py `_axis`).
 */
export function decodeBreakpoints(bytes: readonly number[]): number[] {
  const n = bytes.length;
  const vals = new Array<number>(n).fill(0);
  if (n) {
    vals[n - 1] = 256 - bytes[n - 1];
    for (let i = n - 2; i >= 0; i--) vals[i] = vals[i + 1] - bytes[i];
  }
  return vals;
}

/** `itemInput`: the sensor (`input`) of the constant, map data or array that uses the scaling. */
export function scalingInfo(def: Definition, id: string | undefined, itemInput?: string): ScalingInfo | null {
  if (!id) return null;
  const s: DefScaling | undefined = def.scalings[id];
  if (!s) return null;
  const ranges = s.proven_ranges ?? [];
  return {
    id,
    equation: s.equation,
    inverse: s.inverse,
    units: s.units ?? '',
    decimals: s.decimals ?? 2,
    description: s.description,
    proof: s.proof,
    altViews: s.alt_views ?? [],
    provenRanges: ranges,
    marked: ranges.length > 0 || (itemInput !== undefined && s.proof.level === 'unproven'),
    otherSensorTable: ranges.length > 0 && !sensorTableIsStock(def),
  };
}

function applyScaling(s: ScalingInfo | null, raw: number[]): number[] | null {
  if (!s) return null;
  const f = compileEquation(s.equation);
  return raw.map(f);
}

function readAxis(def: Definition, cpu: Uint8Array, a: number, ownerMap: number): DecodedAxis {
  const input = cpu[a].toString(16).toUpperCase().padStart(2, '0');
  const count = cpu[a + 1];
  const bytes = Array.from(cpu.subarray(a + 2, a + 2 + count));
  const raw = decodeBreakpoints(bytes);
  const ai = def.axis_inputs[input];
  const scaling = scalingInfo(def, ai?.scaling);
  return {
    input,
    inputName: ai?.name ?? `RAM 0x${input}`,
    inputDescription: ai?.description,
    inputProof: ai?.proof ?? null,
    count,
    headerAddr: a,
    breakpointsAddr: a + 2,
    bytes,
    raw,
    scaling,
    scaled: applyScaling(scaling, raw),
    ownerMap,
  };
}

/** Value of a base register of the descriptor (R68, R6A, R6C, R6E). */
function baseRegister(d: Descriptor, r: string): number | null {
  switch (r.toUpperCase()) {
    case 'R68': return d.scalar;
    case 'R6A': return d.r6a;
    case 'R6C': return d.r6c;
    case 'R6E': return d.index;
    default: return null;
  }
}

/**
 * Decodes every map of `def` from a ROM. Returns null when the ROM has no
 * readable descriptor (the caller shows "definitions not available").
 */
export function decodeMaps(data: Uint8Array, analysis: RomAnalysis, def: Definition): MapSet | null {
  if (analysis.active === null) return null;
  const d = analysis.descriptors[analysis.active];
  const cpu = cpuImage(data).cpu;
  const updateAreaStart = analysis.oemUpdate ? analysis.descriptors[0].end : null;
  const inUpdate = (start: number, end: number) => updateAreaStart !== null && end > updateAreaStart && start < 0x10000;
  const byNo = new Map<number, DecodedMap>();
  const ordered = [...def.maps].sort((a, b) => a.index.number - b.index.number);

  // Header-bearing maps first: data-only maps reuse their axes.
  const decodeOne = (m: DefMap): DecodedMap => {
    const no = m.index.number;
    const entryAddr = d.index + 2 * no;
    const pointer = le16(cpu, entryAddr);
    const warnings: string[] = [];
    let axes: DecodedAxis[] = [];
    let header: DecodedMap['header'] = null;
    let dataAddr: number | null = null;
    let interpolated = true;
    if (m.kind === '2d' || m.kind === 'axis_only' || m.kind === '3d') {
      const a1 = readAxis(def, cpu, pointer, no);
      axes = [a1];
      let end = a1.breakpointsAddr + a1.count;
      if (m.kind === '3d') {
        const a2 = readAxis(def, cpu, end, no);
        axes.push(a2);
        end = a2.breakpointsAddr + a2.count;
      }
      header = { start: pointer, end };
      if (m.kind !== 'axis_only') dataAddr = end;
      const want = m.axes.filter((x): x is DefHeaderAxis => x.source === 'header');
      want.forEach((w, i) => {
        const got = axes[i];
        if (got && w.input !== got.input) {
          warnings.push(`Axis ${i + 1} reads input ${got.input} in this file, the definition expects ${w.input}: the layout may differ from the stock chip.`);
        }
      });
    } else {
      const reuse = m.axes.find((x): x is DefReusedAxis => x.source === 'reuse_previous');
      dataAddr = pointer;
      if (reuse) {
        interpolated = reuse.interpolated !== false;
        const first = byNo.get(reuse.from_map);
        if (!first) warnings.push(`Axis map ${reuse.from_map} is not in the definition.`);
        else if (reuse.dimensions === 2 && reuse.second_map !== undefined) {
          const second = byNo.get(reuse.second_map);
          axes = second ? [first.axes[0], second.axes[0]] : [first.axes[0]];
          if (!second) warnings.push(`Axis map ${reuse.second_map} is not in the definition.`);
        } else if (reuse.dimensions === 2 && first.axes.length === 2) {
          axes = first.axes.slice();
        } else if (reuse.dimensions === 2) {
          // 0.1 files: two-axis reuse of one axis-only map. The next entry is
          // the axis-only map of the second dimension (136/137 on 623).
          const next = byNo.get(reuse.from_map + 1);
          if (next && next.kind === 'axis_only') {
            axes = [first.axes[0], next.axes[0]];
            warnings.push(`Second axis taken from map ${next.no} (the definition does not name it yet).`);
          } else {
            axes = first.axes.slice(0, 1);
            warnings.push('Second axis not known: shown as one long column.');
          }
        } else {
          axes = first.axes.slice(0, 1);
        }
      }
    }
    const element: ElementType = m.data?.element ?? 'u8';
    let rows = 0;
    let cols = 0;
    if (m.kind !== 'axis_only') {
      if (axes.length) {
        rows = axes[0].count;
        cols = axes.length > 1 ? axes[1].count : 1;
      } else if (m.data) {
        rows = m.data.rows;
        cols = m.data.cols;
      }
    }
    const raw: number[] = [];
    const eb = ELEMENT_BYTES[element];
    if (dataAddr !== null) for (let k = 0; k < rows * cols; k++) raw.push(readElement(cpu, dataAddr + k * eb, element));
    const scaling = scalingInfo(def, m.scaling, m.input);
    const dataEnd = dataAddr === null ? 0 : dataAddr + rows * cols * eb;
    const inUpdateArea = (header !== null && inUpdate(header.start, header.end)) || (dataAddr !== null && inUpdate(dataAddr, dataEnd));
    const used = m.used !== false;
    if (!used) {
      warnings.push('This program does not read this map: changing it has no effect on the engine. It is still editable.');
    }
    if (inUpdateArea) {
      warnings.push('This map sits in the OEM update area: the factory moved it there when the chip was updated. The DME reads this copy, not the original one.');
    }
    if (pointer !== addr(m.pointer) && !analysis.oemUpdate) {
      warnings.push(`The table index points to 0x${pointer.toString(16).toUpperCase()}, the stock chip to ${m.pointer}: check that this file is a 623 calibration.`);
    }
    if (m.data && rows * cols !== m.data.rows * m.data.cols) {
      warnings.push(`Size in this file is ${rows} x ${cols}, the stock chip has ${m.data.rows} x ${m.data.cols}.`);
    }
    return {
      no,
      id: m.id,
      name: m.name,
      description: m.description ?? '',
      notes: m.notes ?? '',
      category: m.category ?? 'Unknown',
      system: m.system ?? 'unknown',
      kind: m.kind,
      entryAddr,
      pointer,
      header,
      axes,
      dataAddr,
      element,
      rows,
      cols,
      raw,
      input: m.input,
      scaling,
      scaled: applyScaling(scaling, raw),
      proof: m.proof,
      interpolated,
      communityIds: m.community_ids ?? [],
      lookupRoutines: m.lookup?.routines ?? [],
      codeSites: m.lookup?.code_sites ?? [],
      inUpdateArea,
      used,
      unusedEvidence: used ? null : m.unused_evidence ?? { level: 'unproven' },
      warnings,
    };
  };

  for (const m of ordered) if (m.kind !== 'data_only') byNo.set(m.index.number, decodeOne(m));
  for (const m of ordered) if (m.kind === 'data_only') byNo.set(m.index.number, decodeOne(m));

  const arrays = (def.arrays ?? []).map((ar: DefArray): DecodedArray => {
    let a = addr(ar.address);
    if (ar.base_relative) {
      const base = baseRegister(d, ar.base_relative.register);
      if (base !== null) a = base + addr(ar.base_relative.displacement);
    }
    const eb = ELEMENT_BYTES[ar.element];
    const n = ar.rows * ar.cols;
    const raw: number[] = [];
    for (let k = 0; k < n; k++) raw.push(readElement(cpu, a + k * eb, ar.element));
    const scaling = scalingInfo(def, ar.scaling, ar.input);
    return {
      id: ar.id,
      name: ar.name,
      description: ar.description ?? '',
      notes: ar.notes ?? '',
      category: ar.category ?? 'Unknown',
      system: ar.system ?? 'unknown',
      address: a,
      element: ar.element,
      rows: ar.rows,
      cols: ar.cols,
      raw,
      input: ar.input,
      scaling,
      scaled: applyScaling(scaling, raw),
      indexInputs: (ar.index_inputs ?? []).map(i => i.name ?? (i.source === 'ram' ? `RAM ${i.ram}` : i.source === 'adc' ? `ADC channel ${i.adc_channel}` : i.source)),
      proof: ar.proof,
      inUpdateArea: inUpdate(a, a + n * eb),
      used: ar.used !== false,
      unusedEvidence: ar.used === false ? ar.unused_evidence ?? { level: 'unproven' } : null,
    };
  });

  const constants = (def.constants ?? []).map((c: DefConstant): DecodedConstant => {
    let a = addr(c.address);
    if (c.base_relative) {
      const base = baseRegister(d, c.base_relative.register);
      if (base !== null) a = base + addr(c.base_relative.displacement);
    }
    const raw = readElement(cpu, a, c.element);
    const scaling = scalingInfo(def, c.scaling, c.input);
    const scaled = applyScaling(scaling, [raw]);
    return {
      id: c.id,
      name: c.name,
      description: c.description ?? '',
      category: c.category ?? 'Unknown',
      system: c.system ?? 'unknown',
      address: a,
      element: c.element,
      raw,
      input: c.input,
      inputName: c.input ? def.axis_inputs[c.input]?.name ?? `RAM 0x${c.input}` : undefined,
      scaled: scaled ? scaled[0] : null,
      scaling,
      scalingProven: !!scaling && scaling.proof.level !== 'unproven',
      proof: c.proof,
      notes: c.notes ?? '',
      inUpdateArea: inUpdate(a, a + ELEMENT_BYTES[c.element]),
      used: c.used !== false,
      unusedEvidence: c.used === false ? c.unused_evidence ?? { level: 'unproven' } : null,
    };
  });

  const flags = (def.flags ?? []).map((f: DefFlag): DecodedFlag => {
    const a = addr(f.address);
    const mask = addr(f.mask);
    const byte = cpu[a];
    const set = (byte & mask) !== 0;
    const setMeans = f.set_means ?? '';
    const clearMeans = f.clear_means ?? '';
    return {
      id: f.id,
      name: f.name,
      description: f.description ?? '',
      kind: f.kind,
      address: a,
      mask,
      byte,
      set,
      setMeans,
      clearMeans,
      stateMeaning: set ? setMeans : clearMeans,
      port: f.port,
      proof: f.proof,
      notes: (f as { notes?: string }).notes ?? '',
      inUpdateArea: inUpdate(a, a + 1),
    };
  });

  return {
    definition: def,
    descriptor: d,
    updateAreaStart,
    maps: ordered.map(m => byNo.get(m.index.number)!),
    arrays,
    constants,
    flags,
    byNo,
  };
}

/** CPU address of cell (r, c) of a map (first axis major). */
export function cellAddress(m: DecodedMap, r: number, c: number): number {
  if (m.dataAddr === null) throw new Error(`map ${m.no} has no data of its own`);
  if (r < 0 || r >= m.rows || c < 0 || c >= m.cols) throw new Error(`cell ${r},${c} is outside map ${m.no}`);
  return m.dataAddr + (r * m.cols + c) * ELEMENT_BYTES[m.element];
}
