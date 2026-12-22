
import React, { useEffect } from 'react';
import { ROMFile, VersionInfo } from '../../types';
import ManualHexEditor from '../ManualHexEditor';
import { appendEditLog, checkWrite, clearEditLog, downloadFile, exportEditLog, getEditLog, makeLogEntry, saveRom } from '../../src/edit';

const PageID = ({ id }: { id: string }) => (
  <div className="absolute top-2 right-2 z-[100] pointer-events-none select-none">
    <span className="text-[9px] font-mono font-black text-lime-400 bg-black px-2 py-0.5 rounded border border-lime-500/50 tracking-wider">
      NODE_ID::{id}
    </span>
  </div>
);

const ActiveContextBar = ({ rom, def }: { rom: ROMFile, def?: VersionInfo | null }) => (
  <div className="flex items-center space-x-4 px-4 py-1 bg-slate-900 border-b border-slate-800 text-[9px] font-black uppercase tracking-widest italic shrink-0">
    <div className="flex items-center space-x-2">
      <span className="text-slate-600">ROM:</span>
      <span className="text-emerald-400">{rom.name}</span>
    </div>
    {def && (
      <div className="flex items-center space-x-2 border-l border-slate-800 pl-4">
        <span className="text-slate-600">Protocol:</span>
        <span className="text-indigo-400">{def.hw} / {def.sw}</span>
      </div>
    )}
  </div>
);

interface SurgeryModuleProps {
  rom: ROMFile | null;
  activeDefinition?: VersionInfo | null;
  onUpdateByte: (offset: number, value: number) => void;
  lastNavRequest?: { offset?: number };
}

const SurgeryModule: React.FC<SurgeryModuleProps> = ({ rom, activeDefinition, onUpdateByte, lastNavRequest }) => {
  // Use a local override for initial offset if teleporting
  const [initialOffset, setInitialOffset] = React.useState<number | undefined>(undefined);

  useEffect(() => {
    if (lastNavRequest?.offset !== undefined) {
      setInitialOffset(lastNavRequest.offset);
    }
  }, [lastNavRequest]);

  const [notice, setNotice] = React.useState<string | null>(null);
  const [, bump] = React.useState(0);
  const editCount = rom ? getEditLog(rom.name).length : 0;

  /** Refuses writes into the pointer blocks, ident area and stored checksums, and logs the rest. */
  const guardedUpdate = (offset: number, value: number) => {
    if (!rom) return;
    const refusal = checkWrite(rom.data, offset, rom.analysis);
    if (refusal) {
      setNotice(`Byte 0x${offset.toString(16).toUpperCase()} not changed: ${refusal.reason}.`);
      return;
    }
    if (rom.data[offset] === (value & 0xff)) return;
    appendEditLog(rom.name, makeLogEntry(rom.data, offset, value));
    setNotice(null);
    bump(n => n + 1);
    onUpdateByte(offset, value);
  };

  /** Fixes the checksum(s) the edits reach, then downloads the ROM and its edit log. */
  const handleSave = () => {
    if (!rom) return;
    const log = getEditLog(rom.name);
    const saved = saveRom(rom.data, log);
    const base = rom.name.replace(/\.[^.]+$/, '');
    downloadFile(`edited_${rom.name}`, saved.data);
    downloadFile(`edited_${base}.editlog.json`, exportEditLog(rom.name, log, saved.fixes), 'application/json');
    setNotice(
      saved.checksumsOk
        ? `Saved. Checksum fixed (${saved.fixes.length} changed); the DME will accept the file.`
        : 'Saved, but a checksum still does not match (this file did not match before the edit either).'
    );
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden relative z-10">
      {rom && <ActiveContextBar rom={rom} def={activeDefinition} />}
      {rom && (
        <div className="flex items-center space-x-4 px-4 py-1 bg-slate-950 border-b border-slate-800 text-[10px] shrink-0">
          <span className="text-slate-400">{editCount} byte{editCount === 1 ? '' : 's'} changed</span>
          <button onClick={handleSave} className="px-3 py-0.5 rounded bg-emerald-700 text-white font-black uppercase tracking-widest hover:bg-emerald-600">
            Save with checksum
          </button>
          {editCount > 0 && (
            <button onClick={() => { clearEditLog(rom.name); bump(n => n + 1); }} className="text-slate-500 hover:text-slate-300 underline">
              Clear change list
            </button>
          )}
          {notice && <span className="text-amber-400">{notice}</span>}
        </div>
      )}
      <div className="flex-1 p-6 flex flex-col overflow-hidden">
        <PageID id="04" />
        <ManualHexEditor 
          data={rom?.data} 
          detectedMaps={rom?.detectedMaps}
          onUpdateByte={guardedUpdate} 
          initialOffset={initialOffset}
        />
      </div>
    </div>
  );
};

export default SurgeryModule;
