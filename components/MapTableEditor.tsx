import React, { useState } from 'react';
import type { DecodedAxis, DecodedMap, Proof, ProofLevel, ScalingInfo } from '../src/maps';
import { physicalToRaw } from '../src/maps';

const LEVEL_STYLE: Record<ProofLevel, string> = {
  'unproven': 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  'disasm-confirmed': 'bg-sky-500/15 text-sky-300 border-sky-500/40',
  'sim-confirmed': 'bg-violet-500/15 text-violet-300 border-violet-500/40',
  'car-confirmed': 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
};

const LEVEL_TEXT: Record<ProofLevel, string> = {
  'unproven': 'not proven: someone says so, nobody has shown it in the program yet',
  'disasm-confirmed': 'shown by reading the DME program',
  'sim-confirmed': 'shown in the DME simulator',
  'car-confirmed': 'shown on a running car or bench DME',
};

/**
 * Proof badge: the level is always visible, evidence on hover (title) and on
 * click (panel). `what` says what the proof is about ("value scaling", "layout" ...).
 */
export const ProofBadge: React.FC<{ proof: Proof | null | undefined; what: string; sources?: Record<string, string>; label?: string; className?: string }> = ({ proof, what, sources, label, className }) => {
  const [open, setOpen] = useState(false);
  const level: ProofLevel = proof?.level ?? 'unproven';
  const ev = proof?.evidence ?? [];
  const lines = ev.map(e => `${e.source}${e.ref ? ` ${e.ref}` : ''}${e.note ? `: ${e.note}` : ''}`);
  const title = `${what}: ${level} (${LEVEL_TEXT[level]})${lines.length ? '\n' + lines.join('\n') : '\nno evidence listed'}${proof?.conflicts?.length ? '\nConflicts: ' + proof.conflicts.join('; ') : ''}`;
  return (
    <span className="relative inline-block align-middle">
      <button
        type="button"
        title={title}
        onClick={e => { e.stopPropagation(); setOpen(o => !o); }}
        className={`text-[8px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap normal-case tracking-normal ${className ?? LEVEL_STYLE[level]}`}
      >
        {label ?? `${what}: ${level}`}
      </button>
      {open && (
        <div className="absolute z-[200] left-0 top-full mt-1 w-80 p-3 rounded-lg bg-slate-900 border border-slate-700 shadow-2xl text-[10px] text-slate-300 normal-case tracking-normal font-normal text-left" onClick={e => e.stopPropagation()}>
          <div className="font-bold text-slate-100 mb-1">{what}: {level}</div>
          <div className="text-slate-400 mb-2">{LEVEL_TEXT[level]}</div>
          {ev.length === 0 && <div className="italic text-slate-500">No evidence listed.</div>}
          <ul className="space-y-1">
            {ev.map((e, i) => (
              <li key={i}>
                <span className="font-mono text-slate-200">{e.source}</span>
                {sources?.[e.source] && <span className="text-slate-500"> ({sources[e.source]})</span>}
                {e.ref && <span> {e.ref}</span>}
                {e.note && <div className="text-slate-400 pl-2">{e.note}</div>}
              </li>
            ))}
          </ul>
          {proof?.conflicts?.length ? <div className="mt-2 text-amber-300">Conflicts: {proof.conflicts.join('; ')}</div> : null}
          <button type="button" className="mt-2 text-slate-500 underline" onClick={() => setOpen(false)}>close</button>
        </div>
      )}
    </span>
  );
};

export const formatValue = (v: number, s: ScalingInfo | null) => {
  if (!Number.isFinite(v)) return '-';
  const d = s ? s.decimals : 0;
  return v.toFixed(Math.min(4, Math.max(0, d)));
};

/** Axis caption: input, units and the proof of input meaning and scaling. */
export const AxisLabel: React.FC<{ axis: DecodedAxis; role: string; sources?: Record<string, string> }> = ({ axis, role, sources }) => (
  <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
    <span className="font-bold text-slate-200">{role}: {axis.inputName}</span>
    <span className="font-mono text-slate-500">(RAM 0x{axis.input}{axis.scaling?.units ? `, ${axis.scaling.units}` : ', raw'})</span>
    <ProofBadge proof={axis.inputProof} what="input" sources={sources} />
    {axis.scaling && <ProofBadge proof={axis.scaling.proof} what="axis scaling" sources={sources} />}
    <span className="text-slate-600">breakpoints from the header of map {axis.ownerMap} (0x{axis.headerAddr.toString(16).toUpperCase()})</span>
  </div>
);

export const axisValue = (a: DecodedAxis, i: number, raw: boolean) =>
  raw || !a.scaled ? String(a.raw[i]) : formatValue(a.scaled[i], a.scaling);

interface MapTableEditorProps {
  map: DecodedMap;
  sources?: Record<string, string>;
  /** Show raw numbers instead of scaled values. */
  showRaw: boolean;
  /** Writes one cell (raw value); returns null, or the reason it was refused. */
  onWriteCell: (r: number, c: number, raw: number) => string | null;
}

