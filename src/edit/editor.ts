import { analyseRom, fixChecksums } from '../rom';
import { checksum } from '../rom/descriptors';
import { cpuImage } from '../rom/layout';
import { checkWrite, cpuAddressesOf, WriteRefusal } from './protection';

export interface EditLogEntry {
  /** File offset. */
  offset: number;
  /** CPU address (null beyond the 64K image). */
  address: number | null;
  oldValue: number;
  newValue: number;
  /** ISO time of the edit. */
  time: string;
}

export type WriteResult =
  | { ok: true; data: Uint8Array; entry: EditLogEntry | null }
  | { ok: false; refusal: WriteRefusal };

export function makeLogEntry(data: Uint8Array, offset: number, value: number, now: Date = new Date()): EditLogEntry {
  return {
    offset,
    address: cpuAddressesOf(data, offset)[0] ?? null,
    oldValue: data[offset],
    newValue: value & 0xff,
    time: now.toISOString(),
  };
}

/**
 * Writes one byte (to both copies of a mirrored 32K image) unless the area is
 * protected. Returns a new array; `entry` is null when the value did not change.
 */
export function applyEdit(data: Uint8Array, offset: number, value: number, now: Date = new Date()): WriteResult {
  const refusal = checkWrite(data, offset);
  if (refusal) return { ok: false, refusal };
  const entry = makeLogEntry(data, offset, value, now);
  if (entry.oldValue === entry.newValue) return { ok: true, data, entry: null };
  const out = data.slice();
  const image = cpuImage(out);
  const cpu = entry.address;
  const targets = cpu !== null && image.fileOffsets(cpu).length ? image.fileOffsets(cpu) : [offset];
  for (const t of targets) out[t] = entry.newValue;
  return { ok: true, data: out, entry };
}

export interface ChecksumFix {
  /** CPU address of the descriptor. */
  descriptor: number;
  /** CPU address of the stored checksum word. */
  wordAddr: number;
  before: number;
  after: number;
  active: boolean;
}

export interface SaveResult {
  data: Uint8Array;
  fixes: ChecksumFix[];
  /** Every descriptor checksum matches in the saved file. */
  checksumsOk: boolean;
}

/**
 * Prepares the file for saving: recomputes the checksum of the active
 * descriptor and of every other descriptor whose sum range covers an edited
 * byte (or an earlier fixed checksum word: an OEM update's range covers the
 * original checksum). Descriptors the edits do not reach are left alone.
 */
export function saveRom(data: Uint8Array, log: readonly EditLogEntry[]): SaveResult {
  const a = analyseRom(data);
  const out = data.slice();
  const fixes: ChecksumFix[] = [];
  if (a.layout.calStart === null) return { data: out, fixes, checksumsOk: a.checksumsOk };
  const image = cpuImage(out);
  const cpu = image.cpu;
  const changed: number[] = log.map(e => e.address).filter((x): x is number => x !== null);
  const calStart = a.layout.calStart;
  a.descriptors.forEach((d, i) => {
    const active = i === a.active;
    const covered = changed.some(x => x >= calStart && x < d.end - 2);
    if (!active && !covered) return;
    const sum = checksum(cpu, calStart, d.end);
    const before = (cpu[d.end - 2] << 8) | cpu[d.end - 1];
    if (sum === before) return;
    const bytes = [(sum >> 8) & 0xff, sum & 0xff];
    for (let k = 0; k < 2; k++) {
      cpu[d.end - 2 + k] = bytes[k];
      for (const f of image.fileOffsets(d.end - 2 + k)) out[f] = bytes[k];
      changed.push(d.end - 2 + k);
    }
    fixes.push({ descriptor: d.addr, wordAddr: d.end - 2, before, after: sum, active });
  });
  return { data: out, fixes, checksumsOk: analyseRom(out).checksumsOk };
}

export { fixChecksums };

/** The edit log as it is exported next to the saved file. */
export function exportEditLog(romName: string, log: readonly EditLogEntry[], fixes: readonly ChecksumFix[], now: Date = new Date()): string {
  const h = (n: number, w = 4) => '0x' + n.toString(16).toUpperCase().padStart(w, '0');
  return JSON.stringify(
    {
      rom: romName,
      saved: now.toISOString(),
      edits: log.map(e => ({
        offset: h(e.offset),
        address: e.address === null ? null : h(e.address),
        old: h(e.oldValue, 2),
        new: h(e.newValue, 2),
        time: e.time,
      })),
      checksumFixes: fixes.map(f => ({
        descriptor: h(f.descriptor),
        word: h(f.wordAddr),
        before: h(f.before),
        after: h(f.after),
        active: f.active,
      })),
    },
    null,
    2,
  );
}
