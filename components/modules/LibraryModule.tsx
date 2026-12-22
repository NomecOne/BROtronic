import React from 'react';
import { ROMFile } from '../../types';
import DefinitionManager from '../DefinitionManager';

const PageID = ({ id }: { id: string }) => (
  <div className="absolute top-2 right-2 z-[100] pointer-events-none select-none">
    <span className="text-[9px] font-mono font-black text-lime-400 bg-black px-2 py-0.5 rounded border border-lime-500/50 tracking-wider">
      NODE_ID::{id}
    </span>
  </div>
);

const ActiveContextBar = ({ rom }: { rom: ROMFile }) => (
  <div className="flex items-center space-x-4 px-4 py-1 bg-slate-900 border-b border-slate-800 text-[9px] font-black uppercase tracking-widest italic shrink-0">
    <div className="flex items-center space-x-2">
      <span className="text-slate-600">ROM:</span>
      <span className="text-emerald-400">{rom.name}</span>
    </div>
    {rom.analysis.ident && (
      <div className="flex items-center space-x-2 border-l border-slate-800 pl-4">
        <span className="text-slate-600">DME:</span>
        <span className="text-indigo-400">{rom.analysis.ident.boschHw} / {rom.analysis.ident.boschSw}</span>
      </div>
    )}
  </div>
);

interface LibraryModuleProps {
  rom: ROMFile | null;
}

/** DEFMAN page: the definition generated from the loaded ROM, with downloads. */
const LibraryModule: React.FC<LibraryModuleProps> = ({ rom }) => (
  <div className="flex-1 flex flex-col overflow-hidden relative z-10">
    {rom && <ActiveContextBar rom={rom} />}
    <div className="flex-1 p-6 flex flex-col overflow-hidden">
      <PageID id="05" />
      <DefinitionManager rom={rom} />
    </div>
  </div>
);

export default LibraryModule;
