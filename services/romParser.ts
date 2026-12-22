import { ROMFile, DMEMap, MapDimension, Axis, Endian, MapType, AxisSource, DiagnosticEntry } from '../types';
import { analyseRom, fixChecksums, RomAnalysis } from '../src/rom';

const hex4 = (n: number) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;

/** File offset of a CPU address (32K files start at CPU 0x8000). */
const fileOffset = (a: RomAnalysis, cpuAddr: number) => cpuAddr - a.layout.cpuStart;

export class ROMParser {
  /**
   * Reads ident, VIN, descriptors and checksums with src/rom (the same logic
   * as brotronic-general tools/catalog_roms.py) and builds the ROM object.
   */
  static async parse(buffer: ArrayBuffer, fileName: string): Promise<ROMFile> {
    const data = new Uint8Array(buffer);
    const diagnostics: DiagnosticEntry[] = [];
    const structuralMaps: DMEMap[] = [];
    const analysis = analyseRom(data);

    // 1. Checksums: whole-file sum (definition matching) and the DME's descriptor checksums
    const checksum16 = this.calculateSummation16(data);
    const checksumValid = analysis.checksumsOk;
    diagnostics.push({
      id: 'checksum_16',
      label: 'Whole-file sum (for definition matching)',
      value: hex4(checksum16),
      type: 'integrity',
      actions: [],
    });
    diagnostics.push({
      id: 'layout',
      label: 'Chip layout',
      value: `${analysis.layout.name}${analysis.layout.calStart !== null ? `, calibration from ${hex4(analysis.layout.calStart)}` : ''}`,
      type: 'structure',
      actions: [],
    });
    analysis.descriptors.forEach((d, i) => {
      const role = i === analysis.active ? 'active' : 'original';
      diagnostics.push({
        id: `descriptor_${d.addr.toString(16)}`,
        label: `Map pointer block @ ${hex4(d.addr)} (${role})`,
        value: `maps table ${hex4(d.index)}, calibration end ${hex4(d.end)}`,
        offset: fileOffset(analysis, d.addr),
        size: 16,
        type: 'structure',
        actions: ['hexEdit'],
      });
      diagnostics.push({
        id: `checksum_${d.addr.toString(16)}`,
        label: `Checksum @ ${hex4(d.end - 2)} (${role})`,
        value: d.ok ? `${hex4(d.stored)} OK` : `stored ${hex4(d.stored)}, should be ${hex4(d.sum)}`,
        offset: fileOffset(analysis, d.end - 2),
        size: 2,
        type: 'integrity',
        actions: ['hexEdit'],
      });
    });
    if (analysis.oemUpdate) {
      diagnostics.push({
        id: 'oem_update',
        label: 'BMW factory update',
        value: 'Yes: the active maps live in the update area, not at the original addresses',
        type: 'structure',
        actions: [],
      });
    }

    // 2. Identity (Bosch ident string and VIN record)
    const ident = analysis.ident;
    const identFields: { id: string; label: string; val: string; offset: number | null }[] = ident ? [
      { id: 'hw_id', label: 'Bosch hardware number', val: ident.boschHw, offset: ident.fields.boschHw },
      { id: 'sw_id', label: 'Bosch software number', val: ident.boschSw, offset: ident.fields.boschSw },
      { id: 'bmw_hw', label: 'BMW part number', val: ident.bmwHw, offset: ident.fields.bmwHw },
      { id: 'id_num', label: 'Data version (per-chip stamp)', val: ident.dataVer, offset: ident.fields.dataVer },
    ] : [];
    if (analysis.vin && analysis.layout.vinAddr !== null) {
      identFields.push({
        id: 'vin',
        label: 'VIN record',
        val: analysis.vin.decoded ?? 'blank (never programmed)',
        offset: fileOffset(analysis, analysis.layout.vinAddr),
      });
    }

    identFields.forEach(({ id, label, val, offset }) => {
      diagnostics.push({
        id,
        label,
        value: val,
        offset: offset ?? undefined,
        size: offset === null ? undefined : id === 'vin' ? 13 : val.length,
        type: 'identity',
        actions: offset === null ? [] : ['hexEdit'],
      });
      // The ident digits are stored reversed and the VIN is bit-packed, so only
      // the data version reads as plain text in the hex view.
      if (id === 'id_num' && offset !== null) {
        structuralMaps.push({
          id: `ident_${id}`,
          name: label,
          description: 'Data version from the Bosch ident string.',
          type: MapType.STRING,
          offset,
          dimension: MapDimension.Value,
          dataSize: 8,
          rows: 1,
          cols: val.length,
          unit: 'ASCII',
          category: 'Header / Identity',
          formula: 'X',
        });
      }
    });

    // 3. Self-Pointer Discovery
    const selfPointerBlocks = this.findSelfPointerBlocks(data);
    const discoveredAnchors = new Set<number>();

    selfPointerBlocks.forEach(block => {
      // Record individual anchor addresses for index search
      for (let i = 0; i < block.length; i++) {
        discoveredAnchors.add(block.offset + (i * 2));
      }

      diagnostics.push({
        id: `self_ptr_${block.offset}`,
        label: `Self-Pointer Anchor`,
        value: `${block.length} Refs @ 0x${block.offset.toString(16).toUpperCase()}`,
        offset: block.offset,
        size: block.length * 2,
        type: 'structure',
        actions: ['hexEdit', 'discovery']
      });
      structuralMaps.push({
        id: `sp_list_${block.offset.toString(16)}`,
        name: `Self-Ref Anchor @ 0x${block.offset.toString(16).toUpperCase()}`,
        description: `Detected sequence of ${block.length} self-referencing pointers. Often indicates map axis definition start.`,
        type: MapType.TABLE,
        offset: block.offset,
        dimension: MapDimension.Table2D,
        dataSize: 16,
        endian: block.endian,
        rows: block.length,
        cols: 1,
        unit: 'Addr',
        category: 'Structural Pointers',
        formula: 'X'
      });
    });

    // 4. Master Index List Discovery (Find lists referencing the anchors)
    const masterLists = this.findMasterIndexLists(data, discoveredAnchors);
    masterLists.forEach(list => {
      diagnostics.push({
        id: `master_list_${list.offset}`,
        label: `Location Index`,
        value: `${list.length} Pointers @ 0x${list.offset.toString(16).toUpperCase()}`,
        offset: list.offset,
        size: list.length * 2,
        type: 'structure',
        actions: ['hexEdit', 'discovery']
      });
      structuralMaps.push({
        id: `ml_list_${list.offset.toString(16)}`,
        name: `Location Index @ 0x${list.offset.toString(16).toUpperCase()}`,
        description: `Detected sequence of ${list.length} pointers referencing known structural anchors. Likely a map descriptor table.`,
        type: MapType.TABLE,
        offset: list.offset,
        dimension: MapDimension.Table2D,
        dataSize: 16,
        endian: 'be',
        rows: list.length,
        cols: 1,
        unit: 'Ref',
        category: 'Structural Pointers',
        formula: 'X'
      });
    });

    return {
      data,
      name: fileName,
      size: data.length,
      detectedMaps: structuralMaps, 
      checksum16,
      checksumValid,
      analysis,
      diagnostics,
      version: {
        hw: ident?.boschHw ?? 'Unknown',
        sw: ident?.boschSw ?? 'Unknown',
        id: ident && ident.dataVer !== 'nodata' ? ident.dataVer : undefined,
        label: ident?.bmwHw,
      }
    };
  }

