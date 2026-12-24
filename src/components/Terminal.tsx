import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, Plus, Square, Terminal as TerminalIcon, Trash2, X } from 'lucide-react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XtermTerminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import './Terminal.css';
import type { OpenFile, AppConfig } from '../types';
import {
  onTerminalError, onTerminalExit, onTerminalOutput, terminalClose, terminalInterrupt,
  terminalResize, terminalRunCode, terminalSetDirectory, terminalStart, terminalWrite,
} from '../services/tauri';

interface TerminalColors {
  background: string; foreground: string; accent: string; selection: string;
  ansi?: Partial<Record<'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white' | 'brightBlack' | 'brightRed' | 'brightGreen' | 'brightYellow' | 'brightBlue' | 'brightMagenta' | 'brightCyan' | 'brightWhite', string>>;
}
interface TerminalProps {
  file: OpenFile | null; runRequest: number; hidden: boolean; workspacePath: string | null;
  config: AppConfig; colors: TerminalColors; onSaveFile: (fileId: string) => Promise<boolean>;
  onFilesystemChange: () => void; onClose: () => void;
}
interface TerminalSessionProps extends Omit<TerminalProps, 'onClose'> {
  sessionId: string; active: boolean; onShellName: (id: string, name: string) => void;
}

async function copyTerminalText(value: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Tauri webviews can reject the async clipboard API; try the browser copy
    // command before reporting failure.
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('Clipboard access was denied.');
}

export default function Terminal(props: TerminalProps) {
  const [sessions, setSessions] = useState(() => [{ id: `terminal-${crypto.randomUUID()}`, name: 'Terminal' }]);
  const [activeId, setActiveId] = useState(sessions[0].id);
  const createSession = () => {
    const session = { id: `terminal-${crypto.randomUUID()}`, name: 'Terminal' };
    setSessions((current) => [...current, session]);
    setActiveId(session.id);
  };
  const setShellName = (id: string, name: string) => setSessions((current) => current.map((session) => session.id === id ? { ...session, name } : session));
  const closeSession = (id: string) => {
    const remaining = sessions.filter((session) => session.id !== id);
    if (remaining.length === 0) {
      const fresh = { id: `terminal-${crypto.randomUUID()}`, name: 'Terminal' };
      setSessions([fresh]);
      setActiveId(fresh.id);
      props.onClose();
      return;
    }
    setSessions(remaining);
    if (id === activeId) setActiveId(remaining[Math.max(0, sessions.findIndex((session) => session.id === id) - 1)].id);
  };
  const activeSession = sessions.find((session) => session.id === activeId);

  return (
    <div className="terminal-panel" hidden={props.hidden}>
      <div className="terminal-toolbar">
        <span>Terminal{activeSession ? ` - ${activeSession.name.toUpperCase()}` : ''}</span>
        <div className="terminal-toolbar-actions">
          {activeSession && <>
            <button type="button" onClick={() => document.querySelector<HTMLElement>(`[data-terminal-session="${activeId}"]`)?.dispatchEvent(new CustomEvent('terminal-clear'))} title="Clear terminal" aria-label="Clear terminal"><Eraser size={13} aria-hidden="true" /></button>
            <button type="button" onClick={() => document.querySelector<HTMLElement>(`[data-terminal-session="${activeId}"]`)?.dispatchEvent(new CustomEvent('terminal-stop'))} title="Send Ctrl+C to the terminal"><Square size={12} aria-hidden="true" />Stop</button>
            <button type="button" onClick={() => closeSession(activeId)} aria-label="Close active terminal" title="Close active terminal"><Trash2 size={13} aria-hidden="true" /></button>
          </>}
          <button type="button" onClick={props.onClose} aria-label="Hide terminal" title="Hide terminal"><X size={14} aria-hidden="true" /></button>
        </div>
      </div>
      <div className="terminal-session-content">
        <div className="terminal-session-panes">
          {sessions.map((session) => <TerminalSession key={session.id} {...props} sessionId={session.id} active={session.id === activeId} onShellName={setShellName} />)}
          {!sessions.length && <div className="terminal-empty">Create a terminal to get started.</div>}
        </div>
        <aside className="terminal-session-sidebar" aria-label="Terminal sessions">
          <button className="terminal-session-add" type="button" onClick={createSession} title="New terminal" aria-label="New terminal"><Plus size={16} /></button>
          {sessions.map((session, index) => <div key={session.id} className={`terminal-session-item${session.id === activeId ? ' active' : ''}`}>
            <button type="button" className="terminal-session-select" onClick={() => setActiveId(session.id)} title={`${session.name} ${index + 1}`} aria-label={`Select ${session.name} ${index + 1}`} aria-pressed={session.id === activeId}><TerminalIcon size={16} /></button>
          </div>)}
        </aside>
      </div>
    </div>
  );
}

