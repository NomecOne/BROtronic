import type { EditLogEntry } from './editor';

/** Edit logs of the open session, by ROM name; survives switching between the app's views. */
const logs = new Map<string, EditLogEntry[]>();

export const getEditLog = (romName: string): readonly EditLogEntry[] => logs.get(romName) ?? [];

export function appendEditLog(romName: string, entry: EditLogEntry): void {
  logs.set(romName, [...getEditLog(romName), entry]);
}

export const clearEditLog = (romName: string): void => void logs.delete(romName);

/** Offers bytes as a file download in the browser. */
export function downloadFile(name: string, content: Uint8Array | string, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
