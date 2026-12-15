// Settings.tsx — themes, fonts, font size, editor theme
// @author cline

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { AppConfig } from '../types';

interface SettingsProps {
  config: AppConfig;
  onChange: (cfg: AppConfig) => Promise<void>;
  onClose: () => void;
}

const THEMES = [
  { value: 'vs-dark', label: 'Dark+ (Default Dark)' },
  { value: 'vs', label: 'Light+ (Default Light)' },
  { value: 'hc-black', label: 'High Contrast' },
  { value: 'quiet-light', label: 'Quiet Light' },
  { value: 'monokai', label: 'Monokai' },
  { value: 'dracula', label: 'Dracula' },
  { value: 'github-dark', label: 'GitHub Dark' },
  { value: 'github-light', label: 'GitHub Light' },
  { value: 'solarized-dark', label: 'Solarized Dark' },
  { value: 'solarized-light', label: 'Solarized Light' },
  { value: 'one-dark-pro', label: 'One Dark Pro' },
  { value: 'nord', label: 'Nord' },
  { value: 'tokyo-night', label: 'Tokyo Night' },
  { value: 'ayu-dark', label: 'Ayu Dark' },
];

const FONT_SIZES = [10, 12, 14, 16, 18, 20, 24];

export default function Settings({
  config,
  onChange,
  onClose,
}: SettingsProps) {
  const [local, setLocal] = useState<AppConfig>(config);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setLocal(config);
  }, [config]);

  const handleSave = async () => {
    try {
      await onChange(local);
      setSaveError(null);
      onClose();
    } catch (error) {
      setSaveError(String(error));
    }
  };

  return (
    <div className="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header className="settings-header">
        <div>
          <h2 id="settings-title">Settings</h2>
          <p>Changes are saved to your user settings.json.</p>
        </div>
        <button className="btn icon-button" onClick={onClose} aria-label="Close settings"><X size={16} strokeWidth={1.8} aria-hidden="true" /></button>
      </header>

      <div className="settings-group">
        <label>Color Theme <span className="font-normal text-[var(--muted)]">({THEMES.length} editor themes)</span></label>
        <select value={local.theme} onChange={(e) => setLocal({ ...local, theme: e.target.value })}>
          {THEMES.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
      </div>

      <div className="settings-group">
        <label>Font Family</label>
        <select value={local.fontFamily} onChange={(e) => setLocal({ ...local, fontFamily: e.target.value })}>
          <option value="'JetBrains Mono NFM', 'Consolas', monospace">JetBrains Mono NFM</option>
          <option value="'Consolas', 'Courier New', monospace">Consolas</option>
          <option value="'Fira Code', monospace">Fira Code</option>
          <option value="'Inter', system-ui, sans-serif">Inter (UI font)</option>
          <option value="'Courier New', monospace">Courier New</option>
        </select>
      </div>

      <div className="settings-group">
        <label>Font Size</label>
        <select value={local.fontSize} onChange={(e) => setLocal({ ...local, fontSize: Number(e.target.value) })}>
          {FONT_SIZES.map((s) => (
            <option key={s} value={s}>{s}px</option>
          ))}
        </select>
      </div>

      <div className="settings-group">
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={local.wordWrap} onChange={(e) => setLocal({ ...local, wordWrap: e.target.checked })} />
          Word Wrap
        </label>
      </div>

      <div className="settings-group">
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={local.minimap} onChange={(e) => setLocal({ ...local, minimap: e.target.checked })} />
          Minimap
        </label>
      </div>

      <div className="settings-group">
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={local.lineNumbers} onChange={(e) => setLocal({ ...local, lineNumbers: e.target.checked })} />
          Line Numbers
        </label>
      </div>

      <div className="settings-group">
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={local.autosave} onChange={(e) => setLocal({ ...local, autosave: e.target.checked })} />
          Autosave
        </label>
        <small>Save edited files automatically after 700 ms without typing.</small>
      </div>

      <div className="settings-group">
        <label>Tab Size</label>
        <select value={local.tabSize} onChange={(e) => setLocal({ ...local, tabSize: Number(e.target.value) })}>
          <option value={2}>2 spaces</option>
          <option value={4}>4 spaces</option>
          <option value={8}>8 spaces</option>
        </select>
      </div>

      {saveError && <p className="settings-error" role="alert">{saveError}</p>}

      <div className="settings-actions">
        <button className="btn primary" onClick={() => void handleSave()}>Save Settings</button>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