function TerminalSession({ sessionId, active, hidden, workspacePath, config, colors, file, runRequest, onSaveFile, onFilesystemChange, onShellName }: TerminalSessionProps) {
  const [shellName, setShellName] = useState('Terminal');
  const [isStarting, setIsStarting] = useState(false);
  const terminalElementRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<XtermTerminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const startPromiseRef = useRef<Promise<void> | null>(null);
  const inputQueueRef = useRef<Promise<void>>(Promise.resolve());
  const listenersPromiseRef = useRef<Promise<void> | null>(null);
  const filesystemChangeRef = useRef(onFilesystemChange);
  const startedRef = useRef(false);
  const mountedRef = useRef(false);
  const hiddenRef = useRef(hidden || !active);
  const lastWorkspaceRef = useRef(workspacePath);
  const processedRunRequest = useRef(runRequest);
  hiddenRef.current = hidden || !active;
  filesystemChangeRef.current = onFilesystemChange;

  useEffect(() => {
    const terminal = new XtermTerminal({ cursorBlink: true, convertEol: true, fontFamily: config.fontFamily, fontSize: 14, scrollback: 10000,
      theme: { ...colors.ansi, background: colors.background, foreground: colors.foreground, cursor: colors.accent, selectionBackground: colors.selection } });
    const fitAddon = new FitAddon(); terminal.loadAddon(fitAddon); terminalRef.current = terminal; fitAddonRef.current = fitAddon;
    if (terminalElementRef.current) terminal.open(terminalElementRef.current);
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'c') return true;
      const selection = terminal.getSelection();
      event.preventDefault();
      event.stopPropagation();
      if (selection) void copyTerminalText(selection).catch((error: unknown) => console.error('Could not copy terminal selection', error));
      return false;
    });
    const inputListener = terminal.onData((data) => {
      if (!startedRef.current) return;
      inputQueueRef.current = inputQueueRef.current.then(() => terminalWrite(sessionId, new TextEncoder().encode(data))).catch((error: unknown) => terminal.write(`\r\n\x1b[31mTerminal input error: ${String(error)}\x1b[0m\r\n`));
      if (data.includes('\r') || data.includes('\n')) filesystemChangeRef.current();
    });
    const resizeListener = terminal.onResize(({ cols, rows }) => { if (startedRef.current) void terminalResize(sessionId, cols, rows).catch((error: unknown) => terminal.write(`\r\n\x1b[31mTerminal resize error: ${String(error)}\x1b[0m\r\n`)); });
    const resizeObserver = new ResizeObserver(() => { if (!hiddenRef.current && terminalElementRef.current?.clientWidth) { try { fitAddon.fit(); } catch (error) { console.error('Could not fit terminal', error); } } });
    if (terminalElementRef.current) resizeObserver.observe(terminalElementRef.current);
    return () => { inputListener.dispose(); resizeListener.dispose(); resizeObserver.disconnect(); terminal.dispose(); terminalRef.current = null; fitAddonRef.current = null; };
  }, [sessionId]);

  useEffect(() => {
    const terminal = terminalRef.current; if (!terminal) return;
    terminal.options.fontFamily = config.fontFamily;
    terminal.options.theme = { ...colors.ansi, background: colors.background, foreground: colors.foreground, cursor: colors.accent, selectionBackground: colors.selection };
  }, [colors, config.fontFamily]);

  const ensureStarted = useCallback(async () => {
    if (startedRef.current) return;
    if (!startPromiseRef.current) startPromiseRef.current = (async () => {
      await listenersPromiseRef.current;
      const terminal = terminalRef.current; if (!mountedRef.current || !terminal) return;
      if (!hiddenRef.current) fitAddonRef.current?.fit();
      const shell = await terminalStart(sessionId, workspacePath, terminal.cols || 80, terminal.rows || 24);
      if (!mountedRef.current) { await terminalClose(sessionId); return; }
      startedRef.current = true; lastWorkspaceRef.current = workspacePath; setShellName(shell); onShellName(sessionId, shell);
    })().catch((error: unknown) => { startPromiseRef.current = null; throw error; });
    await startPromiseRef.current;
  }, [onShellName, sessionId, workspacePath]);

  useEffect(() => {
    let disposed = false; mountedRef.current = true;
    const subscriptions = Promise.all([
      onTerminalOutput((payload) => { if (payload.sessionId === sessionId) terminalRef.current?.write(new Uint8Array(payload.data)); }),
      onTerminalExit((payload) => { if (payload.sessionId !== sessionId) return; startedRef.current = false; startPromiseRef.current = null; setShellName('Terminal'); onShellName(sessionId, 'Terminal'); if (payload.code !== null && payload.code !== 0) terminalRef.current?.writeln(`\r\n\x1b[33mShell exited with code ${payload.code}.\x1b[0m`); }),
      onTerminalError((payload) => { if (payload.sessionId === sessionId) terminalRef.current?.writeln(`\r\n\x1b[31m${payload.message}\x1b[0m`); }),
    ]).then((unlisteners) => { if (disposed) unlisteners.forEach((unlisten) => unlisten()); return unlisteners; });
    listenersPromiseRef.current = subscriptions.then(() => undefined);
    const element = terminalElementRef.current;
    const clear = () => terminalRef.current?.clear(); const stop = () => { if (startedRef.current) void terminalInterrupt(sessionId); };
    const run = () => { void runCode(); };
    element?.addEventListener('terminal-clear', clear); element?.addEventListener('terminal-stop', stop); element?.addEventListener('terminal-run', run);
    return () => { disposed = true; mountedRef.current = false; void subscriptions.then((items) => items.forEach((unlisten) => unlisten())); element?.removeEventListener('terminal-clear', clear); element?.removeEventListener('terminal-stop', stop); element?.removeEventListener('terminal-run', run); void (async () => { await startPromiseRef.current?.catch(() => undefined); if (mountedRef.current) return; if (startedRef.current) await terminalClose(sessionId).catch((error: unknown) => console.error('Could not close terminal', error)); startedRef.current = false; })(); };
  }, [sessionId]);

  useEffect(() => {
    if (!active || hidden) return;
    void ensureStarted().catch((error: unknown) => terminalRef.current?.writeln(`\x1b[31mCould not start terminal: ${String(error)}\x1b[0m`));
    requestAnimationFrame(() => { try { fitAddonRef.current?.fit(); } catch (error) { console.error('Could not fit terminal', error); } });
  }, [active, ensureStarted, hidden]);
  useEffect(() => { if (!active || !workspacePath || workspacePath === lastWorkspaceRef.current || !startedRef.current) return; lastWorkspaceRef.current = workspacePath; void terminalSetDirectory(sessionId, workspacePath).catch((error: unknown) => terminalRef.current?.writeln(`\r\n\x1b[31mCould not change terminal directory: ${String(error)}\x1b[0m`)); }, [active, sessionId, workspacePath]);

  const runCode = useCallback(async () => {
    if (!file || isStarting || !active) return; setIsStarting(true);
    try { if (!await onSaveFile(file.id)) return; await ensureStarted(); await inputQueueRef.current; await terminalRunCode(sessionId, file.path, file.language); onFilesystemChange(); }
    catch (error) { terminalRef.current?.writeln(`\r\n\x1b[31mCould not run ${file.name}: ${String(error)}\x1b[0m`); }
    finally { setIsStarting(false); }
  }, [active, ensureStarted, file, isStarting, onFilesystemChange, onSaveFile, sessionId]);
  useEffect(() => { if (runRequest === processedRunRequest.current) return; processedRunRequest.current = runRequest; if (active) void runCode(); }, [active, runCode, runRequest]);

  return <div ref={terminalElementRef} className="terminal-session-pane" hidden={!active} data-terminal-session={sessionId} aria-label={`${shellName} terminal`} />;
}
