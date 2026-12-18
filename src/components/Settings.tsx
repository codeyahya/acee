// Settings.tsx — themes, fonts, font size, editor theme
// @author cline

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { editorThemeIds } from "./Editor";
import type { AppConfig } from "../types";

interface SettingsProps {
  config: AppConfig;
  onChange: (cfg: AppConfig) => Promise<void>;
  onClose: () => void;
}

const THEME_LABELS: Record<string, string> = {
  "vs-dark": "Dark+ (Default Dark)",
  vs: "Light+ (Default Light)",
  "hc-black": "High Contrast",
  "quiet-light": "Quiet Light",
  "github-dark": "GitHub Dark",
  "github-light": "GitHub Light",
  "solarized-dark": "Solarized Dark",
  "solarized-light": "Solarized Light",
  "one-dark-pro": "One Dark Pro",
  "tokyo-night": "Tokyo Night",
  "ayu-dark": "Ayu Dark",
  "catppuccin-mocha": "Catppuccin Mocha",
  "catppuccin-latte": "Catppuccin Latte",
  "gruvbox-dark": "Gruvbox Dark",
  "gruvbox-light": "Gruvbox Light",
  "material-theme": "Material Theme",
  "material-palenight": "Material Palenight",
  "night-owl": "Night Owl",
  cobalt2: "Cobalt2",
  andromeda: "Andromeda",
  "synthwave-84": "SynthWave '84",
  "everforest-dark": "Everforest Dark",
  "everforest-light": "Everforest Light",
  "fleet-dark": "Fleet Dark",
  sphere: "Sphere",
  "minimal-kiwi-clean": "Minimal Kiwi Clean",
  void: "Void",
};
const RECENT_THEME_IDS = [
  "fleet-dark",
  "minimal-kiwi-clean",
  "sphere",
  "void",
  "catppuccin-mocha",
  "catppuccin-latte",
  "gruvbox-dark",
  "gruvbox-light",
  "material-theme",
  "material-palenight",
  "night-owl",
  "cobalt2",
  "andromeda",
  "synthwave-84",
  "everforest-dark",
  "everforest-light",
  "panda",
];
const RECENT_THEME_SET = new Set(RECENT_THEME_IDS);
const ORDERED_THEME_IDS = [
  ...RECENT_THEME_IDS.filter((value) => editorThemeIds.includes(value)),
  ...editorThemeIds.filter((value) => !RECENT_THEME_SET.has(value)),
];
const THEMES = ORDERED_THEME_IDS.map((value) => ({
  value,
  label:
    THEME_LABELS[value] ??
    value.replace(
      /(^|-)([a-z])/g,
      (_, separator: string, letter: string) =>
        `${separator ? " " : ""}${letter.toUpperCase()}`,
    ),
}));

const FONT_SIZES = [10, 12, 14, 16, 18, 20, 24];

export default function Settings({ config, onChange, onClose }: SettingsProps) {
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
    <div
      className="settings-panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div className="settings-panel-wrp">
        <header className="settings-header">
          <div>
            <h2 id="settings-title">Settings</h2>
            <p>Changes are saved to your user settings.json.</p>
          </div>
          <button
            className="btn icon-button"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </header>

        <div className="settings-group">
          <label>
            Color Theme{" "}
            <span className="font-normal text-[var(--muted)]">
              ({THEMES.length} editor themes)
            </span>
          </label>
          <select
            value={local.theme}
            onChange={(e) => setLocal({ ...local, theme: e.target.value })}
          >
            {THEMES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div className="settings-group">
          <label>Font Family</label>
          <select
            value={local.fontFamily}
            onChange={(e) => setLocal({ ...local, fontFamily: e.target.value })}
          >
            <option value="'JetBrains Mono NFM', 'Consolas', monospace">
              JetBrains Mono NFM
            </option>
            <option value="'Consolas', 'Courier New', monospace">
              Consolas
            </option>
            <option value="'Fira Code', monospace">Fira Code</option>
            <option value="'Inter', system-ui, sans-serif">
              Inter (UI font)
            </option>
            <option value="'Courier New', monospace">Courier New</option>
          </select>
        </div>

        <div className="settings-group">
          <label>Font Size</label>
          <select
            value={local.fontSize}
            onChange={(e) =>
              setLocal({ ...local, fontSize: Number(e.target.value) })
            }
          >
            {FONT_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}px
              </option>
            ))}
          </select>
        </div>

        <div className="settings-group">
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={local.wordWrap}
              onChange={(e) =>
                setLocal({ ...local, wordWrap: e.target.checked })
              }
            />
            Word Wrap
          </label>
        </div>

        <div className="settings-group">
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={local.minimap}
              onChange={(e) =>
                setLocal({ ...local, minimap: e.target.checked })
              }
            />
            Minimap
          </label>
        </div>

        <div className="settings-group">
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={local.lineNumbers}
              onChange={(e) =>
                setLocal({ ...local, lineNumbers: e.target.checked })
              }
            />
            Line Numbers
          </label>
        </div>

        <div className="settings-group">
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={local.autosave}
              onChange={(e) =>
                setLocal({ ...local, autosave: e.target.checked })
              }
            />
            Autosave
          </label>
          <small>
            Save edited files automatically after 700 ms without typing.
          </small>
        </div>

        <div className="settings-group">
          <label>Tab Size</label>
          <select
            value={local.tabSize}
            onChange={(e) =>
              setLocal({ ...local, tabSize: Number(e.target.value) })
            }
          >
            <option value={2}>2 spaces</option>
            <option value={4}>4 spaces</option>
            <option value={8}>8 spaces</option>
          </select>
        </div>

        {saveError && (
          <p className="settings-error" role="alert">
            {saveError}
          </p>
        )}

        <div className="settings-actions">
          <button className="btn primary" onClick={() => void handleSave()}>
            Save Settings
          </button>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
