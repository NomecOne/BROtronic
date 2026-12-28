import { DOMParser } from '@xmldom/xmldom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import MapTableEditor, { axisValueText, panelPlace } from '../components/MapTableEditor';
import { ConstantPanel } from '../components/SingleValuePanel';
import { exportJson, exportRomRaider, exportXdf, generateDefinition } from '../src/defgen';
import { DecodedMap, decodeMaps, Definition, loadMaps, NOT_ON_CAR, scalingInfo, OTHER_SENSOR_TABLE, sensorTableIsStock, storedValue, typedNumber, valueProof, writeCellPhysical } from '../src/maps';
import { analyseRom } from '../src/rom';
import { readCommittedRom } from './helpers/fixtures';

const STOCK_623 = 'b7ae88a5f388c076ac35a0f36fec5be4e1d27701';
const rom = readCommittedRom(STOCK_623);
const analysis = analyseRom(rom);
const gen = generateDefinition(rom, analysis);
if (!gen.ok) throw new Error(gen.reason);
const def = gen.definition;
const loaded = loadMaps(rom, analysis);
if (!loaded.ok) throw new Error(loaded.reason);
const set = loaded.set;
const temperature = scalingInfo(def, 'temperature_c')!;

/** The published definition with one change, decoded from the stock ROM. */
function changed(edit: (d: Definition) => void) {
  const d = JSON.parse(JSON.stringify(def)) as Definition;
  edit(d);
  return { def: d, set: decodeMaps(rom, analysis, d)! };
}
/** The value as format 0.4 ties it to the intake-air sensor; the shipped file may be older. */
const linkSubstitute = (d: Definition) => {
  Object.assign(d.constants!.find(c => c.id === 'iat_fault_substitute')!, { scaling: 'temperature_c', input: 'D3' });
};
/** The value as a 0.3 file could only give it: scaling without a sensor. */
const scaleSubstitute = (d: Definition) => {
  const c = d.constants!.find(x => x.id === 'iat_fault_substitute')!;
  c.scaling = 'temperature_c';
  delete c.input;
};
/** No published map stores a temperature yet: map 1 (data 0 0 4 4 2) is given the scaling here. */
const asTemperature = () => changed(d => { d.maps.find(m => m.index.number === 1)!.scaling = 'temperature_c'; });

const table = (map: DecodedMap, showRaw = false) =>
  renderToStaticMarkup(createElement(MapTableEditor, { map, showRaw, onWriteCell: () => null }));
const count = (s: string, part: string) => s.split(part).length - 1;

describe('values proven at single points', () => {
  it('only the measured raw values of the right input are car-confirmed', () => {
    const car = (input?: string) => Array.from({ length: 256 }, (_, r) => r).filter(r => valueProof(temperature, r, input)!.onCar);
    expect(car('D3')).toEqual([82]);
    expect(car('D7')).toEqual([158, 161]);
    expect(car(undefined)).toEqual([]);
    expect(car('D0')).toEqual([]);
    expect(valueProof(temperature, 159, 'D7')!.proof.level).toBe('unproven');
    expect(temperature.proof.level).toBe('unproven');
  });

  it('a range without input holds for every value, and its ends count', () => {
    const s = { ...temperature, provenRanges: [{ from: 10, to: 12, proof: { level: 'car-confirmed' as const } }] };
    expect([9, 10, 11, 12, 13].map(r => valueProof(s, r)!.onCar)).toEqual([false, true, true, true, false]);
  });

  it('a range proven in the simulator only is not a car value', () => {
    const s = { ...temperature, provenRanges: [{ from: 10, to: 10, proof: { level: 'sim-confirmed' as const } }] };
    expect(valueProof(s, 10)).toMatchObject({ onCar: false, proof: { level: 'sim-confirmed' } });
  });

  it('of all stock 623 axes one breakpoint is a measured point: coolant raw 161 of map 83', () => {
    const hits = set.maps.filter(m => m.header).flatMap(m => m.axes.flatMap(a => a.raw.filter(r => valueProof(a.scaling, r, a.input)?.onCar).map(r => [m.no, a.input, r])));
    expect(hits).toEqual([[83, 'D7', 161]]);
  });
});

