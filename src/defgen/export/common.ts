/**
 * Shared pieces of the definition exporters (TunerPro XDF, RomRaider XML):
 * decoded maps with static axis labels, proof wording, XML escaping.
 */
import { analyseRom } from '../../rom';
import type { RomAnalysis } from '../../rom';
import type { DecodedArray, DecodedAxis, DecodedMap, MapSet, ScalingInfo } from '../../maps/engine';
import { decodeMaps, elementRange, scalingInfo } from '../../maps/engine';
import type { DefConstant, DefFlag, Definition, ElementType, Proof } from '../../maps/definition';
import { checkedOnlyAt, isMarked, NOT_ON_CAR, OTHER_SENSOR_TABLE, rangesFor, valueNote, valueProof } from '../../maps/proven';
import { compileEquation } from '../../maps/scaling';

export const AXIS_NOTE =
  'Axis labels are fixed values decoded from the map headers of the ROM this definition was generated from. ' +
  'The M3.x DME stores breakpoints in a delta code (last = 256 - b[n-1], earlier = next - b[i]) that this tool cannot read, ' +
  'so if a tune changes the breakpoints, generate a new definition from that file in BROtronic (DEFMAN).';

export const PROOF_NOTE =
  'Every title carries the proof level of what the item does (unproven / disasm-confirmed / sim-confirmed / car-confirmed). ' +
  'Units marked "(unproven)" come from a scaling that is not proven; items marked [NOT USED] are in the calibration but not read by this program.';

/**
 * File description, for each scaling proven at single values only: the
 * formula, the values checked, and what every other label and value is.
 */
export function provenNote(def: Definition): string {
  return Object.keys(def.scalings).map(id => scalingInfo(def, id)).filter(isMarked).map(s => {
    const f = compileEquation(s.equation);
    const points = s.provenRanges.map(r => {
      const raw = r.from === r.to ? `raw ${r.from}` : `raw ${r.from} to ${r.to}`;
      const val = r.from === r.to ? fmt(f(r.from), s.decimals) : `${fmt(f(r.from), s.decimals)} to ${fmt(f(r.to), s.decimals)}`;
      const input = r.input ? def.axis_inputs[r.input]?.name ?? `input ${r.input}` : 'every input';
      return `${raw} = ${val} ${s.units} (${input}, ${r.proof.level})`;
    });
    const rule = `Labels and values in ${s.units || 'the unit of this formula'} from ${s.equation} (x = raw count): the formula is ${s.proof.level} as a whole`;
    if (s.otherSensorTable) return `${rule}. ${OTHER_SENSOR_TABLE} Every one is "${NOT_ON_CAR}".`;
    return `${rule} and was checked only at ${points.join('; ')}. ` +
      `Every other one is "${NOT_ON_CAR}"; the description of each table names its labels of that kind with their raw counts.`;
  }).join(' ');
}

/** Text as a sentence: ends with a full stop. */
export const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

export function xml(s: string | number): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export const hex4 = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(4, '0');

export interface ExportContext {
  def: Definition;
  set: MapSet;
  analysis: RomAnalysis;
  /** CPU address of file offset 0 (0x8000 for 32K files). */
  cpuStart: number;
  /** File offset of a CPU address (both tools address the file, not the CPU). */
  fileOffset: (cpu: number) => number;
}

export function exportContext(def: Definition, data: Uint8Array): ExportContext {
  const analysis = analyseRom(data);
  const set = decodeMaps(data, analysis, def);
  if (!set) throw new Error('The ROM has no readable map pointer block.');
  const cpuStart = analysis.layout.cpuStart;
  return { def, set, analysis, cpuStart, fileOffset: cpu => cpu - cpuStart };
}

export const isUnproven = (p: Proof | null | undefined) => !p || p.level === 'unproven';

/** Units with the proof mark: "deg (unproven)". */
export function unitsOf(s: ScalingInfo | null): string {
  if (!s) return 'raw (unproven)';
  const u = s.units || 'raw';
  if (isMarked(s)) return `${u} (${s.proof.level}: formula, see description)`;
  return isUnproven(s.proof) ? `${u} (unproven)` : u;
}

/** `input`: the sensor of the values, when the definition ties them to one. */
export function scalingText(s: ScalingInfo | null, input?: string): string {
  if (!s) return 'Scaling: raw value (unproven).';
  const text = `Scaling: ${s.equation} -> ${s.units || 'raw'}, ${s.proof.level}`;
  if (!isMarked(s)) return `${text}.`;
  const rest = rangesFor(s, input).length ? ` Every other value: ${NOT_ON_CAR}.` : '';
  return `${text} as a whole. ${checkedOnlyAt(s, input)}${rest}`;
}

