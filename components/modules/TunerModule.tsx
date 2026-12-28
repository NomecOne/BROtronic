import React, { useMemo, useState } from 'react';
import { ROMFile } from '../../types';
import type { EditLogEntry } from '../../src/edit';
import { checkedOnlyAt, DecodedArray, DecodedMap, isMarked, loadMaps, NOT_ON_CAR, rangesFor, writeCellRaw } from '../../src/maps';
import Visualizer from '../Visualizer';
import { ConstantPanel, FlagPanel, NotesBlock } from '../SingleValuePanel';
import MapTableEditor, { AxisValue, axisValue, axisValueText, AxisLabel, formatValue, ProofBadge, ScaledValue } from '../MapTableEditor';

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

const KIND_LABEL: Record<DecodedMap['kind'], string> = {
  '2d': 'curve',
  '3d': 'table',
  'data_only': 'shares axis',
  'axis_only': 'axis only',
};

const hex4 = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(4, '0');

interface TunerModuleProps {
  rom: ROMFile;
  selectedMapId: string | null;
  setSelectedMapId: (id: string | null) => void;
  /** Stores bytes written through src/edit and their edit-log entries. */
  onCommitEdit: (data: Uint8Array, entries: EditLogEntry[]) => void;
}

/** Map browser and editor driven by the map engine (src/maps). */
const TunerModule: React.FC<TunerModuleProps> = ({ rom, selectedMapId, setSelectedMapId, onCommitEdit }) => {
  const [showRaw, setShowRaw] = useState(false);
  const [filter, setFilter] = useState('');
  const engine = useMemo(() => loadMaps(rom.data, rom.analysis), [rom.data, rom.analysis]);

  if (!engine.ok) {
    return (
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative z-10">
        <ActiveContextBar rom={rom} />
        <div className="flex-1 flex items-center justify-center p-12 text-center">
          <div className="max-w-lg space-y-4">
            <h3 className="text-xl font-black text-slate-300 uppercase tracking-widest italic">Map definitions not available yet</h3>
            <p className="text-slate-400 text-sm leading-relaxed">{engine.reason}</p>
            <p className="text-slate-500 text-xs">The file is loaded: identification, checksums and the hex editor work as usual.</p>
          </div>
        </div>
      </div>
    );
  }

  const set = engine.set;
  const sources = set.definition.sources;
  const selectedMap = selectedMapId?.startsWith('map:') ? set.byNo.get(Number(selectedMapId.slice(4))) : undefined;
  const selectedArray = selectedMapId?.startsWith('array:') ? set.arrays.find(a => a.id === selectedMapId.slice(6)) : undefined;
  const selectedConstant = selectedMapId?.startsWith('const:') ? set.constants.find(c => c.id === selectedMapId.slice(6)) : undefined;
  const selectedFlag = selectedMapId?.startsWith('flag:') ? set.flags.find(f => f.id === selectedMapId.slice(5)) : undefined;
  const q = filter.trim().toLowerCase();
  const match = (s: string) => !q || s.toLowerCase().includes(q);
  const maps = set.maps.filter(m => match(`${m.no} ${m.name} ${m.category} ${m.system} ${m.id}`));
  const categories = Array.from(new Set(maps.map(m => m.category))).sort();
  const constants = set.constants.filter(c => match(`${c.name} ${c.id} ${c.category} ${c.system} ${c.description}`));
  const constCategories = Array.from(new Set(constants.map(c => c.category))).sort();
  const flags = set.flags.filter(f => match(`${f.name} ${f.id} ${f.kind} ${f.description}`));

  const writeCell = (m: DecodedMap) => (r: number, c: number, raw: number): string | null => {
    const w = writeCellRaw(rom.data, m, r, c, raw);
    if (!w.ok) return w.reason;
    onCommitEdit(w.data, w.entries);
    return null;
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative z-10">
      <ActiveContextBar rom={rom} />
      <div className="flex-1 flex flex-col md:flex-row min-w-0 min-h-0 overflow-hidden">
        <aside className="w-full max-h-[35%] md:w-72 md:max-h-none bg-black/40 border-r border-slate-900/50 flex flex-col shrink-0">
          <div className="p-3 border-b border-slate-900/50 space-y-2">
            <div className="text-[10px] font-black text-slate-500 uppercase tracking-widest italic">
              {set.maps.length} maps from the table index at {hex4(set.descriptor.index)}
            </div>
            {set.updateAreaStart !== null && (
              <div className="text-[10px] text-amber-300">
                Factory-updated chip: the DME uses the update table. Maps marked UPDATE were moved into the update area.
              </div>
            )}
            <input
              value={filter}
              onChange={e => setFilter(e.target.value)}
              placeholder="Search maps, values, switches"
              className="w-full px-2 py-1 text-[11px] bg-slate-900 border border-slate-800 rounded text-slate-200"
            />
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-3">
            {categories.map(cat => (
              <div key={cat}>
                <div className="px-2 text-[9px] font-black text-slate-600 uppercase tracking-widest">{cat}</div>
                {maps.filter(m => m.category === cat).map(m => {
                  const id = `map:${m.no}`;
                  const active = selectedMapId === id;
                  return (
                    <button
                      key={id}
                      onClick={() => setSelectedMapId(id)}
                      title={`${m.name} (map ${m.no}, ${KIND_LABEL[m.kind]})`}
                      className={`w-full text-left px-2 py-1.5 text-[11px] rounded flex items-center justify-between gap-1 ${active ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-500/30' : 'text-slate-400 hover:bg-slate-900/50'} ${m.used ? '' : 'opacity-50 italic'}`}
                    >
                      <span className="truncate">{m.no}. {m.name}</span>
                      <span className="flex items-center gap-1 shrink-0">
                        {!m.used && <span className="text-[8px] px-1 rounded bg-slate-700 text-slate-300 not-italic">NOT USED</span>}
                        {m.inUpdateArea && <span className="text-[8px] px-1 rounded bg-amber-500/20 text-amber-300">UPDATE</span>}
                        <span className="text-[8px] font-mono px-1 rounded bg-slate-950 text-slate-500">{KIND_LABEL[m.kind]}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
            {set.arrays.length > 0 && (
              <div>
                <div className="px-2 text-[9px] font-black text-slate-600 uppercase tracking-widest">Tables outside the index (read only)</div>
                {set.arrays.filter(a => match(`${a.name} ${a.id} ${a.category}`)).map(a => {
                  const id = `array:${a.id}`;
                  return (
                    <button
                      key={id}
                      onClick={() => setSelectedMapId(id)}
                      className={`w-full text-left px-2 py-1.5 text-[11px] rounded truncate ${selectedMapId === id ? 'bg-cyan-500/20 text-cyan-100' : 'text-slate-400 hover:bg-slate-900/50'} ${a.used ? '' : 'opacity-50 italic'}`}
                    >
                      {a.name}{a.used ? '' : ' (not used)'}
                    </button>
                  );
                })}
              </div>
            )}
            {constants.length > 0 && (
              <div data-testid="group-single-values">
                <div className="px-2 text-[10px] font-black text-slate-400 uppercase tracking-widest">Single values ({constants.length})</div>
                {constCategories.map(cat => (
                  <div key={cat}>
                    <div className="px-2 text-[9px] font-black text-slate-600 uppercase tracking-widest">{cat}</div>
                    {constants.filter(c => c.category === cat).map(c => {
                      const id = `const:${c.id}`;
                      return (
                        <button
                          key={id}
                          onClick={() => setSelectedMapId(id)}
                          title={`${c.name} (${hex4(c.address)})`}
                          className={`w-full text-left px-2 py-1.5 text-[11px] rounded flex items-center justify-between gap-1 ${selectedMapId === id ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-500/30' : 'text-slate-400 hover:bg-slate-900/50'} ${c.used ? '' : 'opacity-50 italic'}`}
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="text-[8px] font-mono px-1 rounded bg-slate-950 text-slate-500 shrink-0">{c.raw}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
            {flags.length > 0 && (
              <div data-testid="group-switches">
                <div className="px-2 text-[10px] font-black text-slate-400 uppercase tracking-widest">Switches ({flags.length})</div>
                {flags.map(f => {
                  const id = `flag:${f.id}`;
                  return (
                    <button
                      key={id}
                      onClick={() => setSelectedMapId(id)}
                      title={`${f.name} (${hex4(f.address)}, mask 0x${f.mask.toString(16).toUpperCase()})`}
                      className={`w-full text-left px-2 py-1.5 text-[11px] rounded flex items-center justify-between gap-1 ${selectedMapId === id ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-500/30' : 'text-slate-400 hover:bg-slate-900/50'}`}
                    >
                      <span className="truncate">{f.name}</span>
                      <span className="text-[8px] font-mono px-1 rounded bg-slate-950 text-slate-500 shrink-0">{f.set ? 'set' : 'clear'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        <div className="flex-1 flex flex-col p-4 space-y-3 overflow-auto relative min-w-0">
          {selectedMap ? (
            <MapView map={selectedMap} sources={sources} showRaw={showRaw} setShowRaw={setShowRaw} onWriteCell={writeCell(selectedMap)} />
          ) : selectedArray ? (
            <ArrayView array={selectedArray} sources={sources} showRaw={showRaw} setShowRaw={setShowRaw} />
          ) : selectedConstant ? (
            <ConstantPanel item={selectedConstant} sources={sources} />
          ) : selectedFlag ? (
            <FlagPanel item={selectedFlag} sources={sources} />
          ) : (
            <div className="flex-1 flex items-center justify-center p-12 text-center">
              <div className="max-w-md space-y-3">
                <h3 className="text-xl font-black text-slate-400 uppercase tracking-widest italic">Pick a map, single value or switch</h3>
                <p className="text-slate-500 text-sm leading-relaxed">
                  Axes are read from each map's own header in this file. Every value shows how well its meaning is proven:
                  unproven, disasm-confirmed, sim-confirmed or car-confirmed.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/** Grey badge for items this program never reads; evidence on hover/click. */
const UnusedBadge: React.FC<{ proof: DecodedMap['unusedEvidence']; sources: Record<string, string> }> = ({ proof, sources }) => (
  <ProofBadge proof={proof} what="not used by this program" label="not used by this program" sources={sources} className="bg-slate-700/60 text-slate-200 border-slate-500" />
);

const MapHeader: React.FC<{ title: string; subtitle: string; children?: React.ReactNode; showRaw: boolean; setShowRaw: (b: boolean) => void }> = ({ title, subtitle, children, showRaw, setShowRaw }) => (
  <div className="flex items-start justify-between gap-4">
    <div className="space-y-1 min-w-0">
      <div className="text-sm font-bold text-white">{title}</div>
      <div className="text-[10px] text-slate-500 font-mono">{subtitle}</div>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
    <label className="flex items-center gap-1 text-[10px] text-slate-400 shrink-0">
      <input type="checkbox" checked={showRaw} onChange={e => setShowRaw(e.target.checked)} /> raw numbers
    </label>
  </div>
);

const MapView: React.FC<{
  map: DecodedMap;
  sources: Record<string, string>;
  showRaw: boolean;
  setShowRaw: (b: boolean) => void;
  onWriteCell: (r: number, c: number, raw: number) => string | null;
}> = ({ map, sources, showRaw, setShowRaw, onWriteCell }) => {
  const where = [
    `map ${map.no} (${KIND_LABEL[map.kind]})`,
    `index ${hex4(map.entryAddr)} -> ${hex4(map.pointer)}`,
    map.header ? `header ${hex4(map.header.start)}` : null,
    map.dataAddr !== null ? `data ${hex4(map.dataAddr)}, ${map.rows} x ${map.cols} ${map.element}` : 'no data of its own',
    map.lookupRoutines.length ? `read by ${map.lookupRoutines.join(', ')}` : null,
  ].filter(Boolean).join(' | ');
  const rowAxis = map.axes[0];
  const colAxis = map.axes[1];
  const values = showRaw || !map.scaled ? map.raw : map.scaled;
  // Chart along the first axis, one line per column.
  const chart = map.cols > 1
    ? Array.from({ length: map.cols }, (_, c) => Array.from({ length: map.rows }, (_, r) => values[r * map.cols + c]))
    : Array.from({ length: map.rows }, (_, r) => [values[r]]);
  const rowVals = rowAxis ? rowAxis.raw.map((_, i) => Number(axisValue(rowAxis, i, showRaw))) : [];
  return (
    <>
      <MapHeader title={map.name} subtitle={where} showRaw={showRaw} setShowRaw={setShowRaw}>
        <ProofBadge proof={map.proof.structure} what="layout" sources={sources} />
        <ProofBadge proof={map.proof.meaning} what="meaning" sources={sources} />
        {!map.used && <UnusedBadge proof={map.unusedEvidence} sources={sources} />}
        {map.kind === 'data_only' && !map.interpolated && <span className="text-[9px] text-slate-400">read cell by cell, no interpolation</span>}
      </MapHeader>
      {map.description && <p className="text-[11px] text-slate-400">{map.description}</p>}
      <NotesBlock notes={map.notes} />
      {map.warnings.map((w, i) => (
        <div key={i} className="text-[11px] px-3 py-2 rounded border border-amber-500/40 bg-amber-500/10 text-amber-200">{w}</div>
      ))}
      {map.kind === 'axis_only' ? (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-400">This entry is only an axis: the DME finds the position on it, then the maps marked "shares axis" read their values at that position.</p>
          <AxisLabel axis={rowAxis} role="Axis" sources={sources} />
          <div className="flex flex-wrap gap-1 font-mono text-[11px]">
            {rowAxis.raw.map((_, i) => (
              <span key={i} className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-blue-300"><AxisValue axis={rowAxis} i={i} raw={showRaw} sources={sources} /></span>
            ))}
          </div>
        </div>
      ) : (
        <>
          {rowAxis && (
            <div className="h-56 shrink-0 bg-black/40 rounded-2xl border border-slate-800/50 overflow-hidden">
              <Visualizer
                data={chart}
                xAxis={map.cols > 1 ? rowVals : []}
                yAxis={map.cols > 1 ? [] : rowVals}
                inputLabel={`${rowAxis.inputName}${rowAxis.scaling?.units && !showRaw ? ` (${rowAxis.scaling.units}, ${rowAxis.scaling.proof.level})` : ''}`}
                describeInput={!showRaw && isMarked(rowAxis.scaling) ? v => (rowVals.includes(v) ? axisValueText(rowAxis, rowVals.indexOf(v), false) : String(v)) : undefined}
                valueLabel={showRaw || !map.scaling ? 'raw' : `${map.scaling.units || 'value'} (${map.scaling.proof.level})`}
                seriesNames={colAxis ? colAxis.raw.map((_, i) => `${colAxis.inputName} ${axisValueText(colAxis, i, showRaw)}`) : undefined}
              />
            </div>
          )}
          {!showRaw && rowAxis && isMarked(rowAxis.scaling) && (
            <p className="text-[10px] text-amber-300">Chart axis, {rowAxis.inputName}: {checkedOnlyAt(rowAxis.scaling, rowAxis.input)}{rangesFor(rowAxis.scaling, rowAxis.input).length > 0 && ` Everything else on it: ${NOT_ON_CAR}.`}</p>
          )}
          {/* marked breakpoints need more height: the table then takes what it needs and the page scrolls */}
          <div className={`${!showRaw && map.axes.some(a => isMarked(a.scaling)) ? 'shrink-0' : 'flex-1 min-h-[300px]'} ${map.used ? "" : "opacity-60 grayscale"}`}>
            <MapTableEditor map={map} sources={sources} showRaw={showRaw} onWriteCell={onWriteCell} />
          </div>
        </>
      )}
    </>
  );
};

const ArrayView: React.FC<{ array: DecodedArray; sources: Record<string, string>; showRaw: boolean; setShowRaw: (b: boolean) => void }> = ({ array, sources, showRaw, setShowRaw }) => {
  const useRaw = showRaw || !array.scaled;
  return (
    <>
      <MapHeader
        title={array.name}
        subtitle={`${hex4(array.address)}, ${array.rows} x ${array.cols} ${array.element}${array.indexInputs.length ? ` | element picked by ${array.indexInputs.join(', ')}` : ''} | read only`}
        showRaw={showRaw}
        setShowRaw={setShowRaw}
      >
        <ProofBadge proof={array.proof.structure} what="layout" sources={sources} />
        <ProofBadge proof={array.proof.meaning} what="meaning" sources={sources} />
        {array.scaling && <ProofBadge proof={array.scaling.proof} what="value scaling" sources={sources} />}
        {!array.used && <UnusedBadge proof={array.unusedEvidence} sources={sources} />}
      </MapHeader>
      {array.description && <p className="text-[11px] text-slate-400">{array.description}</p>}
      <NotesBlock notes={array.notes} />
      {array.inUpdateArea && <div className="text-[11px] px-3 py-2 rounded border border-amber-500/40 bg-amber-500/10 text-amber-200">This table sits in the OEM update area.</div>}
      <div className="flex flex-wrap gap-1 font-mono text-[11px]">
        {array.raw.map((r, i) => (
          <span key={i} title={`element ${i}, raw ${r}`} className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-slate-200">
            {useRaw ? r : isMarked(array.scaling) ? <ScaledValue scaling={array.scaling} raw={r} value={array.scaled![i]} input={array.input} sources={sources} /> : formatValue(array.scaled![i], array.scaling)}
          </span>
        ))}
      </div>
    </>
  );
};

export default TunerModule;
