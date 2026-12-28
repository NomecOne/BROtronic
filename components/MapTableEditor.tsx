import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DecodedAxis, DecodedMap, Proof, ProofLevel, ScalingInfo } from '../src/maps';
import { axisValueNote, checkedOnlyAt, isMarked, NOT_ON_CAR, storedValue, typedNumber, valueNote, valueProof } from '../src/maps';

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

/** Where the evidence panel stands: beside its badge, or along the bottom of a narrow screen. */
export function panelPlace(badge: { left: number; top: number; bottom: number }, view: { width: number; height: number }): React.CSSProperties {
  const gap = 8;
  if (view.width < 640) return { left: gap, right: gap, bottom: gap, maxHeight: Math.round(view.height * 0.6) };
  const width = 360;
  const left = Math.max(gap, Math.min(badge.left, view.width - width - gap));
  const below = view.height - badge.bottom - 2 * gap;
  const above = badge.top - 2 * gap;
  return below >= 260 || below >= above
    ? { left, width, top: badge.bottom + 4, maxHeight: below }
    : { left, width, bottom: view.height - badge.top + 4, maxHeight: above };
}

/**
 * Evidence panel. It is drawn over the page, not inside the table: a table box
 * scrolls and would cut it off. Escape, a click beside it or "close" ends it.
 */
const EvidencePanel: React.FC<{ badge: DOMRect; label: string; onClose: () => void; children: React.ReactNode }> = ({ badge, label, onClose, children }) => {
  const close = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight });
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const resize = () => setView({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('keydown', key);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', resize);
      before?.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-[1000]" onClick={e => { e.stopPropagation(); onClose(); }}>
      <div
        role="dialog"
        aria-label={label}
        style={panelPlace(badge, view)}
        className="fixed flex flex-col rounded-lg bg-slate-900 border border-slate-600 shadow-2xl text-[13px] sm:text-[11px] leading-snug text-slate-300 font-normal text-left"
        onClick={e => e.stopPropagation()}
      >
        <div className="overflow-y-auto overscroll-contain p-3 break-words">{children}</div>
        <button ref={close} type="button" className="shrink-0 w-full px-3 py-2 border-t border-slate-700 text-slate-300 text-left underline" onClick={onClose}>close</button>
      </div>
    </div>,
    document.body,
  );
};

/**
 * Proof badge: the level is always visible, evidence on hover (title) and on
 * click (panel). `what` says what the proof is about ("value scaling", "layout" ...).
 */
export const ProofBadge: React.FC<{ proof: Proof | null | undefined; what: string; sources?: Record<string, string>; label?: string; note?: string; className?: string }> = ({ proof, what, sources, label, note, className }) => {
  const [open, setOpen] = useState<DOMRect | null>(null);
  const level: ProofLevel = proof?.level ?? 'unproven';
  const ev = proof?.evidence ?? [];
  const lines = ev.map(e => `${e.source}${e.ref ? ` ${e.ref}` : ''}${e.note ? `: ${e.note}` : ''}`);
  const title = `${what}: ${level} (${LEVEL_TEXT[level]})${lines.length ? '\n' + lines.join('\n') : '\nno evidence listed'}${proof?.conflicts?.length ? '\nConflicts: ' + proof.conflicts.join('; ') : ''}${note ? '\n' + note : ''}`;
  return (
    <span className="relative inline-block align-middle">
      <button
        type="button"
        title={title}
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        onClick={e => { e.stopPropagation(); setOpen(e.currentTarget.getBoundingClientRect()); }}
        className={`text-[8px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap normal-case tracking-normal ${className ?? LEVEL_STYLE[level]}`}
      >
        {label ?? `${what}: ${level}`}
      </button>
      {open && (
        <EvidencePanel badge={open} label={`${what}: ${level}`} onClose={() => setOpen(null)}>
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
          {note && <div className="mt-2 text-slate-400">{note}</div>}
        </EvidencePanel>
      )}
    </span>
  );
};

