// Config persistence layer for ACE++
// @author cline

import { DEFAULT_CONFIG, type AppConfig } from '../types';
import { readConfig, writeConfig } from './tauri';

const STORAGE_KEY = 'acepp-config';

export async function loadConfig(): Promise<AppConfig> {
  try {
    const stored = await readConfig();
    if (!stored) return { ...DEFAULT_CONFIG };
    return {
      ...DEFAULT_CONFIG,
      ...stored,
      languageCommands: { ...DEFAULT_CONFIG.languageCommands, ...stored.languageCommands },
      runtimePaths: { ...DEFAULT_CONFIG.runtimePaths, ...stored.runtimePaths },
      workspaces: { ...DEFAULT_CONFIG.workspaces, ...stored.workspaces },
      session: { ...DEFAULT_CONFIG.session, ...stored.session },
      ui: { ...DEFAULT_CONFIG.ui, ...stored.ui },
    };
  } catch (error) {
    console.error('Could not load ACE++ configuration; using defaults.', error);
    return { ...DEFAULT_CONFIG };
  }
}

export async function saveConfig(config: AppConfig): Promise<void> {
  await writeConfig(config);
}

export function getConfigDirHint(): string {
  // Tauri config dir is managed by the backend; this is a client-side hint only.
  return STORAGE_KEY;
}
