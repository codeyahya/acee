import {
  lspSend,
  lspResolveProjectRoot,
  lspStart,
  lspStop,
  onLspError,
  onLspResponse,
  type JsonValue,
  type LspMessage,
} from './tauri';

export type LspLanguageId = 'algo' | 'python' | 'cpp' | 'rust' | 'go' | 'java' | 'csharp' | 'kotlin' | 'swift' | 'ruby';

export interface LspStatus {
  languageId: LspLanguageId;
  workspacePath: string;
  state: 'starting' | 'ready' | 'error' | 'stopped';
  message?: string;
}

interface PendingRequest {
  resolve: (value: JsonValue) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface OpenDocument {
  text: string;
  version: number;
  opened: boolean;
  languageId: string;
}

type DiagnosticHandler = (params: Record<string, JsonValue>) => void;
type StatusHandler = (status: LspStatus) => void;

const clients = new Map<string, LspClient>();
const statusHandlers = new Set<StatusHandler>();
const projectRoots = new Map<string, Promise<string>>();

const serverNames: Record<LspLanguageId, string> = {
  algo: 'Algo',
  python: 'Pyright',
  cpp: 'clangd',
  rust: 'rust-analyzer',
  go: 'gopls',
  java: 'Eclipse JDT LS',
  csharp: 'OmniSharp',
  kotlin: 'Kotlin Language Server',
  swift: 'SourceKit-LSP',
  ruby: 'Ruby LSP',
};

function emitStatus(status: LspStatus) {
  for (const handler of statusHandlers) handler(status);
}

export function getLspLanguageId(languageId: string): LspLanguageId | null {
  switch (languageId) {
    case 'algo':
    case 'python':
    case 'cpp':
    case 'rust':
    case 'go':
    case 'java':
    case 'csharp':
    case 'kotlin':
    case 'swift':
    case 'ruby':
      return languageId;
    case 'c':
      return 'cpp';
    default:
      return null;
  }
}

export function getLspServerName(languageId: string): string {
  const serverLanguageId = getLspLanguageId(languageId);
  return serverLanguageId ? serverNames[serverLanguageId] : 'Language server';
}

export function resolveLspProjectRoot(
  languageId: string,
  workspacePath: string,
  filePath: string,
): Promise<string> {
  const serverLanguageId = getLspLanguageId(languageId);
  if (!serverLanguageId || serverLanguageId !== 'rust') return Promise.resolve(workspacePath);
  const key = `${workspacePath.toLowerCase()}:${filePath.toLowerCase()}`;
  let projectRoot = projectRoots.get(key);
  if (!projectRoot) {
    projectRoot = lspResolveProjectRoot(serverLanguageId, workspacePath, filePath).catch((error: unknown) => {
      projectRoots.delete(key);
      throw error;
    });
    projectRoots.set(key, projectRoot);
  }
  return projectRoot;
}

export function subscribeLspStatus(handler: StatusHandler): () => void {
  statusHandlers.add(handler);
  return () => statusHandlers.delete(handler);
}

export function getLspClient(
  languageId: string,
  workspacePath: string,
  rootUri: string,
  projectRootPath = workspacePath,
): LspClient {
  const serverLanguageId = getLspLanguageId(languageId);
  if (!serverLanguageId) throw new Error(`No LSP client is configured for ${languageId}.`);
  const normalizedWorkspacePath = workspacePath.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  const normalizedProjectRoot = projectRootPath.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  const key = `${serverLanguageId}:${normalizedWorkspacePath}:${normalizedProjectRoot}`;
  let client = clients.get(key);
  if (!client) {
    client = new LspClient(
      serverLanguageId,
      workspacePath,
      projectRootPath,
      rootUri,
      `${key}:${crypto.randomUUID()}`,
    );
    clients.set(key, client);
  }
  return client;
}

export async function stopAllLspClients(): Promise<void> {
  await Promise.all([...clients.values()].map((client) => client.stop()));
  clients.clear();
}

export class LspClient {
  private startPromise: Promise<void> | null = null;
  private serverStarted = false;
  private unlistenPromise: Promise<Array<() => void>> | null = null;
  private nextRequestId = 0;
  private readonly pending = new Map<number | string, PendingRequest>();
  private readonly documents = new Map<string, OpenDocument>();
  private readonly diagnosticHandlers = new Set<DiagnosticHandler>();
  private documentQueue: Promise<void> = Promise.resolve();

