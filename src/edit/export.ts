import { applyEdit, ChecksumFix, EditLogEntry, exportEditLog, saveRom } from './editor';

export interface PreparedExport {
  /** The ROM to download: allowed edits applied, checksums fixed. */
  data: Uint8Array;
  /** Edit log text to download next to it. */
  logText: string;
  fixes: ChecksumFix[];
  checksumsOk: boolean;
  /** File offsets of edits that were refused (protected areas). */
  refused: number[];
}

/**
 * Every ROM that leaves the app goes through here: each byte that differs
 * between `base` (the loaded ROM) and `edited` is written through the
 * protected-area check and logged, then the covering checksums are fixed.
 * `earlierLog` holds the hex-editor edits already applied to `base`.
 */
export function prepareExport(
  base: Uint8Array,
  edited: Uint8Array,
  romName: string,
  earlierLog: readonly EditLogEntry[] = [],
  now: Date = new Date(),
): PreparedExport {
  let data = base;
  const log: EditLogEntry[] = [...earlierLog];
  const refused: number[] = [];
  for (let i = 0; i < edited.length && i < base.length; i++) {
    if (edited[i] === base[i]) continue;
    const r = applyEdit(data, i, edited[i], now);
    if (!r.ok) refused.push(i);
    else if (r.entry) {
      data = r.data;
      log.push(r.entry);
    }
  }
  const saved = saveRom(data, log);
  return { data: saved.data, logText: exportEditLog(romName, log, saved.fixes, now), fixes: saved.fixes, checksumsOk: saved.checksumsOk, refused };
}
