import { useEffect, useState } from 'react';
import { getUiSource, writeUiSource } from '../services/tauri';

interface CustomizeUIProps {
  onClose: () => void;
}

const COMPONENTS = [
  'AppLayout',
  'Editor',
  'FileExplorer',
  'TabBar',
  'Terminal',
  'StatusBar',
  'Settings',
  'FileSearch',
  'CustomizeUI',
];

export default function CustomizeUI({ onClose }: CustomizeUIProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [source, setSource] = useState('');
  const [savedSource, setSavedSource] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!selected) return;
    let disposed = false;
    setLoading(true);
    setError(null);
    setMessage(null);
    void getUiSource(selected).then((value) => {
      if (disposed) return;
      setSource(value);
      setSavedSource(value);
    }).catch((loadError: unknown) => {
      if (!disposed) {
        setSource('');
        setSavedSource('');
        setError(String(loadError));
      }
    }).finally(() => {
      if (!disposed) setLoading(false);
    });
    return () => { disposed = true; };
  }, [selected]);

  const handleClose = () => {
    if (source !== savedSource && !window.confirm('Discard unsaved UI source changes?')) return;
    onClose();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setMessage('Source copied to clipboard.');
    } catch (copyError) {
      setError(`Could not copy source: ${String(copyError)}`);
    }
  };

  const handleSave = async () => {
    if (!selected || source === savedSource) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await writeUiSource(selected, source);
      setSavedSource(source);
      setMessage('Saved. Vite will apply the change through hot module reload.');
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="customize-backdrop">
      <section className="customize-window" role="dialog" aria-modal="true" aria-labelledby="customize-title">
        <header className="customize-header">
          <div>
            <h2 id="customize-title">Customize UI</h2>
            <p>Edit a React component source file. In development, saving triggers Vite hot reload.</p>
          </div>
          <button className="btn" onClick={handleClose}>Close</button>
        </header>

        <div className="customize-content">
          <nav className="customize-files" aria-label="UI source files">
            {COMPONENTS.map((component) => (
              <button
                type="button"
                key={component}
                className={selected === component ? 'selected' : ''}
                onClick={() => {
                  if (source !== savedSource && !window.confirm('Discard unsaved UI source changes?')) return;
                  setSelected(component);
                }}
              >
                {component}.tsx
              </button>
            ))}
          </nav>

          <div className="customize-editor">
            {selected ? (
              <>
                <div className="customize-toolbar">
                  <strong>{selected}.tsx</strong>
                  {source !== savedSource && <span className="customize-dirty">Unsaved</span>}
                  <div className="customize-actions">
                    <button className="btn" onClick={() => void handleCopy()} disabled={loading || !!error}>Copy</button>
                    <button className="btn primary" onClick={() => void handleSave()} disabled={loading || saving || !!error || source === savedSource}>
                      {saving ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </div>
                {error && <p className="customize-error" role="alert">{error}</p>}
                {message && <p className="customize-message" role="status">{message}</p>}
                {loading ? (
                  <div className="customize-placeholder">Loading source...</div>
                ) : (
                  <textarea
                    className="customize-source"
                    aria-label={`${selected}.tsx source`}
                    spellCheck={false}
                    value={source}
                    onChange={(event) => {
                      setSource(event.target.value);
                      setMessage(null);
                    }}
                  />
                )}
              </>
            ) : (
              <div className="customize-placeholder">
                <h3>Choose a component</h3>
                <p>Select a source file to inspect or edit.</p>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