describe('map table', () => {
  it('map 83 shows C and raw for every breakpoint, one car badge, all others marked', () => {
    const m = set.byNo.get(83)!;
    const html = table(m);
    expect(count(html, 'data-testid="scaled-value"')).toBe(8);
    expect(html).toContain('72.75 C <span class="font-normal text-slate-400">raw 161</span>');
    expect(html).toContain('-9.75 C <span class="font-normal text-slate-400">raw 51</span>');
    expect(count(html, '>car-confirmed</button>')).toBe(1);
    expect(count(html, NOT_ON_CAR)).toBe(7);
    expect(html).toContain('The formula as a whole is unproven. Checked on a car only at raw 158 and raw 161.');
  });

  it('raw numbers mode shows the counts alone', () => {
    const html = table(set.byNo.get(83)!, true);
    expect(html).toContain('>161</td>');
    expect(html).not.toContain(NOT_ON_CAR);
  });

  it('the chart tooltip text names raw count and mark', () => {
    const a = set.byNo.get(83)!.axes[0];
    expect(axisValueText(a, a.raw.indexOf(161), false)).toBe('72.75 C (raw 161, car-confirmed)');
    expect(axisValueText(a, 0, false)).toBe(`-9.75 C (raw 51, ${NOT_ON_CAR})`);
    expect(axisValueText(a, 0, true)).toBe('51');
  });

  it('a scaling without proven ranges shows as before', () => {
    const plain = changed(d => { delete d.scalings.temperature_c.proven_ranges; });
    const html = table(plain.set.byNo.get(83)!);
    expect(html).toContain('>72.75</td>');
    expect(html).not.toContain('scaled-value');
    expect(html).not.toContain(NOT_ON_CAR);
    const rpm = table(set.byNo.get(95)!);
    expect(rpm).not.toContain('scaled-value');
  });
});

describe('typing a temperature', () => {
  it('writes the nearest raw count and tells the value it stands for', () => {
    const m = asTemperature().set.byNo.get(1)!;
    expect(storedValue(m, 12)).toEqual({ raw: 80, value: 12, rounded: false });
    expect(storedValue(m, 12.2)).toEqual({ raw: 80, value: 12, rounded: true });
    expect(storedValue(m, 12.5)).toEqual({ raw: 81, value: 12.75, rounded: true });
    expect(storedValue(m, 144)).toBeNull();
    const w = writeCellPhysical(rom, m, 2, 0, 12.2);
    if (!w.ok) throw new Error(w.reason);
    expect(w.raw).toBe(80);
    expect(w.data[m.dataAddr! + 2]).toBe(80);
  });

  it('every raw count survives the way to C and back', () => {
    const m = asTemperature().set.byNo.get(1)!;
    for (let r = 0; r <= 255; r++) expect(storedValue(m, r * 0.75 - 48)).toEqual({ raw: r, value: r * 0.75 - 48, rounded: false });
  });

  it('cells show C, raw and the mark; a cell has no input, so no car badge', () => {
    const { set: s } = changed(d => {
      d.maps.find(m => m.index.number === 1)!.scaling = 'temperature_c';
      d.scalings.temperature_c.proven_ranges!.forEach(r => { r.from = 4; r.to = 4; });
    });
    const html = table(s.byNo.get(1)!);
    expect(html).toContain('-45.00 <span class="opacity-70">raw 4</span>');
    expect(html).not.toContain('>car-confirmed<');
  });
});

