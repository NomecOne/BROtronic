
import { useState, useCallback } from 'react';
import { ROMFile, DMEMap, VersionInfo } from '../types';
import { ROMParser } from '../services/romParser';
import { appendEditLog, applyEdit, clearEditLog, downloadFile, exportEditLog, getEditLog, saveRom } from '../src/edit';

/**
 * useROM Hook
 * Centralizes state management for ROM loading, map selection, and definition updates.
 */
export const useROM = (library: VersionInfo[], initialDefId: string | null) => {
  const [rom, setRom] = useState<ROMFile | null>(null);
  const [selectedMapId, setSelectedMapId] = useState<string | null>(null);
  const [activeDefinitionId, setActiveDefinitionId] = useState<string | null>(initialDefId);

  const handleFileUpload = useCallback(async (file: File) => {
    const buffer = await file.arrayBuffer();
    const parsed = await ROMParser.parse(buffer, file.name);
    
    if (parsed.version) {
      const match = library.find(v => v.hw === parsed.version?.hw && v.sw === parsed.version?.sw);
      if (match) {
        parsed.detectedMaps = JSON.parse(JSON.stringify(match.maps));
        setActiveDefinitionId(match.id);
      }
    }

    setRom(parsed);
    setSelectedMapId(null);
  }, [library]);

  const updateMapDefinition = useCallback((updates: Partial<DMEMap>, mapId: string) => {
    setRom(prev => {
      if (!prev) return null;
      return {
        ...prev,
        detectedMaps: prev.detectedMaps.map(m => m.id === mapId ? { ...m, ...updates } : m)
      };
    });
  }, []);

  const addMapDefinition = useCallback((newMap: DMEMap) => {
    setRom(prev => {
      if (!prev) return null;
      return {
        ...prev,
        detectedMaps: [newMap, ...prev.detectedMaps]
      };
    });
  }, []);

  /** Rewrites every descriptor checksum (src/rom) and re-reads the ROM. */
  const fixChecksums = useCallback(async () => {
    if (!rom) return;
    const fixed = ROMParser.fixChecksums(rom.data);
    const reparsed = await ROMParser.parse(fixed.buffer as ArrayBuffer, rom.name);
    setRom({ ...reparsed, detectedMaps: rom.detectedMaps, version: rom.version });
  }, [rom]);

  /** Writes one byte unless the area is protected; returns the refusal reason or null. Logs the edit. */
  const writeByte = useCallback((offset: number, value: number): string | null => {
    if (!rom) return 'no ROM loaded';
    const r = applyEdit(rom.data, offset, value);
    if (!r.ok) return r.refusal.reason;
    if (r.entry) {
      appendEditLog(rom.name, r.entry);
      setRom({ ...rom, data: r.data });
    }
    return null;
  }, [rom]);

  /** Recomputes the checksum(s) the edits reach and downloads the ROM and its edit log. */
  const saveEdited = useCallback(() => {
    if (!rom) return;
    const log = getEditLog(rom.name);
    const saved = saveRom(rom.data, log);
    downloadFile(`edited_${rom.name}`, saved.data);
    downloadFile(`edited_${rom.name}.editlog.json`, exportEditLog(rom.name, log, saved.fixes), 'application/json');
  }, [rom]);

  const unloadRom = useCallback(() => {
    if (rom) clearEditLog(rom.name);
    setRom(null);
    setSelectedMapId(null);
    setActiveDefinitionId(null);
  }, [rom]);

  return {
    rom,
    setRom,
    selectedMapId,
    setSelectedMapId,
    activeDefinitionId,
    setActiveDefinitionId,
    handleFileUpload,
    updateMapDefinition,
    addMapDefinition,
    fixChecksums,
    writeByte,
    saveEdited,
    unloadRom
  };
};
