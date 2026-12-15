import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, Square, X } from 'lucide-react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XtermTerminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import './Terminal.css';
import type { OpenFile, AppConfig } from '../types';
import {
  onTerminalError,
  onTerminalExit,
  onTerminalOutput,
  terminalClose,
  terminalInterrupt,
  terminalResize,
  terminalRunCode,
  terminalSetDirectory,
  terminalStart,
  terminalWrite,
} from '../services/tauri';

interface TerminalColors {
  background: string;
  foreground: string;
  accent: string;
  selection: string;
  ansi?: Partial<Record<
    'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white'
    | 'brightBlack' | 'brightRed' | 'brightGreen' | 'brightYellow' | 'brightBlue' | 'brightMagenta' | 'brightCyan' | 'brightWhite',
    string
  >>;
}

interface TerminalProps {
  file: OpenFile | null;
  runRequest: number;
  hidden: boolean;
  workspacePath: string | null;
  config: AppConfig;
  colors: TerminalColors;
  onSaveFile: (fileId: string) => Promise<boolean>;
  onFilesystemChange: () => void;
  onClose: () => void;
}

export default function Terminal({
  file,
  runRequest,
  hidden,
  workspacePath,
  config,
  colors,
  onSaveFile,
  onFilesystemChange,
  onClose,
}: TerminalProps) {
  const [shellName, setShellName] = useState('Terminal');
  const [isStarting, setIsStarting] = useState(false);
  const terminalElementRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<XtermTerminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const sessionIdRef = useRef(`terminal-${crypto.randomUUID()}`);
  const startPromiseRef = useRef<Promise<void> | null>(null);
  const listenersPromiseRef = useRef<Promise<void> | null>(null);
  const unlistenRef = useRef<Array<() => void>>([]);
  const inputQueueRef = useRef<Promise<void>>(Promise.resolve());
  const startedRef = useRef(false);
  const mountedRef = useRef(false);
  const hiddenRef = useRef(hidden);
  const lastWorkspaceRef = useRef(workspacePath);
  const processedRunRequest = useRef(runRequest);

  hiddenRef.current = hidden;

  useEffect(() => {
    const terminal = new XtermTerminal({
      allowProposedApi: false,
      cursorBlink: true,
      convertEol: true,
      fontFamily: config.fontFamily,
      fontSize: 12,
      scrollback: 10000,
      theme: {
        ...colors.ansi,
        background: colors.background,
        foreground: colors.foreground,
        cursor: colors.accent,
        selectionBackground: colors.selection,
      },
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;
    if (terminalElementRef.current) terminal.open(terminalElementRef.current);

    const inputListener = terminal.onData((data) => {
      if (!startedRef.current) return;
      const sessionId = sessionIdRef.current;
      const bytes = new TextEncoder().encode(data);
      inputQueueRef.current = inputQueueRef.current
        .then(() => terminalWrite(sessionId, bytes))
        .catch((error: unknown) => {
          terminal.write(`\r\n\x1b[31mTerminal input error: ${String(error)}\x1b[0m\r\n`);
        });
      if (data.includes('\r') || data.includes('\n')) onFilesystemChange();
    });
    const resizeListener = terminal.onResize(({ cols, rows }) => {
      if (!startedRef.current) return;
      void terminalResize(sessionIdRef.current, cols, rows).catch((error: unknown) => {
        terminal.write(`\r\n\x1b[31mTerminal resize error: ${String(error)}\x1b[0m\r\n`);
      });
    });
    const resizeObserver = new ResizeObserver(() => {
      if (hiddenRef.current || !terminalElementRef.current?.clientWidth) return;
      try {
        fitAddon.fit();
      } catch (error) {
        console.error('Could not fit the embedded terminal', error);
      }
    });
    if (terminalElementRef.current) resizeObserver.observe(terminalElementRef.current);

    return () => {
      inputListener.dispose();
      resizeListener.dispose();
      resizeObserver.disconnect();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [onFilesystemChange]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.fontFamily = config.fontFamily;
    terminal.options.theme = {
      ...colors.ansi,
      background: colors.background,
      foreground: colors.foreground,
      cursor: colors.accent,
      selectionBackground: colors.selection,
    };
  }, [colors, config.fontFamily]);

  useEffect(() => {
    let disposed = false;
    mountedRef.current = true;
    const sessionId = sessionIdRef.current;

    listenersPromiseRef.current = Promise.all([
      onTerminalOutput((payload) => {
        if (payload.sessionId === sessionId) {
          terminalRef.current?.write(new Uint8Array(payload.data));
        }
      }),
      onTerminalExit((payload) => {
        if (payload.sessionId !== sessionId) return;
        startedRef.current = false;
        startPromiseRef.current = null;
        setShellName('Terminal');
        if (payload.code !== null && payload.code !== 0) {
          terminalRef.current?.writeln(`\r\n\x1b[33mShell exited with code ${payload.code}.\x1b[0m`);
        }
      }),
      onTerminalError((payload) => {
        if (payload.sessionId === sessionId) {
          terminalRef.current?.writeln(`\r\n\x1b[31m${payload.message}\x1b[0m`);
        }
      }),
    ]).then((unlisteners) => {
      if (disposed) unlisteners.forEach((unlisten) => unlisten());
      else unlistenRef.current = unlisteners;
    });

    return () => {
      disposed = true;
      mountedRef.current = false;
      unlistenRef.current.forEach((unlisten) => unlisten());
      unlistenRef.current = [];
      void (async () => {
        await startPromiseRef.current?.catch(() => undefined);
        if (startedRef.current) {
          await terminalClose(sessionId).catch((error: unknown) => {
            console.error('Could not close the embedded terminal', error);
          });
        }
        startedRef.current = false;
      })();
    };
  }, []);

  const ensureTerminalStarted = useCallback(async () => {
    if (startedRef.current) return;
    if (!startPromiseRef.current) {
      startPromiseRef.current = (async () => {
        await listenersPromiseRef.current;
        if (!mountedRef.current) throw new Error('Terminal is no longer available.');
        const fitAddon = fitAddonRef.current;
        const terminal = terminalRef.current;
        if (!hiddenRef.current && fitAddon) fitAddon.fit();
        const shell = await terminalStart(
          sessionIdRef.current,
          workspacePath,
          terminal?.cols || 80,
          terminal?.rows || 24,
        );
        if (!mountedRef.current) {
          await terminalClose(sessionIdRef.current);
          return;
        }
        startedRef.current = true;
        lastWorkspaceRef.current = workspacePath;
        setShellName(shell);
      })().catch((error: unknown) => {
        startPromiseRef.current = null;
        throw error;
      });
    }
    await startPromiseRef.current;
  }, [workspacePath]);

  useEffect(() => {
    if (hidden) return;
    void ensureTerminalStarted().catch((error: unknown) => {
      terminalRef.current?.writeln(`\x1b[31mCould not start terminal: ${String(error)}\x1b[0m`);
    });
    requestAnimationFrame(() => {
      try {
        fitAddonRef.current?.fit();
        terminalRef.current?.focus();
      } catch (error) {
        console.error('Could not fit the embedded terminal', error);
      }
    });
  }, [ensureTerminalStarted, hidden]);

  useEffect(() => {
    if (!workspacePath || workspacePath === lastWorkspaceRef.current || !startedRef.current) return;
    lastWorkspaceRef.current = workspacePath;
    void terminalSetDirectory(sessionIdRef.current, workspacePath).catch((error: unknown) => {
      terminalRef.current?.writeln(`\r\n\x1b[31mCould not change terminal directory: ${String(error)}\x1b[0m`);
    });
  }, [workspacePath]);

  const handleRun = useCallback(async () => {
    if (!file || isStarting) return;
    setIsStarting(true);
    try {
      if (!await onSaveFile(file.id)) return;
      await ensureTerminalStarted();
      await inputQueueRef.current;
      await terminalRunCode(sessionIdRef.current, file.path, file.language);
      onFilesystemChange();
    } catch (error) {
      terminalRef.current?.writeln(`\r\n\x1b[31mCould not run ${file.name}: ${String(error)}\x1b[0m`);
    } finally {
      setIsStarting(false);
    }
  }, [ensureTerminalStarted, file, isStarting, onFilesystemChange, onSaveFile]);

  useEffect(() => {
    if (runRequest === processedRunRequest.current) return;
    processedRunRequest.current = runRequest;
    void handleRun();
  }, [handleRun, runRequest]);

  const handleStop = () => {
    if (!startedRef.current) return;
    void terminalInterrupt(sessionIdRef.current).catch((error: unknown) => {
      terminalRef.current?.writeln(`\r\n\x1b[31mCould not interrupt terminal process: ${String(error)}\x1b[0m`);
    });
  };

  return (
    <div className="terminal-panel" hidden={hidden}>
      <div className="terminal-toolbar">
        <span>Terminal - {shellName.toUpperCase()}</span>
        <div className="terminal-toolbar-actions">
          <button type="button" onClick={() => terminalRef.current?.clear()} title="Clear terminal" aria-label="Clear terminal">
            <Eraser size={13} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => void handleRun()} disabled={!file || isStarting} title="Run active file">
            {isStarting ? 'Starting…' : 'Run Code'}
          </button>
          <button type="button" onClick={handleStop} title="Send Ctrl+C to the terminal">
            <Square size={12} aria-hidden="true" />
            Stop
          </button>
          <button type="button" onClick={onClose} aria-label="Hide terminal" title="Hide terminal">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="terminal-emulator" ref={terminalElementRef} />
    </div>
  );
}
