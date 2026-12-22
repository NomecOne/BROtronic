import type { Definition } from '../../maps/definition';

/** The project definition (brotronic-general format 0.2) as a JSON file. */
export function exportJson(def: Definition): string {
  return JSON.stringify(def, null, 2) + '\n';
}
