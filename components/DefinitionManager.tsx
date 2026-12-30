import React, { useMemo, useState } from 'react';
import type { ROMFile } from '../types';
import { analyseRom } from '../src/rom';
import { baseName, exportJson, exportRomRaider, exportXdf, generateDefinition, LiveCheck } from '../src/defgen';
import type { DefMap } from '../src/maps';
import { downloadFile } from '../src/edit';
import { ProofBadge } from './MapTableEditor';

interface DefinitionManagerProps {
  rom: ROMFile | null;
}

const KIND_LABEL: Record<DefMap['kind'], string> = {
  '2d': 'curve',
  '3d': 'table',
  'data_only': 'shares axis',
  'axis_only': 'axis only',
};

const hex4 = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(4, '0');

const CheckRow: React.FC<{ c: LiveCheck }> = ({ c }) => (
  <div className="flex items-start space-x-3 py-1.5 border-b border-slate-800/60 last:border-0">
    <span className={`mt-0.5 w-14 shrink-0 text-center text-[9px] font-black uppercase rounded px-1 py-0.5 border ${
      c.ok === true ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
        : c.ok === false ? 'text-red-300 border-red-500/40 bg-red-500/10'
          : 'text-slate-300 border-slate-600 bg-slate-800'}`}>
      {c.ok === true ? 'ok' : c.ok === false ? 'fail' : 'info'}
    </span>
    <div className="min-w-0">
      <div className="text-[11px] font-bold text-slate-200">{c.label}</div>
      <div className="text-[11px] text-slate-400">{c.detail}</div>
    </div>
  </div>
);

/**
 * DEFMAN: the definition of the loaded ROM, generated live from that file
 * (src/defgen), with downloads for TunerPro, RomRaider and the project JSON.
 */