describe('single values', () => {
  const panel = (d: ReturnType<typeof changed>) =>
    renderToStaticMarkup(createElement(ConstantPanel, { item: d.set.constants.find(c => c.id === 'iat_fault_substitute')!, sources: {} }));

  it('without a sensor: C with raw count and mark, never a car value', () => {
    const html = panel(changed(d => {
      scaleSubstitute(d);
      d.scalings.temperature_c.proven_ranges!.forEach(r => { r.from = 144; r.to = 144; });
    }));
    expect(html).toContain('60.00 C <span class="font-normal text-slate-400">raw 144</span>');
    expect(html).toContain(NOT_ON_CAR);
    expect(html).not.toContain('car-confirmed');
    expect(html).not.toContain('>Sensor<');
  });

  it('with its sensor: names it, and only a point of that sensor counts', () => {
    const at = (input: string) => panel(changed(d => {
      linkSubstitute(d);
      Object.assign(d.scalings.temperature_c.proven_ranges![0], { from: 144, to: 144, input });
    }));
    expect(at('D3')).toContain('intake air temperature');
    expect(at('D3')).toContain('>car-confirmed</button>');
    expect(at('D3')).not.toContain(NOT_ON_CAR);
    expect(at('D7')).not.toContain('>car-confirmed</button>');
    expect(at('D7')).toContain(NOT_ON_CAR);
  });

  it('a difference of two temperatures: tied to a sensor, no measured point, still shown with its mark', () => {
    const html = panel(changed(d => {
      d.scalings.temperature_diff_c = { equation: 'x * 0.75', units: 'C (difference)', decimals: 2, proof: { level: 'unproven' } };
      Object.assign(d.constants!.find(c => c.id === 'iat_fault_substitute')!, { scaling: 'temperature_diff_c', input: 'D7', element: 'u8' });
    }));
    expect(html).toContain('108.00 C (difference) <span class="font-normal text-slate-400">raw 144</span>');
    expect(html).toContain('Not checked on a car at any value here.');
    expect(html).toContain(NOT_ON_CAR);
  });

  it('shows C with raw count and mark once the definition ties the value to the temperature scaling', () => {
    const html = panel(changed(linkSubstitute));
    expect(html).toContain('Checked on a car only at raw 82.');
    expect(html).toContain('60.00 C <span class="font-normal text-slate-400">raw 144</span>');
    expect(html).toContain(NOT_ON_CAR);
    expect(html).not.toContain('car-confirmed');
  });

  it('an unproven scaling without ranges stays raw', () => {
    const html = panel(changed(d => {
      scaleSubstitute(d);
      delete d.scalings.temperature_c.proven_ranges;
    }));
    expect(html).toContain('no proven scaling (unproven): shown raw');
    expect(html).not.toContain('60.00');
  });
});

/** The published items of format 0.4, once the shipped knowledge file has them; nothing to check on an older one. */
describe('single values tied to a sensor in the shipped file', () => {
  const linked = set.constants.filter(c => c.input);
  it.skipIf(linked.length === 0)('all are shown in C with raw count, sensor and mark, none as checked on a car', () => {
    expect(linked.length).toBeGreaterThan(0);
    for (const item of linked) {
      const html = renderToStaticMarkup(createElement(ConstantPanel, { item, sources: {} }));
      expect(html, item.id).toContain(`raw ${item.raw}</span>`);
      expect(html, item.id).toContain(NOT_ON_CAR);
      expect(html, item.id).toContain(item.input === 'D3' ? 'intake air temperature' : 'coolant temperature');
      expect(html, item.id).not.toContain('>car-confirmed</button>');
    }
  });
});

describe('another sensor table than the stock chip', () => {
  const map3 = set.byNo.get(3)!;
  /** The stock ROM with one byte of map 3 changed, as a tune for another sensor would have it. */
  const load = (at: number) => {
    const data = rom.slice();
    data[at] ^= 1;
    const a = analyseRom(data);
    const g = generateDefinition(data, a);
    if (!g.ok) throw new Error(g.reason);
    return { data, def: g.definition, set: decodeMaps(data, a, g.definition)! };
  };

  it('is noticed in a data byte and in a breakpoint, and only there', () => {
    expect(sensorTableIsStock(def)).toBe(true);
    expect(sensorTableIsStock(load(map3.dataAddr! + 4).def)).toBe(false);
    expect(sensorTableIsStock(load(map3.header!.start + 6).def)).toBe(false);
    expect(sensorTableIsStock(load(set.byNo.get(1)!.dataAddr!).def)).toBe(true);
  });

  it('no value is shown as checked on a car, every one keeps raw count and mark', () => {
    const f = load(map3.dataAddr! + 4);
    const html = table(f.set.byNo.get(83)!);
    expect(count(html, 'data-testid="scaled-value"')).toBe(8);
    expect(count(html, NOT_ON_CAR)).toBe(8);
    expect(html).not.toContain('>car-confirmed</button>');
    expect(html).toContain(OTHER_SENSOR_TABLE);
    expect(html).not.toContain('Checked on a car only');
  });

  it('the downloads say so as well', () => {
    const f = load(map3.dataAddr! + 4);
    for (const text of [exportXdf(f.def, f.data), exportRomRaider(f.def, f.data)]) {
      expect(text).toContain(OTHER_SENSOR_TABLE);
      expect(text).not.toContain('and was checked only at');
      expect(text).not.toContain('checked on a car only at');
      expect(text).not.toContain('labels checked on a car');
    }
    const json = JSON.parse(exportJson(f.def)) as Definition;
    expect(json.scalings.temperature_c.proven_ranges).toBeUndefined();
    expect(json.scalings.temperature_c.description).toContain(OTHER_SENSOR_TABLE);
    expect((JSON.parse(exportJson(def)) as Definition).scalings.temperature_c.proven_ranges).toHaveLength(3);
  });
});

