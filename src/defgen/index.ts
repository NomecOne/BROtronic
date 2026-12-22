/**
 * Live definitions: generated from each loaded ROM (generate.ts), exported
 * for TunerPro (XDF), RomRaider (ECU XML) and as the project JSON.
 */
export * from './generate';
export { KNOWLEDGE, knowledgeFor } from './knowledge';
export { exportJson } from './export/json';
export { exportXdf, xdfTableCount } from './export/xdf';
export { exportRomRaider } from './export/romraider';
export { baseName } from './export/common';