  constructor(
    readonly languageId: LspLanguageId,
    private readonly workspacePath: string,
    private readonly projectRootPath: string,
    private readonly rootUri: string,
    readonly sessionId: string,
  ) {}

  async start(): Promise<void> {
    if (!this.startPromise) {
      this.updateStatus('starting');
      this.startPromise = this.initialize().catch(async (error: unknown) => {
        const message = String(error);
        this.updateStatus('error', message);
        if (this.serverStarted) {
          try {
            await lspStop(this.sessionId);
          } catch (stopError) {
            console.error('Could not stop failed language server session', stopError);
          } finally {
            this.serverStarted = false;
          }
        }
        this.startPromise = null;
        throw error;
      });
    }
    return this.startPromise;
  }

  subscribeDiagnostics(handler: DiagnosticHandler): () => void {
    this.diagnosticHandlers.add(handler);
    return () => this.diagnosticHandlers.delete(handler);
  }

  openDocument(uri: string, text: string, languageId: string): Promise<void> {
    const document: OpenDocument = { text, version: 1, opened: false, languageId };
    this.documents.set(uri, document);
    return this.enqueueDocumentOperation(async () => {
      await this.start();
      if (this.documents.get(uri) !== document) return;
      if (document.opened) return;
      await this.sendNotification('textDocument/didOpen', {
        textDocument: {
          uri,
          languageId: document.languageId,
          version: document.version,
          text: document.text,
        },
      });
      document.opened = true;
    });
  }

  changeDocument(uri: string, text: string): Promise<void> {
    const document = this.documents.get(uri);
    if (!document) return Promise.resolve();
    document.text = text;
    return this.enqueueDocumentOperation(async () => {
      if (this.documents.get(uri) !== document || !document.opened) return;
      document.version += 1;
      await this.sendNotification('textDocument/didChange', {
        textDocument: { uri, version: document.version },
        contentChanges: [{ text: document.text }],
      });
    });
  }

  closeDocument(uri: string): Promise<void> {
    const document = this.documents.get(uri);
    if (!document) return Promise.resolve();
    this.documents.delete(uri);
    return this.enqueueDocumentOperation(async () => {
      if (document.opened) {
        await this.sendNotification('textDocument/didClose', { textDocument: { uri } });
        document.opened = false;
      }
    });
  }

  async request(method: string, params: JsonValue): Promise<JsonValue> {
    await this.start();
    try {
      return await this.requestRaw(method, params);
    } catch (error) {
      this.reportError(String(error));
      throw error;
    }
  }

  reportError(message: string): void {
    this.updateStatus('error', message);
  }

  async stop(): Promise<void> {
    try {
      await this.startPromise;
    } catch {
      // Startup failures are already surfaced through the status event.
    }

    await this.documentQueue;
    for (const [uri, document] of this.documents) {
      if (document.opened) {
        try {
          await this.sendNotification('textDocument/didClose', { textDocument: { uri } });
        } catch (error) {
          this.reportError(`Could not close document in ${serverNames[this.languageId]}: ${String(error)}`);
        }
      }
    }
    this.documents.clear();

    if (this.serverStarted) {
      try {
        await this.requestRaw('shutdown', null, 1500);
        await this.sendNotification('exit', null);
      } catch {
        // The process is stopped below even if graceful shutdown fails.
      } finally {
        try {
          await lspStop(this.sessionId);
        } catch (error) {
          this.reportError(`Could not stop ${serverNames[this.languageId]}: ${String(error)}`);
        } finally {
          this.serverStarted = false;
        }
      }
    }

    for (const request of this.pending.values()) {
      clearTimeout(request.timeout);
      request.reject(new Error('Language server session stopped.'));
    }
    this.pending.clear();
    const unlisteners = await this.unlistenPromise;
    for (const unlisten of unlisteners ?? []) unlisten();
    this.unlistenPromise = null;
    this.startPromise = null;
    this.updateStatus('stopped');
  }