const DefinitionManager: React.FC<DefinitionManagerProps> = ({ rom }) => {
  const [filter, setFilter] = useState('');
  const data = rom?.data;
  const gen = useMemo(() => (data ? generateDefinition(data, analyseRom(data)) : null), [data]);

  if (!rom || !gen) {
    return (
      <div className="flex-1 flex items-center justify-center text-center p-12">
        <div className="max-w-lg space-y-3">
          <h3 className="text-xl font-black text-slate-300 uppercase tracking-widest italic">No ROM loaded</h3>
          <p className="text-slate-400 text-sm leading-relaxed">
            Load a ROM: BROtronic reads that file, checks it and writes its definition (where each map sits, its size and axes).
            You can then download the definition for TunerPro, RomRaider or as BROtronic JSON.
          </p>
        </div>
      </div>
    );
  }

  if (!gen.ok) {
    return (
      <div className="flex-1 overflow-y-auto p-2 space-y-4">
        <div className="p-4 bg-red-900/20 border border-red-500/30 rounded-2xl text-red-300 text-sm">No definition for this file: {gen.reason}</div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          {gen.checks.map((c, i) => <CheckRow key={i} c={c} />)}
        </div>
      </div>
    );
  }

  const { definition: def, report } = gen;
  const v = def.version;
  const name = baseName(def);
  const kinds = def.maps.reduce<Record<string, number>>((acc, m) => ({ ...acc, [m.kind]: (acc[m.kind] ?? 0) + 1 }), {});
  const unproven = def.maps.filter(m => m.proof.meaning.level === 'unproven').length;
  const q = filter.trim().toLowerCase();
  const shown = q ? def.maps.filter(m => `${m.index.number} ${m.name} ${m.pointer} ${m.data?.address ?? ''} ${m.category ?? ''}`.toLowerCase().includes(q)) : def.maps;

  const downloads = [
    { label: 'TunerPro XDF', file: `${name}.xdf`, make: () => exportXdf(def, rom.data), type: 'application/xml', disabled: '' },
    // off until the file has been opened in RomRaider itself (owner, 2026-12-30)
    { label: 'RomRaider XML', file: `${name}_romraider.xml`, make: () => exportRomRaider(def, rom.data), type: 'application/xml', disabled: 'not yet tested in RomRaider' },
    { label: 'BROtronic JSON', file: `${name}.json`, make: () => exportJson(def), type: 'application/json', disabled: '' },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 space-y-4 overflow-y-auto pr-1">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 shrink-0">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="text-[10px] font-black text-purple-400 uppercase tracking-widest">Definition of this ROM</div>
          <div className="text-lg font-black text-white">{v.id} <span className="text-slate-500 text-sm">{v.family}</span></div>
          <div className="text-[11px] text-slate-300 leading-relaxed">{v.description}</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono text-slate-400 pt-1">
            <span>Bosch HW</span><span className="text-slate-200">{v.bosch_hw}</span>
            <span>Software</span><span className="text-slate-200">{v.bosch_sw}</span>
            {v.bmw_hw && (<><span>BMW part</span><span className="text-slate-200">{v.bmw_hw}</span></>)}
            <span>Calibration</span><span className="text-slate-200">{v.layout.calibration_start} - {hex4(parseInt(v.layout.calibration_end_exclusive, 16) - 1)}</span>
            <span>Table index</span><span className="text-slate-200">{v.layout.table_index.address}</span>
          </div>
          <div className={`text-[11px] font-bold rounded-lg px-2 py-1.5 border ${report.mode === 'knowledge' ? 'text-sky-200 border-sky-500/30 bg-sky-500/10' : 'text-amber-200 border-amber-500/30 bg-amber-500/10'}`}>
            {report.mode === 'knowledge'
              ? `Names, scalings and proof levels from the knowledge file ${report.knowledgeId}; addresses and axes from this file.`
              : 'Structure only: no knowledge file for this program. Positions, sizes and axes are read from the file; what the maps do and their scalings are unproven.'}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-[10px] font-black text-purple-400 uppercase tracking-widest mb-2">Live check</div>
          {report.checks.map((c, i) => <CheckRow key={i} c={c} />)}
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="text-[10px] font-black text-purple-400 uppercase tracking-widest">Contents</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-400">
            <span>Maps</span><span className="text-slate-200 font-mono">{report.mapCount}</span>
            {Object.entries(kinds).map(([k, n]) => (<React.Fragment key={k}><span className="pl-3">{KIND_LABEL[k as DefMap['kind']]}</span><span className="text-slate-300 font-mono">{n}</span></React.Fragment>))}
            <span>Meaning unproven</span><span className="text-amber-300 font-mono">{unproven}</span>
            <span>Moved maps</span><span className="text-slate-200 font-mono">{report.relocated}</span>
            <span>In update area</span><span className="text-slate-200 font-mono">{report.inUpdateArea}</span>
            <span>Other tables</span><span className="text-slate-200 font-mono">{def.arrays?.length ?? 0}</span>
            <span>Single values</span><span className="text-slate-200 font-mono">{def.constants?.length ?? 0}</span>
            <span>Switches</span><span className="text-slate-200 font-mono">{def.flags?.length ?? 0}</span>
            <span>Not understood</span><span className={`font-mono ${report.unknowns.length ? 'text-red-300' : 'text-slate-200'}`}>{report.unknowns.length}</span>
          </div>
          <div className="space-y-2 pt-1">
            {downloads.map(d => (
              <button
                key={d.label}
                disabled={!!d.disabled}
                title={d.disabled || undefined}
                onClick={() => downloadFile(d.file, d.make(), d.type)}
                className={`w-full py-2.5 rounded-xl text-[10px] font-black uppercase border transition-all ${d.disabled
                  ? 'bg-slate-800/40 text-slate-500 border-slate-700 cursor-not-allowed'
                  : 'bg-purple-600/20 text-purple-200 border-purple-500/40 hover:bg-purple-600/30'}`}
              >
                Download {d.label}{d.disabled ? ` (${d.disabled})` : ''}
              </button>
            ))}
            <p className="text-[10px] text-slate-500 leading-relaxed">
              TunerPro and RomRaider cannot read the axis code of the M3.x maps, so their axes are fixed values from this file.
              Generate again after changing breakpoints. The TunerPro XDF carries the checksums, so TunerPro corrects them
              when it saves the bin; for other tools, save the ROM through BROtronic.
            </p>
          </div>
        </div>
      </div>

      {(report.unknowns.length > 0 || report.warnings.length > 0) && (
        <div className="bg-slate-900 border border-amber-500/30 rounded-2xl p-4 shrink-0 space-y-1">
          <div className="text-[10px] font-black text-amber-400 uppercase tracking-widest mb-1">Not understood / warnings</div>
          {report.unknowns.map(u => (
            <div key={u.no} className="text-[11px] text-slate-300 font-mono">Entry {u.no} at {hex4(u.entryAddr)} -&gt; {hex4(u.pointer)}: <span className="font-sans text-slate-400">{u.reason}</span></div>
          ))}
          {report.warnings.map((w, i) => <div key={i} className="text-[11px] text-amber-200">{w}</div>)}
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl flex flex-col min-h-[300px] flex-1">
        <div className="flex items-center justify-between p-3 border-b border-slate-800">
          <div className="text-[10px] font-black text-purple-400 uppercase tracking-widest">Maps in this file ({shown.length})</div>
          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Filter by name, number or address"
            className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-[11px] text-slate-200 w-64 outline-none focus:border-purple-500/50"
          />
        </div>
        <div className="overflow-auto flex-1">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-slate-900 text-slate-500 text-[9px] uppercase tracking-widest">
              <tr>
                <th className="text-left px-3 py-2">#</th>
                <th className="text-left px-3 py-2">Name</th>
                <th className="text-left px-3 py-2">Kind</th>
                <th className="text-left px-3 py-2">Size</th>
                <th className="text-left px-3 py-2">Data</th>
                <th className="text-left px-3 py-2">Proof</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(m => (
                <tr key={m.index.number} className={`border-t border-slate-800/60 ${m.used === false ? 'opacity-60' : ''}`}>
                  <td className="px-3 py-1.5 font-mono text-slate-500">{m.index.number}</td>
                  <td className="px-3 py-1.5 text-slate-200">
                    {m.name}
                    {m.used === false && <span className="ml-2 text-[9px] font-black uppercase text-slate-400 border border-slate-600 rounded px-1">not used</span>}
                  </td>
                  <td className="px-3 py-1.5 text-slate-400">{KIND_LABEL[m.kind]}</td>
                  <td className="px-3 py-1.5 font-mono text-slate-400">{m.data ? (m.data.cols > 1 ? `${m.data.rows} x ${m.data.cols}` : `${m.data.rows}`) : '-'}</td>
                  <td className="px-3 py-1.5 font-mono text-slate-400">{m.data?.address ?? m.header_address ?? m.pointer}</td>
                  <td className="px-3 py-1.5 space-x-1 whitespace-nowrap">
                    <ProofBadge proof={m.proof.structure} what="layout" sources={def.sources} label={`layout: ${m.proof.structure.level}`} />
                    <ProofBadge proof={m.proof.meaning} what="meaning" sources={def.sources} label={`meaning: ${m.proof.meaning.level}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default DefinitionManager;
