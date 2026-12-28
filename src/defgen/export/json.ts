import type { Definition } from '../../maps/definition';
import { OTHER_SENSOR_TABLE } from '../../maps/proven';
import { sensorTableIsStock } from '../../maps/sensorTable';

/**
 * The project definition as a JSON file, in the brotronic-general format its
 * `format_version` names. The points checked on a car are left out when the
 * file has another sensor table: they do not hold for it.
 */
export function exportJson(def: Definition): string {
  if (sensorTableIsStock(def)) return JSON.stringify(def, null, 2) + '\n';
  const scalings = Object.fromEntries(Object.entries(def.scalings).map(([id, s]) => {
    if (!s.proven_ranges) return [id, s];
    const { proven_ranges: _dropped, ...rest } = s;
    return [id, { ...rest, description: [s.description, OTHER_SENSOR_TABLE].filter(Boolean).join(' ') }];
  }));
  return JSON.stringify({ ...def, scalings }, null, 2) + '\n';
}