  private async initialize(): Promise<void> {
    await this.ensureListeners();
    await lspStart(this.languageId, this.projectRootPath, this.sessionId);
    this.serverStarted = true;
    await this.requestRaw('initialize', {
      processId: null,
      clientInfo: { name: 'ACE++', version: '0.1.0' },
      rootUri: this.rootUri,
      rootPath: this.projectRootPath,
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        textDocument: {
          synchronization: { dynamicRegistration: false, didSave: false },
          completion: {
            completionItem: {
              snippetSupport: false,
              documentationFormat: ['markdown', 'plaintext'],
            },
          },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          publishDiagnostics: { relatedInformation: true },
          definition: {},
          references: {},
          signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: false } } },
        },
        workspace: {
          workspaceFolders: true,
          configuration: true,
          applyEdit: true,
        },
      },
      workspaceFolders: [{ uri: this.rootUri, name: this.projectRootPath }],
    });
    await this.sendNotification('initialized', {});
    for (const [uri, document] of this.documents) {
      await this.sendNotification('textDocument/didOpen', {
        textDocument: {
          uri,
          languageId: document.languageId,
          version: document.version,
          text: document.text,
        },
      });
      document.opened = true;
    }
    this.updateStatus('ready');
  }

  private async ensureListeners(): Promise<void> {
    if (!this.unlistenPromise) {
      this.unlistenPromise = Promise.all([
        onLspResponse((payload) => {
          if (payload.sessionId === this.sessionId) this.handleMessage(payload.message);
        }),
        onLspError((payload) => {
          if (payload.sessionId === this.sessionId) {
            this.serverStarted = false;
            this.startPromise = null;
            for (const document of this.documents.values()) document.opened = false;
            this.updateStatus('error', payload.message);
            this.rejectPending(new Error(payload.message));
          }
        }),
      ]);
    }
    await this.unlistenPromise;
  }

  private handleMessage(message: LspMessage): void {
    if (message.method === 'textDocument/publishDiagnostics' && isRecord(message.params)) {
      for (const handler of this.diagnosticHandlers) handler(message.params);
      return;
    }

    if (message.method && message.id !== undefined) {
      void this.respondToServerRequest(message);
      return;
    }

    if (message.id !== undefined) {
      const request = this.pending.get(message.id);
      if (!request) return;
      clearTimeout(request.timeout);
      this.pending.delete(message.id);
      if (message.error) {
        request.reject(new Error(message.error.message));
      } else {
        request.resolve(message.result ?? null);
      }
    }
  }

  private async respondToServerRequest(message: LspMessage): Promise<void> {
    if (message.id === undefined || !message.method) return;
    const params = isRecord(message.params) ? message.params : {};
    let result: JsonValue;
    switch (message.method) {
      case 'workspace/configuration': {
        const items = Array.isArray(params.items) ? params.items : [];
        result = items.map(() => null);
        break;
      }
      case 'workspace/workspaceFolders':
        result = [{ uri: this.rootUri, name: this.projectRootPath }];
        break;
      case 'workspace/applyEdit':
        result = { applied: false };
        break;
      case 'client/registerCapability':
      case 'window/workDoneProgress/create':
      case 'window/showMessageRequest':
      case 'window/showDocument':
      case 'workspace/semanticTokens/refresh':
      case 'workspace/codeLens/refresh':
      case 'workspace/inlayHint/refresh':
      case 'workspace/diagnostic/refresh':
        result = null;
        break;
      default:
        await lspSend(this.sessionId, {
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32601, message: `Unsupported server request: ${message.method}` },
        });
        return;
    }

    await lspSend(this.sessionId, { jsonrpc: '2.0', id: message.id, result });
  }

  private requestRaw(method: string, params: JsonValue, timeoutMs = 15000): Promise<JsonValue> {
    const id = ++this.nextRequestId;
    return new Promise<JsonValue>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${serverNames[this.languageId]} request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timeout });
      void lspSend(this.sessionId, { jsonrpc: '2.0', id, method, params }).catch((error: unknown) => {
        const request = this.pending.get(id);
        if (!request) return;
        clearTimeout(request.timeout);
        this.pending.delete(id);
        request.reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  private async sendNotification(method: string, params: JsonValue): Promise<void> {
    await lspSend(this.sessionId, { jsonrpc: '2.0', method, params });
  }

  private enqueueDocumentOperation(operation: () => Promise<void>): Promise<void> {
    const result = this.documentQueue.then(operation);
    this.documentQueue = result.catch((error: unknown) => {
      this.updateStatus('error', `Document sync failed: ${String(error)}`);
    });
    return result;
  }

  private updateStatus(state: LspStatus['state'], message?: string): void {
    emitStatus({
      languageId: this.languageId,
      workspacePath: this.workspacePath,
      state,
      ...(message ? { message } : {}),
    });
  }

  private rejectPending(error: Error): void {
    for (const request of this.pending.values()) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    this.pending.clear();
  }
}

function isRecord(value: JsonValue | undefined): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