export const formatValue = (v: number, s: ScalingInfo | null) => {
  if (!Number.isFinite(v)) return '-';
  const d = s ? s.decimals : 0;
  return v.toFixed(Math.min(4, Math.max(0, d)));
};

/**
 * One value of a scaling proven at single points only: value with unit, raw
 * count, and either the proof badge of that point or the plain words that
 * only the formula speaks for it. `input` is the axis input, when known.
 */
export const ScaledValue: React.FC<{ scaling: ScalingInfo; raw: number; value: number; input?: string; sources?: Record<string, string> }> = ({ scaling, raw, value, input, sources }) => {
  const p = valueProof(scaling, raw, input)!;
  return (
    <span className="inline-flex flex-col items-center gap-0.5" data-testid="scaled-value">
      <span className="whitespace-nowrap">
        {formatValue(value, scaling)} {scaling.units} <span className="font-normal text-slate-400">raw {raw}</span>
      </span>
      {p.range && <ProofBadge proof={p.proof} what={`value at raw ${raw}`} label={p.proof.level} note={p.range.note} sources={sources} />}
      {!p.onCar && <span className="block max-w-[110px] text-[9px] leading-tight font-normal text-amber-300 normal-case">{NOT_ON_CAR}</span>}
    </span>
  );
};

/** Axis caption: input, units and the proof of input meaning and scaling. */
export const AxisLabel: React.FC<{ axis: DecodedAxis; role: string; sources?: Record<string, string> }> = ({ axis, role, sources }) => (
  <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
    <span className="font-bold text-slate-200">{role}: {axis.inputName}</span>
    <span className="font-mono text-slate-500">(RAM 0x{axis.input}{axis.scaling?.units ? `, ${axis.scaling.units}` : ', raw'})</span>
    <ProofBadge proof={axis.inputProof} what="input" sources={sources} />
    {axis.scaling && <ProofBadge proof={axis.scaling.proof} what="axis scaling" sources={sources} />}
    {isMarked(axis.scaling) && (
      <span className="basis-full text-amber-300">
        {axis.scaling.units} = {axis.scaling.equation}, x = raw count. The formula as a whole is {axis.scaling.proof.level}. {checkedOnlyAt(axis.scaling, axis.input)}
      </span>
    )}
    <span className="text-slate-600">breakpoints from the header of map {axis.ownerMap} (0x{axis.headerAddr.toString(16).toUpperCase()})</span>
  </div>
);

export const axisValue = (a: DecodedAxis, i: number, raw: boolean) =>
  raw || !a.scaled ? String(a.raw[i]) : formatValue(a.scaled[i], a.scaling);

/** One breakpoint as shown in a table head: plain text, or a marked value when the scaling is proven at points only. */
export const AxisValue: React.FC<{ axis: DecodedAxis; i: number; raw: boolean; sources?: Record<string, string> }> = ({ axis, i, raw, sources }) =>
  !raw && axis.scaled && isMarked(axis.scaling)
    ? <ScaledValue scaling={axis.scaling} raw={axis.raw[i]} value={axis.scaled[i]} input={axis.input} sources={sources} />
    : <>{axisValue(axis, i, raw)}</>;

/** One breakpoint as one line of text (chart tooltip). */
export const axisValueText = (a: DecodedAxis, i: number, raw: boolean) => {
  const note = raw ? '' : axisValueNote(a, i);
  return note ? `${axisValue(a, i, raw)} ${a.scaling!.units} (${note})` : axisValue(a, i, raw);
};

