/**
 * The temperatures checked on a car were not read from the car's temperature
 * cells: the recording holds the raw sensor reading, and the stock sensor
 * table (map 3, sensor reading -> temperature cell) turned it into the count.
 * With another sensor table the same reading gives another count, so the
 * checked points say nothing about that file.
 */
import type { Definition, DefHeaderAxis, DefMap } from './definition';
import { KNOWLEDGE } from '../defgen/knowledge';

/** Index number of the sensor table on 413/623. */
export const SENSOR_TABLE_MAP = 3;

const bytesOf = (d: Definition): string | null => {
  const m: DefMap | undefined = d.maps.find(x => x.index.number === SENSOR_TABLE_MAP);
  const axis = m?.axes.find((a): a is DefHeaderAxis => a.source === 'header');
  if (!m?.data?.stock_raw || !axis?.stock_raw) return null;
  return [axis.input, axis.stock_raw, m.data.stock_raw].join('|').replace(/\s+/g, ' ').toUpperCase();
};

/**
 * True when the ROM behind `def` (generated from it) has the sensor table of
 * the stock chip, or when there is no knowledge file to compare with.
 */
export function sensorTableIsStock(def: Definition): boolean {
  const stock = KNOWLEDGE.find(k => k.version.bosch_sw === def.version.bosch_sw && k.version.bosch_hw === def.version.bosch_hw);
  if (!stock) return true;
  const want = bytesOf(stock);
  return want !== null && want === bytesOf(def);
}
