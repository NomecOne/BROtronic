/**
 * Proof of one shown value. A scaling can be proven at a few raw values only
 * (`proven_ranges`, definition format 0.3): inside a range that matches the
 * value's input the range's proof holds, everywhere else the scaling's own.
 * An item tied to a sensor (`input`, format 0.4) is shown the same way, also
 * when its scaling has no range at all (a difference of two temperatures).
 * Any other scaling is not touched: every function here then returns null or
 * an empty text, and the caller shows what it always showed.
 */
import type { DefProvenRange, Proof } from './definition';
import type { DecodedAxis, ScalingInfo } from './engine';
import { SENSOR_TABLE_MAP } from './sensorTable';

/** The mark on every value that no car measurement backs. */
export const NOT_ON_CAR = 'formula, not checked on a car here';

/** Why a file with a changed sensor table has no value checked on a car. */
export const OTHER_SENSOR_TABLE =
  `Not checked on a car at any value here: the sensor table (map ${SENSOR_TABLE_MAP}) of this file is not the one of the stock chip, and the checked points hold only with that one.`;

export interface ValueProof {
  /** The proof that holds for this one value. */
  proof: Proof;
  /** The range the value lies in, or null when only the formula speaks for it. */
  range: DefProvenRange | null;
  /** True only at a value checked on a car. */
  onCar: boolean;
}

/** Values of this scaling are shown with raw count and mark. */
export const isMarked = (s: ScalingInfo | null | undefined): s is ScalingInfo & { marked: true } => !!s && s.marked;

/**
 * Ranges that apply to a value of `input` (axis input key such as "D7").
 * A value whose input is not known gets only the ranges that name no input:
 * a measurement on the coolant cell says nothing about another value. In a
 * file with another sensor table no range applies.
 */
export function rangesFor(s: ScalingInfo, input?: string): DefProvenRange[] {
  if (s.otherSensorTable) return [];
  return s.provenRanges.filter(r => r.input === undefined || r.input === input);
}

/** Proof of one raw value; null when the scaling is not a marked one. */
export function valueProof(s: ScalingInfo | null, raw: number, input?: string): ValueProof | null {
  if (!isMarked(s)) return null;
  const range = rangesFor(s, input).find(r => raw >= r.from && raw <= r.to) ?? null;
  const proof = range?.proof ?? s.proof;
  return { proof, range, onCar: proof.level === 'car-confirmed' };
}

const rawText = (r: DefProvenRange) => (r.from === r.to ? `raw ${r.from}` : `raw ${r.from} to ${r.to}`);
const joinAnd = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** "Checked on a car only at raw 158 and raw 161." for one input; '' for a scaling that is not marked. */
export function checkedOnlyAt(s: ScalingInfo | null, input?: string): string {
  if (!isMarked(s)) return '';
  if (s.otherSensorTable) return OTHER_SENSOR_TABLE;
  const car = rangesFor(s, input).filter(r => r.proof.level === 'car-confirmed');
  return car.length ? `Checked on a car only at ${joinAnd(car.map(rawText))}.` : 'Not checked on a car at any value here.';
}

/** The words behind one value: "raw 161, car-confirmed" or "raw 23, formula, not checked on a car here". */
export function valueNote(s: ScalingInfo | null, raw: number, input?: string): string {
  const p = valueProof(s, raw, input);
  if (!p) return '';
  return [`raw ${raw}`, p.range ? p.proof.level : '', p.onCar ? '' : NOT_ON_CAR].filter(Boolean).join(', ');
}

export const axisValueNote = (a: DecodedAxis, i: number) => valueNote(a.scaling, a.raw[i], a.input);