describe('evidence panel', () => {
  const at = (left: number, top: number) => ({ left, top, bottom: top + 16 });
  it('stays inside the window', () => {
    const view = { width: 1000, height: 700 };
    expect(panelPlace(at(100, 100), view)).toMatchObject({ left: 100, width: 360, top: 120 });
    expect(panelPlace(at(980, 100), view)).toMatchObject({ left: 632 });
    const low = panelPlace(at(100, 650), view);
    expect(low.top).toBeUndefined();
    expect(low.bottom).toBe(54);
    expect(low.maxHeight).toBeLessThanOrEqual(650);
  });
  it('lies along the bottom of a phone', () => {
    expect(panelPlace(at(300, 40), { width: 375, height: 800 })).toEqual({ left: 8, right: 8, bottom: 8, maxHeight: 480 });
  });
});

describe('typed numbers', () => {
  it('takes a decimal point or comma, refuses everything else', () => {
    expect(['12', ' 12.5 ', '12,5', '-9.75', '+3', '.5', '7.'].map(typedNumber)).toEqual([12, 12.5, 12.5, -9.75, 3, 0.5, 7]);
    for (const t of ['12abc', '1.234,5', '1,234.5', '1 2', '1e3', '0x10', '', '-', ',', 'Infinity', '--1']) expect(typedNumber(t), t).toBeNull();
  });
});

describe('downloads', () => {
  const doc = (s: string) => new DOMParser().parseFromString(s, 'text/xml');
  const cases = [['XDF', exportXdf, 'XDFTABLE'], ['RomRaider', exportRomRaider, 'table']] as const;
  for (const [name, write, tag] of cases) {
    it(`${name}: file and table descriptions name the measured and the unproven labels`, () => {
      const text = write(def, rom);
      const head = text.slice(0, text.indexOf(`<${tag}`));
      expect(head).toContain('the formula is unproven as a whole and was checked only at raw 82 = 13.5 C (intake air temperature, car-confirmed); raw 158 = 70.5 C (coolant temperature, car-confirmed); raw 161 = 72.75 C (coolant temperature, car-confirmed)');
      expect(head).toContain(NOT_ON_CAR);
      const t = Array.from(doc(text).getElementsByTagName(tag)).find(x => (x.getAttribute('name') ?? x.getElementsByTagName('title')[0]?.textContent ?? '').startsWith('#083 '))!;
      const desc = t.getElementsByTagName('description')[0].textContent!;
      expect(desc).toContain(`Row labels from the ${NOT_ON_CAR}: -9.75 (raw 51), 9.75 (raw 77), 16.5 (raw 86), 17.25 (raw 87), 33 (raw 108), 33.75 (raw 109), 80.25 (raw 171).`);
      expect(desc).toContain('Row labels checked on a car: 72.75 (raw 161).');
      expect(text).toContain('coolant temperature [C] (unproven: formula, checked on a car only at 72.75)');
      expect(text).toContain(`coolant temperature [C] (unproven: ${NOT_ON_CAR})`);
    });

    it(`${name}: without proven ranges the old wording stays`, () => {
      const text = write(changed(d => {
        delete d.scalings.temperature_c.proven_ranges;
        d.constants!.forEach(c => { delete c.input; });
      }).def, rom);
      expect(text).toContain('coolant temperature [C] (unproven)');
      expect(text).not.toContain(NOT_ON_CAR);
    });

    it(`${name}: a temperature value converts and names its state`, () => {
      const d = changed(linkSubstitute).def;
      const text = write(d, rom);
      expect(text).toContain(`Value in this file: 60 C (raw 144, ${NOT_ON_CAR}).`);
      expect(text).toContain('Sensor: intake air temperature.');
      expect(text).toContain(`unproven as a whole. Checked on a car only at raw 82. Every other value: ${NOT_ON_CAR}.`);
      expect(text).toContain('units'.concat(name === 'XDF' ? '>C (unproven: formula, see description)<' : '="C (unproven: formula, see description)"'));
    });
  }
});