/** Cell content inside the edit button (no nested badge button there). */
const MarkedCell: React.FC<{ scaling: ScalingInfo; raw: number; text: string; input?: string }> = ({ scaling, raw, text, input }) => {
  const p = valueProof(scaling, raw, input)!;
  return (
    <>
      <span className="whitespace-nowrap">{text} <span className="opacity-70">raw {raw}</span></span>
      {p.range && <span className={`block w-fit mx-auto text-[8px] font-bold px-1.5 rounded border ${LEVEL_STYLE[p.proof.level]}`}>{p.proof.level}</span>}
      {!p.onCar && <span className="block text-[9px] leading-tight text-amber-300">{NOT_ON_CAR}</span>}
    </>
  );
};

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
  /** What the last typed value became, for scalings proven at points only. */
  const [stored, setStored] = useState<{ no: number; text: string } | null>(null);
  const rowAxis = map.axes[0];
  const colAxis = map.axes[1];
  const useRaw = showRaw || !map.scaled;
  const shown = (k: number) => (useRaw ? String(map.raw[k]) : formatValue(map.scaled![k], map.scaling));
  const marked = !useRaw && isMarked(map.scaling);
  /** "raw 80 = 12.00 C", with the note that the typed value was rounded. */
  const storedText = (typed: number) => {
    const s = storedValue(map, typed);
    if (!s) return 'outside what the map can store';
    return `raw ${s.raw} = ${formatValue(s.value, map.scaling)} ${map.scaling!.units}${s.rounded ? ' (rounded)' : ''}`;
  };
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
    setStored(null);
    const n = typedNumber(text);
    if (n === null) return setError(`"${text}" is not a number`);
    const raw = useRaw ? Math.round(n) : storedValue(map, n)?.raw ?? null;
    if (raw === null) return setError('this value is outside what the map can store');
    const refused = raw === map.raw[r * map.cols + c] ? null : onWriteCell(r, c, raw);
    setError(refused);
    if (marked && refused === null) setStored({ no: map.no, text: `Typed ${n} ${map.scaling!.units}, stored as ${storedText(n)}` });
  };

  const cell = (r: number, c: number) => {
    const k = r * map.cols + c;
    const isEditing = editing !== null && editing.r === r && editing.c === c;
    return (
      <td key={c} className={`p-0 border-b border-r border-slate-800/50 text-center ${color(map.raw[k])}`}>
        {isEditing ? (
          <>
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
          {marked && editing.text.trim() !== '' && (
            <div className="p-1 text-[9px] text-slate-200">{typedNumber(editing.text) === null ? 'not a number' : storedText(typedNumber(editing.text)!)}</div>
          )}
          </>
        ) : (
          <button
            type="button"
            className="w-full p-2 hover:ring-1 hover:ring-blue-400"
            title={`${marked ? valueNote(map.scaling, map.raw[k], map.input) : `raw ${map.raw[k]}`} at 0x${(map.dataAddr! + k).toString(16).toUpperCase()}`}
            onClick={() => setEditing({ r, c, text: shown(k) })}
          >
            {marked ? <MarkedCell scaling={map.scaling!} raw={map.raw[k]} text={shown(k)} input={map.input} /> : shown(k)}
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
          {marked && <span className="basis-full text-amber-300">x = raw count. The formula as a whole is {map.scaling!.proof.level}. {checkedOnlyAt(map.scaling, map.input)}</span>}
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
                    <AxisValue axis={colAxis} i={c} raw={showRaw} sources={sources} />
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
                <td className={`p-2 bg-slate-900 border-r border-b border-slate-800 text-slate-400 font-bold text-center sticky left-0 z-10`}>
                  {rowAxis ? <AxisValue axis={rowAxis} i={r} raw={showRaw} sources={sources} /> : r}
                </td>
                {Array.from({ length: map.cols }, (_, c) => cell(r, c))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="p-2 bg-slate-900 border-t border-slate-800 flex justify-between text-[9px] text-slate-500 uppercase tracking-widest font-bold">
        <span>Raw min {min} / max {max}</span>
        {error ? <span className="text-red-400 normal-case tracking-normal">Not written: {error}</span> : stored && stored.no === map.no ? <span className="text-slate-200 normal-case tracking-normal">{stored.text}</span> : <span>Click a cell to change it</span>}
        <span>Map {map.no}</span>
      </div>
    </div>
  );
};

export default MapTableEditor;
