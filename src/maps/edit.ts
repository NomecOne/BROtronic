/**
 * Cell edits go through src/edit: protected-area check, edit log entry, and
 * the checksum fix when the file is saved (saveRom / prepareExport).
 */
import { applyEdit, EditLogEntry, WriteRefusal } from '../edit';
import { cpuImage } from '../rom/layout';
import { cellAddress, DecodedMap, elementRange, encodeElement } from './engine';
import { compileEquation, invertScaling } from './scaling';

export type CellWrite =
  | { ok: true; data: Uint8Array; entries: EditLogEntry[]; raw: number }
  | { ok: false; reason: string; refusal?: WriteRefusal };

/** Raw value for a physical value, or null when it does not fit the element. */
export function physicalToRaw(m: DecodedMap, physical: number): number | null {
  const [lo, hi] = elementRange(m.element);
  const raw = m.scaling ? invertScaling(m.scaling.equation, m.scaling.inverse, physical, lo, hi) : Math.round(physical);
  if (!Number.isFinite(raw) || raw < lo || raw > hi) return null;
  return raw;
}

/**
 * A number as typed, with a decimal point or a decimal comma; null for
 * anything else. Never a part of the text: "12abc" and "1.234,5" are refused,
 * not read as 12 and 1.234.
 */
export function typedNumber(text: string): number | null {
  const t = text.trim();
  return /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t) ? Number(t.replace(',', '.')) : null;
}

/** What the map will hold after typing a physical value: the raw count and the value it stands for. */
export function storedValue(m: DecodedMap, physical: number): { raw: number; value: number; rounded: boolean } | null {
  const raw = physicalToRaw(m, physical);
  if (raw === null) return null;
  const value = m.scaling ? compileEquation(m.scaling.equation)(raw) : raw;
  return { raw, value, rounded: Math.abs(value - physical) > 1e-9 };
}

/** File offset backing a CPU address (the first copy of a mirrored image). */
function fileOffset(data: Uint8Array, cpuAddr: number): number {
  const offs = cpuImage(data).fileOffsets(cpuAddr);
  return offs.length ? offs[0] : cpuAddr;
}

/** Writes one cell as a raw value. Returns new bytes plus the log entries to append. */
export function writeCellRaw(data: Uint8Array, m: DecodedMap, r: number, c: number, raw: number, now: Date = new Date()): CellWrite {
  const [lo, hi] = elementRange(m.element);
  if (!Number.isInteger(raw) || raw < lo || raw > hi) return { ok: false, reason: `value must be a whole number from ${lo} to ${hi}` };
  const a = cellAddress(m, r, c);
  const bytes = encodeElement(raw, m.element);
  let out = data;
  const entries: EditLogEntry[] = [];
  for (let k = 0; k < bytes.length; k++) {
    const res = applyEdit(out, fileOffset(out, a + k), bytes[k], now);
    if (!res.ok) return { ok: false, reason: res.refusal.reason, refusal: res.refusal };
    out = res.data;
    if (res.entry) entries.push(res.entry);
  }
  return { ok: true, data: out, entries, raw };
}

/** Writes one cell from a physical value (through the map's scaling). */
export function writeCellPhysical(data: Uint8Array, m: DecodedMap, r: number, c: number, physical: number, now: Date = new Date()): CellWrite {
  const raw = physicalToRaw(m, physical);
  if (raw === null) {
    const [lo, hi] = elementRange(m.element);
    return { ok: false, reason: `this value is outside what the map can store (raw ${lo} to ${hi})` };
  }
  return writeCellRaw(data, m, r, c, raw, now);
}