export function fmt(v: number, decimals: number): string {
  if (!Number.isFinite(v)) return String(v);
  return Number(v.toFixed(Math.min(Math.max(decimals, 0), 6))).toString();
}

/** Static labels of an axis: breakpoints through the input scaling. */
export function axisLabels(a: DecodedAxis): string[] {
  const vals = a.scaled ?? a.raw;
  const dec = a.scaling ? a.scaling.decimals : 0;
  return vals.map(v => fmt(v, dec));
}

export function axisName(a: DecodedAxis): string {
  const u = a.scaling?.units ? ` [${a.scaling.units}]` : '';
  if (isMarked(a.scaling)) {
    const labels = axisLabels(a);
    const car = labels.filter((_, i) => valueProof(a.scaling, a.raw[i], a.input)!.onCar);
    return `${a.inputName}${u} (${a.scaling.proof.level}: ${car.length ? `formula, checked on a car only at ${car.join(', ')}` : NOT_ON_CAR})`;
  }
  const mark = isUnproven(a.inputProof) || isUnproven(a.scaling?.proof) ? ' (unproven)' : '';
  return `${a.inputName}${u}${mark}`;
}

/** Names the labels of an axis one by one, checked on a car or not; '' for a scaling without proven ranges. */
function axisLabelNote(a: DecodedAxis, role: string): string {
  if (!isMarked(a.scaling)) return '';
  const all = axisLabels(a).map((l, i) => ({ text: `${l} (raw ${a.raw[i]})`, onCar: valueProof(a.scaling, a.raw[i], a.input)!.onCar }));
  const list = (onCar: boolean) => all.filter(x => x.onCar === onCar).map(x => x.text).join(', ');
  return [
    `${role} labels are ${a.scaling.equation}, x = raw count.`,
    list(false) && `${role} labels from the ${NOT_ON_CAR}: ${list(false)}.`,
    list(true) && `${role} labels checked on a car: ${list(true)}.`,
  ].filter(Boolean).join(' ');
}

export function mapTitle(m: DecodedMap): string {
  const unused = m.used ? '' : ' [NOT USED]';
  return `#${String(m.no).padStart(3, '0')} ${m.name} [${m.proof.meaning.level}]${unused}`;
}

export function mapDescription(m: DecodedMap, ctx: ExportContext): string {
  const lines: string[] = [];
  const shape = m.cols > 1 ? `${m.rows} x ${m.cols}` : `${m.rows}`;
  lines.push(`Table index entry ${m.no} at ${hex4(m.entryAddr)}; data at ${hex4(m.dataAddr!)} (file offset ${hex4(ctx.fileOffset(m.dataAddr!))}), ${shape} x ${m.element}.`);
  lines.push(`Structure: ${m.proof.structure.level}. Meaning: ${m.proof.meaning.level}.`);
  lines.push(scalingText(m.scaling, m.input));
  if (m.axes[0]) lines.push(`Rows: ${axisName(m.axes[0])} (input ${m.axes[0].input}, from the header of map ${m.axes[0].ownerMap}).`, axisLabelNote(m.axes[0], 'Row'));
  if (m.axes[1]) lines.push(`Columns: ${axisName(m.axes[1])} (input ${m.axes[1].input}, from the header of map ${m.axes[1].ownerMap}).`, axisLabelNote(m.axes[1], 'Column'));
  if (m.kind === 'data_only') lines.push(`No header of its own: the DME reads it at the axis position of the earlier lookup${m.interpolated ? '' : ' without interpolation'}.`);
  if (m.description) lines.push(sentence(m.description));
  if (!m.used) lines.push(`NOT USED: this program does not read this map (${m.unusedEvidence?.level ?? 'unproven'}); changing it has no effect.`);
  if (m.inUpdateArea) lines.push('In the OEM update area: the DME reads this copy.');
  lines.push(AXIS_NOTE);
  return lines.filter(Boolean).join(' ');
}

export function arrayTitle(a: DecodedArray): string {
  return `${a.name} [${a.proof.meaning.level}]${a.used ? '' : ' [NOT USED]'}`;
}

