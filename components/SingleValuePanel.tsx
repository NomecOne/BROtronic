import React from 'react';
import type { DecodedConstant, DecodedFlag } from '../src/maps';
import { checkedOnlyAt, isMarked } from '../src/maps';
import { formatValue, ProofBadge, ScaledValue } from './MapTableEditor';

const hex4 = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(4, '0');
const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex gap-3 text-[11px]">
    <div className="w-28 shrink-0 text-slate-500">{label}</div>
    <div className="min-w-0 text-slate-200 font-mono break-words">{children}</div>
  </div>
);

/** Notes of the definition: where the proof results of an item are written. */
export const NotesBlock: React.FC<{ notes: string }> = ({ notes }) =>
  notes ? (
    <div className="space-y-1">
      <div className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Notes</div>
      <p className="text-[11px] text-slate-300 whitespace-pre-wrap">{notes}</p>
    </div>
  ) : null;

const UpdateNote: React.FC = () => (
  <div className="text-[11px] px-3 py-2 rounded border border-amber-500/40 bg-amber-500/10 text-amber-200">
    This item sits in the OEM update area of this file.
  </div>
);

export const ConstantPanel: React.FC<{ item: DecodedConstant; sources: Record<string, string> }> = ({ item, sources }) => {
  const s = item.scaling;
  return (
    <div className="space-y-3 max-w-3xl">
      <div className="space-y-1">
        <div className="text-sm font-bold text-white">{item.name}</div>
        <div className="text-[10px] text-slate-500 font-mono">
          {hex4(item.address)}, {item.element} | single value | read only
        </div>
        <div className="flex flex-wrap gap-1">
          <ProofBadge proof={item.proof.structure} what="layout" sources={sources} />
          <ProofBadge proof={item.proof.meaning} what="meaning" sources={sources} />
          {s && <ProofBadge proof={s.proof} what="value scaling" sources={sources} />}
          {!item.used && (
            <ProofBadge proof={item.unusedEvidence} what="not used by this program" label="not used by this program" sources={sources} className="bg-slate-700/60 text-slate-200 border-slate-500" />
          )}
        </div>
      </div>
      {item.description && <p className="text-[11px] text-slate-400">{item.description}</p>}
      {item.inUpdateArea && <UpdateNote />}
      <div className="space-y-1 p-3 rounded bg-black/40 border border-slate-800">
        <Row label="Raw value">{item.raw} (0x{(item.raw & (item.element.includes('16') ? 0xffff : 0xff)).toString(16).toUpperCase().padStart(item.element.includes('16') ? 4 : 2, '0')})</Row>
        {item.inputName && <Row label="Sensor">{item.inputName} <span className="text-slate-500">(RAM 0x{item.input})</span></Row>}
        {isMarked(s) && item.scaled !== null ? (
          <Row label="Scaled value">
            <ScaledValue scaling={s} raw={item.raw} value={item.scaled} input={item.input} sources={sources} />
            <div className="text-slate-500">{s.units} = {s.equation}, x = raw count. The formula as a whole is {s.proof.level}. {checkedOnlyAt(s, item.input)}</div>
          </Row>
        ) : s && item.scaled !== null && item.scalingProven ? (
          <Row label="Scaled value">{formatValue(item.scaled, s)} {s.units} <span className="text-slate-500">({s.equation})</span></Row>
        ) : (
          <Row label="Scaled value">
            <span className="text-amber-300">
              {s ? `no proven scaling (${s.proof.level}): shown raw` : 'no scaling known: shown raw'}
            </span>
          </Row>
        )}
        {s && !isMarked(s) && !item.scalingProven && s.units && <Row label="Unit (unproven)">{s.units}</Row>}
      </div>
      <NotesBlock notes={item.notes} />
    </div>
  );
};

export const FlagPanel: React.FC<{ item: DecodedFlag; sources: Record<string, string> }> = ({ item, sources }) => (
  <div className="space-y-3 max-w-3xl">
    <div className="space-y-1">
      <div className="text-sm font-bold text-white">{item.name}</div>
      <div className="text-[10px] text-slate-500 font-mono">
        {hex4(item.address)}, mask 0x{hex2(item.mask)} | switch ({item.kind}) | read only
      </div>
      <div className="flex flex-wrap gap-1">
        <ProofBadge proof={item.proof.structure} what="layout" sources={sources} />
        <ProofBadge proof={item.proof.meaning} what="meaning" sources={sources} />
      </div>
    </div>
    {item.description && <p className="text-[11px] text-slate-400">{item.description}</p>}
    {item.inUpdateArea && <UpdateNote />}
    <div className="space-y-1 p-3 rounded bg-black/40 border border-slate-800">
      <Row label="State">{item.set ? 'set' : 'clear'}</Row>
      <Row label="Byte">0x{hex2(item.byte)}</Row>
      <Row label="Set means">{item.setMeans || 'not given'}</Row>
      <Row label="Clear means">{item.clearMeans || 'not given'}</Row>
      {item.port && <Row label="Port">{item.port}</Row>}
    </div>
    <NotesBlock notes={item.notes} />
  </div>
);