/**
 * Map table: rows follow the first header axis, columns the second (the
 * DME's cell order, MULUB at 0x34CC). Values carry their scaling's proof
 * badge; edits go through src/edit (protected areas, edit log, checksum on save).
 */
const MapTableEditor: React.FC<MapTableEditorProps> = ({ map, sources, showRaw, onWriteCell }) => {
  const [editing, setEditing] = useState<{ r: number; c: number; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rowAxis = map.axes[0];
  const colAxis = map.axes[1];
  const useRaw = showRaw || !map.scaled;
  const shown = (k: number) => (useRaw ? String(map.raw[k]) : formatValue(map.scaled![k], map.scaling));
  const min = Math.min(...map.raw);
  const max = Math.max(...map.raw);

  const color = (raw: number) => {
    if (max === min) return 'bg-slate-800/40';
    const p = (raw - min) / (max - min);
    if (p < 0.25) return 'bg-blue-900/40 text-blue-100';
    if (p < 0.5) return 'bg-green-900/40 text-green-100';
    if (p < 0.75) return 'bg-orange-900/40 text-orange-100';
    return 'bg-red-900/40 text-red-100';
  };

  const commit = () => {
    if (!editing) return;
    const { r, c, text } = editing;
    setEditing(null);
    const n = parseFloat(text.replace(',', '.'));
    if (!Number.isFinite(n)) return setError('not a number');
    const raw = useRaw ? Math.round(n) : physicalToRaw(map, n);
    if (raw === null) return setError('this value is outside what the map can store');
    if (raw === map.raw[r * map.cols + c]) return setError(null);
    setError(onWriteCell(r, c, raw));
  };

  const cell = (r: number, c: number) => {
    const k = r * map.cols + c;
    const isEditing = editing !== null && editing.r === r && editing.c === c;
    return (
      <td key={c} className={`p-0 border-b border-r border-slate-800/50 text-center ${color(map.raw[k])}`}>
        {isEditing ? (
          <input
            autoFocus
            className="w-full p-2 bg-blue-600 text-white text-center focus:outline-none"
            value={editing.text}
            onChange={e => setEditing({ r, c, text: e.target.value })}
            onBlur={commit}
            onKeyDown={e => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(null);
            }}
          />
        ) : (
          <button
            type="button"
            className="w-full p-2 hover:ring-1 hover:ring-blue-400"
            title={`raw ${map.raw[k]} at 0x${(map.dataAddr! + k).toString(16).toUpperCase()}`}
            onClick={() => setEditing({ r, c, text: shown(k) })}
          >
            {shown(k)}
          </button>
        )}
      </td>
    );
  };

  return (
    <div className="relative bg-slate-950 border border-slate-800 rounded-xl shadow-2xl flex flex-col h-full min-h-[300px]">
      <div className="p-2 border-b border-slate-800 space-y-1">
        {rowAxis && <AxisLabel axis={rowAxis} role="Rows" sources={sources} />}
        {colAxis && <AxisLabel axis={colAxis} role="Columns" sources={sources} />}
        <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
          <span className="font-bold text-slate-200">Values:</span>
          <span className="font-mono">{useRaw ? 'raw numbers' : `${map.scaling!.units || 'no unit'} = ${map.scaling!.equation}`}</span>
          {map.scaling ? <ProofBadge proof={map.scaling.proof} what="value scaling" sources={sources} /> : <span className="text-amber-300">no scaling known: raw numbers</span>}
        </div>
      </div>
      <div className="overflow-auto flex-1">
        <table className="w-full text-[11px] mono border-separate border-spacing-0">
          <thead className="sticky top-0 z-20">
            <tr>
              <th className="p-2 bg-slate-900 border-b border-r border-slate-700 text-slate-500 text-[9px] sticky left-0 z-30">
                {rowAxis ? rowAxis.inputName : 'cell'}
                {colAxis ? ` \\ ${colAxis.inputName}` : ''}
              </th>
              {colAxis ? (
                colAxis.raw.map((_, c) => (
                  <th key={c} className="p-2 bg-slate-900 border-b border-r border-slate-700 text-blue-400 font-bold min-w-[64px]">
                    {axisValue(colAxis, c, showRaw)}
                  </th>
                ))
              ) : (
                <th className="p-2 bg-slate-900 border-b border-slate-700 text-blue-400 font-bold min-w-[96px]">
                  {useRaw ? 'raw' : map.scaling!.units || 'value'}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: map.rows }, (_, r) => (
              <tr key={r}>
                <td className="p-2 bg-slate-900 border-r border-b border-slate-800 text-slate-400 font-bold text-center sticky left-0 z-10">
                  {rowAxis ? axisValue(rowAxis, r, showRaw) : r}
                </td>
                {Array.from({ length: map.cols }, (_, c) => cell(r, c))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="p-2 bg-slate-900 border-t border-slate-800 flex justify-between text-[9px] text-slate-500 uppercase tracking-widest font-bold">
        <span>Raw min {min} / max {max}</span>
        {error ? <span className="text-red-400 normal-case tracking-normal">Not written: {error}</span> : <span>Click a cell to change it</span>}
        <span>Map {map.no}</span>
      </div>
    </div>
  );
};

export default MapTableEditor;