export function arrayDescription(a: DecodedArray, ctx: ExportContext): string {
  const lines = [
    `Table at ${hex4(a.address)} (file offset ${hex4(ctx.fileOffset(a.address))}), ${a.rows} x ${a.cols} x ${a.element}, read by code with its own index (not in the table index).`,
    `Structure: ${a.proof.structure.level}. Meaning: ${a.proof.meaning.level}.`,
    scalingText(a.scaling, a.input),
  ];
  if (a.indexInputs.length) lines.push(`Index: ${a.indexInputs.join(', ')}.`);
  if (a.description) lines.push(sentence(a.description));
  if (!a.used) lines.push(`NOT USED: this program does not read it (${a.unusedEvidence?.level ?? 'unproven'}).`);
  return lines.join(' ');
}

export function scalingInfoOf(def: Definition, id: string | undefined, input?: string): ScalingInfo | null {
  return scalingInfo(def, id, input);
}

export function constantTitle(c: DefConstant): string {
  return `${c.name} [${c.proof.meaning.level}]${c.used === false ? ' [NOT USED]' : ''}`;
}

export function constantDescription(c: DefConstant, def: Definition, ctx: ExportContext): string {
  const s = scalingInfoOf(def, c.scaling, c.input);
  const a = parseInt(c.address, 16);
  const lines = [
    `Value at ${c.address} (file offset ${hex4(ctx.fileOffset(a))}), ${c.element}.`,
    `Structure: ${c.proof.structure.level}. Meaning: ${c.proof.meaning.level}.`,
    scalingText(s, c.input),
  ];
  if (c.input) lines.push(`Sensor: ${def.axis_inputs[c.input]?.name ?? `RAM 0x${c.input}`}.`);
  const now = isMarked(s) ? ctx.set.constants.find(x => x.id === c.id) : undefined;
  if (now) lines.push(`Value in this file: ${fmt(now.scaled!, s!.decimals)} ${s!.units} (${valueNote(s, now.raw, c.input)}).`);
  if (c.description && c.description !== c.name) lines.push(sentence(c.description));
  if (c.notes) lines.push(sentence(c.notes));
  return lines.join(' ');
}

export function flagTitle(f: DefFlag): string {
  return `${f.name} [${f.proof.meaning.level}]`;
}

export function flagDescription(f: DefFlag): string {
  const lines = [`Bit mask ${f.mask} of byte ${f.address}.`, `Structure: ${f.proof.structure.level}. Meaning: ${f.proof.meaning.level}.`];
  if (f.set_means) lines.push(`Set: ${f.set_means}.`);
  if (f.clear_means) lines.push(`Clear: ${f.clear_means}.`);
  if (f.description && f.description !== f.name) lines.push(sentence(f.description));
  return lines.join(' ');
}

/** Physical range of an element type through a scaling. */
export function physicalRange(e: ElementType, s: ScalingInfo | null): [number, number] {
  const [lo, hi] = elementRange(e);
  if (!s) return [lo, hi];
  const f = compileEquation(s.equation);
  const a = f(lo);
  const b = f(hi);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return [lo, hi];
  return a <= b ? [a, b] : [b, a];
}

/**
 * Physical -> raw expression in x, for tools that need one (RomRaider to_byte).
 * Uses the scaling's inverse, else inverts a linear equation; null when non-linear.
 */
export function inverseExpression(s: ScalingInfo | null): string | null {
  if (!s) return 'x';
  if (s.inverse) return s.inverse;
  const f = compileEquation(s.equation);
  const b = f(0);
  const a = f(1) - b;
  if (!Number.isFinite(a) || a === 0) return null;
  const linear = [2, 17, 255, 1000].every(x => Math.abs(f(x) - (a * x + b)) < 1e-9 * Math.max(1, Math.abs(f(x))));
  if (!linear) return null;
  const num = (v: number) => Number(v.toPrecision(12)).toString();
  if (b === 0) return `x / ${num(a)}`;
  return `(x - ${num(b)}) / ${num(a)}`.replace('- -', '+ ');
}

/** "x * 0.75 - 45" -> "X * 0.75 - 45" (TunerPro variable name). */
export const tunerProEquation = (eq: string) => eq.replace(/x/g, 'X');

/** Download file base name: 413-623_466.29 */
export function baseName(def: Definition): string {
  const ex = def.version.ident?.example ?? '';
  const dv = /([0-9]{3}\.[0-9]{2})$/.exec(ex)?.[1];
  return `${def.version.id}${dv ? `_${dv}` : ''}`;
}
