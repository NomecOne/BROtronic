
import React, { useMemo, useState } from 'react';
import { ROMFile, VersionInfo } from '../../types';
import { byteDiff, mapDiff } from '../../src/edit';

const PageID = ({ id }: { id: string }) => (
  <div className="absolute top-2 right-2 z-[100] pointer-events-none select-none">
    <span className="text-[9px] font-mono font-black text-lime-400 bg-black px-2 py-0.5 rounded border border-lime-500/50 tracking-wider">
      NODE_ID::{id}
    </span>
  </div>
);

const ActiveContextBar = ({ rom, def }: { rom: ROMFile, def?: VersionInfo | null }) => (
  <div className="flex items-center space-x-4 px-4 py-1 bg-slate-900 border-b border-slate-800 text-[9px] font-black uppercase tracking-widest italic shrink-0 w-full">
    <div className="flex items-center space-x-2">
      <span className="text-slate-600">Active ROM:</span>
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

interface CompareModuleProps {
  rom: ROMFile;
  activeDefinition?: VersionInfo | null;
}

const hex = (n: number, w = 4) => n.toString(16).toUpperCase().padStart(w, '0');
const MAX_RUNS = 200;

const CompareModule: React.FC<CompareModuleProps> = ({ rom, activeDefinition }) => {
  const [other, setOther] = useState<{ name: string; data: Uint8Array } | null>(null);

  const loadOther = async (file: File) => {
    setOther({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) });
  };

  const result = useMemo(() => {
    if (!other) return null;
    return { bytes: byteDiff(rom.data, other.data), maps: mapDiff(rom.data, other.data) };
  }, [rom.data, other]);

  return (
    <div className="flex-1 flex flex-col relative z-10 overflow-hidden">
      <ActiveContextBar rom={rom} def={activeDefinition} />
      <div className="flex-1 p-6 flex flex-col space-y-4 overflow-auto text-slate-300 text-sm">
        <PageID id="06" />
        <h2 className="text-xl font-black uppercase italic tracking-widest">Compare two ROM files</h2>
        <label className="flex items-center space-x-3">
          <span className="text-slate-500">Second file:</span>
          <input type="file" accept=".bin,.rom,.BIN" onChange={e => e.target.files?.[0] && loadOther(e.target.files[0])} />
          {other && <span className="text-emerald-400">{other.name}</span>}
        </label>
        {!result && <p className="text-slate-500">Pick a second ROM file to see which bytes and which maps differ from {rom.name}.</p>}
        {result && (
          <>
            <p>
              {result.bytes.changedBytes === 0
                ? 'The two files are identical.'
                : `${result.bytes.changedBytes} bytes differ in ${result.bytes.runs.length} places.`}
              {result.bytes.sizeA !== result.bytes.sizeB && ` The files have different sizes (${result.bytes.sizeA} and ${result.bytes.sizeB} bytes).`}
            </p>
            {result.maps.comparable ? (
              <div className="space-y-2">
                <h3 className="font-black uppercase tracking-widest text-xs text-indigo-400">Maps that differ</h3>
                {!result.maps.sameStructure && (
                  <p className="text-amber-400">
                    The two files have a different map layout in {result.maps.structureChanged.length} table entries; those are not compared (see the byte list).
                  </p>
                )}
                {result.maps.changes.length === 0 && <p className="text-slate-500">No map in the table index differs.</p>}
                <ul className="font-mono text-xs space-y-0.5">
                  {result.maps.changes.map(c => (
                    <li key={c.no}>
                      Map #{c.no} ({c.kind}): {c.data ? `data ${hex(c.data.start)}-${hex(c.data.end - 1)}, ${c.dataBytes} bytes changed` : 'no data of its own'}
                      {c.header && c.axisBytes > 0 ? `, axis ${hex(c.header.start)}-${hex(c.header.end - 1)}: ${c.axisBytes} bytes changed` : ''}
                    </li>
                  ))}
                </ul>
                {result.maps.outside.length > 0 && (
                  <p className="text-slate-500">
                    {result.maps.outside.reduce((n, r) => n + r.end - r.start, 0)} more changed bytes lie outside the maps (program code or other data).
                  </p>
                )}
                <p className="text-slate-600 text-[10px]">Map kinds are worked out from the table layout and are not yet proven against the program code.</p>
              </div>
            ) : (
              <p className="text-amber-400">{result.maps.reason}.</p>
            )}
            <div className="space-y-1">
              <h3 className="font-black uppercase tracking-widest text-xs text-indigo-400">Changed byte ranges (file offsets)</h3>
              <ul className="font-mono text-xs">
                {result.bytes.runs.slice(0, MAX_RUNS).map(r => (
                  <li key={r.start}>{hex(r.start)}-{hex(r.end - 1)} ({r.end - r.start} bytes)</li>
                ))}
              </ul>
              {result.bytes.runs.length > MAX_RUNS && <p className="text-slate-500">{result.bytes.runs.length - MAX_RUNS} more not shown.</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default CompareModule;