  private static calculateSummation16(data: Uint8Array): number {
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      sum = (sum + data[i]) & 0xFFFF;
    }
    return sum;
  }

  /**
   * Scans binary for self-pointing addresses (pointers where value == offset).
   * Often indicates the start of map axis definitions or pointer tables.
   */
  private static findSelfPointerBlocks(data: Uint8Array): { offset: number; length: number; endian: Endian }[] {
    const blocks: { offset: number; length: number; endian: Endian }[] = [];

/*
    // Scan Big Endian (Standard for Bosch Motronic)
    for (let i = 0; i < data.length - 1; i += 2) {
      const valBE = (data[i] << 8) | data[i + 1];
      if (valBE === i) {
        const start = i;
        let count = 0;
        while (i < data.length - 1 && ((data[i] << 8) | data[i + 1]) === i) {
          count++;
          i += 2;
        }
        blocks.push({ offset: start, length: count, endian: 'be' });
        i -= 2;
      }
    }
*/

    // Scan Little Endian
    for (let i = 0; i < data.length - 1; i += 2) {
      const valLE = data[i] | (data[i + 1] << 8);
      if (valLE === i) {
        const start = i;
        let count = 0;
        while (i < data.length - 1 && (data[i] | (data[i + 1] << 8)) === i) {
          count++;
          i += 2;
        }
        if (!blocks.find(b => b.offset === start)) {
          blocks.push({ offset: start, length: count, endian: 'le' });
        }
        i -= 2;
      }
    }

    return blocks.sort((a, b) => b.length - a.length).slice(0, 15);
  }

  /**
   * Searches for sequences of 16-bit pointers that reference identified anchors.
   */
  private static findMasterIndexLists(data: Uint8Array, anchors: Set<number>): { offset: number, length: number }[] {
    const lists: { offset: number, length: number }[] = [];
    if (anchors.size === 0) return [];

    // Scan for Big Endian pointer blocks that contain many target references
    for (let i = 0; i < data.length - 1; i += 2) {
      const valBE = (data[i] << 8) | data[i + 1];
      
      if (anchors.has(valBE)) {
        const start = i;
        let count = 0;
        let misses = 0;
        
        // Allow a few "misses" (non-anchor pointers) to keep the list contiguous
        // since master lists often contain non-self-pointing map pointers too.
        while (i < data.length - 1 && misses < 2) {
          const currentVal = (data[i] << 8) | data[i + 1];
          if (anchors.has(currentVal)) {
            count++;
            misses = 0;
          } else if (currentVal > 0 && currentVal < data.length) {
            count++;
            misses++;
          } else {
            break;
          }
          i += 2;
        }

        if (count >= 4) {
          lists.push({ offset: start, length: count - misses });
        }
        i -= 2;
      }
    }

    return lists.sort((a, b) => b.length - a.length).slice(0, 10);
  }

  static evaluateFormula(formula: string | undefined, x: number): number {
    if (!formula) return x;
    const f = formula.trim().toUpperCase();
    if (f === 'X') return x;
    try {
      const expression = f.replace(/\bX\b/g, x.toString());
      const result = new Function(`"use strict"; return (${expression})`)();
      return typeof result === 'number' && !isNaN(result) ? result : x;
    } catch (e) { return x; }
  }

  static reverseFormula(formula: string | undefined, target: number, dataSize: 8 | 16 = 8): number {
    if (!formula || formula === 'X' || formula === 'x') return Math.round(target);
    const f = formula.trim().toUpperCase();
    if (f === 'X/4') return Math.round(target * 4);
    if (f === 'X/256') return Math.round(target * 256);
    if (f === 'X*0.05') return Math.round(target / 0.05);

    if (dataSize === 8) {
      let bestRaw = 0;
      let minDiff = Infinity;
      for (let i = 0; i < 256; i++) {
        const diff = Math.abs(this.evaluateFormula(formula, i) - target);
        if (diff < minDiff) { minDiff = diff; bestRaw = i; }
      }
      return bestRaw;
    } else {
      if (f.includes('*')) return Math.round(target / (parseFloat(f.split('*')[1]) || 1));
      if (f.includes('/')) return Math.round(target * (parseFloat(f.split('/')[1]) || 1));
    }
    return Math.round(target); 
  }

  static extractMapData(rom: Uint8Array, map: DMEMap): number[][] {
    const result: number[][] = [];
    const step = map.dataSize / 8;
    let currentOffset = map.offset;
    for (let r = 0; r < map.rows; r++) {
      const row: number[] = [];
      for (let c = 0; c < map.cols; c++) {
        let rawValue = 0;
        if (currentOffset + step > rom.length) { row.push(0); continue; }
        if (map.dataSize === 16) {
          if (map.endian === 'le') rawValue = rom[currentOffset] | (rom[currentOffset + 1] << 8);
          else rawValue = (rom[currentOffset] << 8) | rom[currentOffset + 1];
        } else rawValue = rom[currentOffset];
        currentOffset += step;
        row.push(Number(this.evaluateFormula(map.formula, rawValue).toFixed(3)));
      }
      result.push(row);
    }
    return result;
  }

  /** True when every descriptor checksum matches (src/rom). */
  static verifyChecksum(data: Uint8Array): boolean {
    return analyseRom(data).checksumsOk;
  }

  /** Copy of the file with every descriptor checksum rewritten (src/rom). */
  static fixChecksums(data: Uint8Array): Uint8Array {
    return fixChecksums(data);
  }

  static getAxisValues(rom: Uint8Array, axis?: Axis): number[] {
    if (!axis || axis.source === AxisSource.NONE) return [];
    if (axis.values && axis.values.length > 0) return axis.values;
    const size = axis.size || 1;
    if (axis.source === AxisSource.STEP) {
      const step = axis.stepValue || 1;
      return Array.from({ length: size }).map((_, i) => this.evaluateFormula(axis.formula, i * step));
    }
    const vals: number[] = [];
    const step = axis.dataSize / 8;
    let offset = axis.offset;
    if (offset + (size * step) > rom.length) return Array(size).fill(0);
    for (let i = 0; i < size; i++) {
      let raw = 0;
      if (axis.dataSize === 16) {
        if (axis.endian === 'le') raw = rom[offset] | (rom[offset + 1] << 8);
        else raw = (rom[offset] << 8) | rom[offset + 1];
      } else raw = rom[offset];
      offset += step;
      vals.push(this.evaluateFormula(axis.formula, raw));
    }
    return vals;
  }
}
