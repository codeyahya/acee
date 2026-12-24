// @author codex
// @description Native ACE++ conversation panel for the official Codex App Server.
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Check,
  CircleStop,
  ExternalLink,
  Home,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  X,
} from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import {
  codexRequest,
  codexRespond,
  codexStatus,
  onCodexMessage,
  onCodexStatus,
  openCodexAuthUrl,
  openCodexUrl,
  type CodexJson,
  type CodexMessage,
} from "../services/codex";

type JsonObject = { [key: string]: CodexJson };
type ChatMessage = {
  id: string;
  role: "user" | "assistant" | "activity";
  text: string;
  detail?: CodexJson;
};
type Thread = {
  id: string;
  name?: string | null;
  preview?: string;
  updatedAt?: number;
};
type Approval = { id: number | string; method: string; params: JsonObject };
const object = (value: CodexJson | undefined): JsonObject =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};
const textFromItem = (item: CodexJson | undefined): string => {
  const value = object(item);
  if (typeof value.text === "string") return value.text;
  const content = Array.isArray(value.content) ? value.content : [];
  return content
    .map((entry) => {
      const part = object(entry);
      return typeof part.text === "string" ? part.text : "";
    })
    .join("");
};
function visibleLinkText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(visibleLinkText).join("");
  if (isValidElement<{ children?: ReactNode }>(node))
    return visibleLinkText(node.props.children);
  return "";
}

function localFileLinkPath(href: string, workspacePath: string | null): string | null {
  const value = href.trim();
  if (!value || value.startsWith("#")) return null;

  if (/^file:/i.test(value)) {
    try {
      const target = new URL(value);
      if (target.protocol !== "file:") return null;
      const pathname = decodeURIComponent(target.pathname);
      if (/^[A-Za-z]$/.test(target.hostname) && pathname.startsWith("/:"))
        return `${target.hostname}:${pathname.slice(2)}`;
      if (target.hostname)
        return `\\\\${target.hostname}${pathname.replaceAll("/", "\\")}`;
      return pathname
        .replace(/^\/([A-Za-z]:[\\/])/, "$1")
        .replace(/#L?\d+(?:-L?\d+)?$/, "");
    } catch {
      return null;
    }
  }

  const pathValue = value.split(/[?#]/, 1)[0].replace(/:\d+(?::\d+)?$/, "");
  if (/^[A-Za-z]:[\\/]/.test(pathValue) || pathValue.startsWith("\\\\"))
    return pathValue;
  if (/^\/[A-Za-z]:[\\/]/.test(pathValue)) return pathValue.slice(1);
  if (/^[a-z][a-z\d+.-]*:/i.test(pathValue) || !workspacePath) return null;

  try {
    return decodeURIComponent(pathValue);
  } catch {
    return pathValue;
  }
}

export default function CodexPanel({
  workspacePath,
  activeFilePath,
  onOpenFile,
  onClose,
}: {
  workspacePath: string | null;
  activeFilePath: string | null;
  onOpenFile: (path: string) => void;
  onClose: () => void;
}) {
  const [version, setVersion] = useState("checking");
  const [connected, setConnected] = useState(false);
  const [account, setAccount] = useState<JsonObject | null>(null);
  const [loginId, setLoginId] = useState("");
  const [loginPending, setLoginPending] = useState(false);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadCursor, setThreadCursor] = useState<string | null>(null);
  const [threadSearch, setThreadSearch] = useState("");
  const [threadSearchResults, setThreadSearchResults] = useState<Thread[] | null>(null);
  const [threadSearchCursor, setThreadSearchCursor] = useState<string | null>(null);
  const [threadSearchLoading, setThreadSearchLoading] = useState(false);
  const [section, setSection] = useState<"home" | "chats">("home");
  const [chatScrollRequest, setChatScrollRequest] = useState(0);
  const [usage, setUsage] = useState<JsonObject | null>(null);
  const [usageUpdatedAt, setUsageUpdatedAt] = useState<number | null>(null);
  const [usageError, setUsageError] = useState("");
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageThreshold, setUsageThreshold] = useState(() => {
    const saved = localStorage.getItem("ace.codex.usageThreshold");
    const value = saved === null ? 55 : Number(saved);
    return Number.isInteger(value) && value >= 0 && value <= 100 ? value : 55;
  });
  const [showUsageSettings, setShowUsageSettings] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [turnId, setTurnId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [models, setModels] = useState<JsonObject[]>([]);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [composer, setComposer] = useState("");
  const [busy, setBusy] = useState(false);
  const [includeActiveFile, setIncludeActiveFile] = useState(false);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [error, setError] = useState("");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (section !== "chats") return;
    const frame = requestAnimationFrame(() => {
      const conversation = conversationRef.current;
      if (conversation) conversation.scrollTop = conversation.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [chatScrollRequest, section]);
  const accountDetails = object(account?.account);
  const signedIn = Boolean(accountDetails.type);
  const markdownComponents = useMemo<Components>(() => ({
    pre({ children, node: _node, ...props }) {
      const code = Children.toArray(children)
        .map((child) => {
          if (isValidElement<{ children?: ReactNode }>(child))
            return typeof child.props.children === "string"
              ? child.props.children
              : "";
          return "";
        })
        .join("");
      return (
        <div className="codex-code-block">
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(code)}
          >
            Copy
          </button>
          <pre {...props}>{children}</pre>
        </div>
      );
    },
    a({ children, href }) {
      return (
        <a
          href={href}
          onClick={(event) => {
            event.preventDefault();
            let target: URL | null = null;
            try {
              target = new URL(href ?? "");
            } catch {
              // Relative file links are not valid absolute URLs.
            }
            if (target?.protocol === "https:") {
              void openCodexUrl(target.toString()).catch(() => undefined);
              return;
            }
            const linkedPath = href ? localFileLinkPath(href, workspacePath) : null;
            const label = visibleLinkText(children).trim();
            const labelLooksLikePath =
              /[\\/]/.test(label) || /^[A-Za-z]:/.test(label) || /\.[A-Za-z0-9]{1,16}$/.test(label);
            const filePath = linkedPath ?? (
              labelLooksLikePath ? localFileLinkPath(label, workspacePath) : null
            );
            if (filePath) {
              onOpenFile(filePath);
              return;
            }
          }}
        >
          {children}
        </a>
      );
    },
  }), [onOpenFile, workspacePath]);

  const refreshAccount = useCallback(async () => {
    try {
      setAccount(
        object(await codexRequest("account/read", { refreshToken: false })),
      );
    } catch (failure) {
      setError(String(failure));
    }
  }, []);
  const refreshThreads = useCallback(async () => {
    try {
      const response = object(
        await codexRequest("thread/list", {
          limit: 50,
          sortKey: "updated_at",
          sourceKinds: [],
        }),
      );
      setThreads(
        (Array.isArray(response.data) ? response.data : []).map(
          (item) => object(item) as unknown as Thread,
        ),
      );
      setThreadCursor(
        typeof response.nextCursor === "string" ? response.nextCursor : null,
      );
    } catch (failure) {
      setError(String(failure));
    }
  }, []);
  const loadMoreThreads = useCallback(async () => {
    if (!threadCursor) return;
    try {
      const response = object(
        await codexRequest("thread/list", {
          cursor: threadCursor,
          limit: 50,
          sortKey: "updated_at",
          sourceKinds: [],
        }),
      );
      const page = (Array.isArray(response.data) ? response.data : []).map(
        (item) => object(item) as unknown as Thread,
      );
      setThreads((current) => {
        const ids = new Set(current.map((thread) => thread.id));
        return [...current, ...page.filter((thread) => !ids.has(thread.id))];
      });
      setThreadCursor(
        typeof response.nextCursor === "string" ? response.nextCursor : null,
      );
    } catch (failure) {
      setError(String(failure));
    }
  }, [threadCursor]);
  const searchThreads = useCallback(async (term: string, cursor?: string) => {
    if (!term.trim()) {
      setThreadSearchResults(null);
      setThreadSearchCursor(null);
      return;
    }
    setThreadSearchLoading(true);
    try {
      const response = object(
        await codexRequest("thread/search", {
          searchTerm: term.trim(),
          limit: 50,
          sortKey: "updated_at",
          sortDirection: "desc",
          sourceKinds: [],
          ...(cursor ? { cursor } : {}),
        }),
      );
      const page = (Array.isArray(response.data) ? response.data : []).map((row) => {
        const result = object(row);
        const thread = object(result.thread) as unknown as Thread;
        return { ...thread, preview: String(result.snippet ?? thread.preview ?? "") };
      });
      setThreadSearchResults((current) =>
        cursor && current ? [...current, ...page] : page,
      );
      setThreadSearchCursor(
        typeof response.nextCursor === "string" ? response.nextCursor : null,
      );
    } catch (failure) {
      setThreadSearchResults([]);
      setThreadSearchCursor(null);
      setError(`Conversation search failed: ${String(failure)}`);
    } finally {
      setThreadSearchLoading(false);
    }
  }, []);
  const refreshUsage = useCallback(async () => {
    setUsageLoading(true);
    try {
      const response = object(
        await codexRequest("account/rateLimits/read", {}),
      );
      setUsage(response);
      setUsageUpdatedAt(Date.now());
      setUsageError("");
    } catch (failure) {
      setUsageError(String(failure));
    } finally {
      setUsageLoading(false);
    }
  }, []);
  const loadModels = useCallback(async () => {
    try {
      const response = object(
        await codexRequest("model/list", { limit: 100, includeHidden: false }),
      );
      const entries = (Array.isArray(response.data) ? response.data : []).map(
        object,
      );
      setModels(entries);
      const preferred =
        entries.find((entry) => entry.isDefault === true) ?? entries[0];
      if (preferred)
        setModel((current) =>
          entries.some((entry) => String(entry.model ?? entry.id) === current)
            ? current
            : String(preferred.model ?? preferred.id ?? ""),
        );
    } catch {
      /* model discovery can require authentication */
    }
  }, [model]);

  const handleProtocolMessage = useCallback(
    (message: CodexMessage) => {
      const method = message.method ?? "";
      const params = object(message.params);
      const eventThreadId =
        typeof params.threadId === "string"
          ? params.threadId
          : typeof object(params.turn).threadId === "string"
            ? String(object(params.turn).threadId)
            : "";
      if (eventThreadId && threadId && eventThreadId !== threadId) return;
      if (method === "account/updated") void refreshAccount();
      if (method === "account/rateLimits/updated") void refreshUsage();
      if (method === "account/login/completed") {
        const success = params.success === true;
        setLoginPending(false);
        setLoginId("");
        setError(
          success
            ? ""
            : String(params.error ?? "ChatGPT sign-in did not complete."),
        );
        if (success) {
          void refreshAccount();
          void loadModels();
          void refreshThreads();
        }
      }
      if (method === "item/agentMessage/delta") {
        const itemId = String(params.itemId ?? "assistant");
        const delta = String(params.delta ?? "");
        setMessages((current) => {
          const index = current.findIndex((item) => item.id === itemId);
          if (index < 0)
            return [...current, { id: itemId, role: "assistant", text: delta }];
          return current.map((item) =>
            item.id === itemId ? { ...item, text: item.text + delta } : item,
          );
        });
      }
      if (method === "item/commandExecution/outputDelta") {
        const itemId = String(params.itemId ?? "command");
        const delta = String(params.delta ?? "");
        setMessages((current) => {
          const index = current.findIndex((item) => item.id === itemId);
          if (index < 0)
            return [...current, { id: itemId, role: "activity", text: delta }];
          return current.map((item) =>
            item.id === itemId ? { ...item, text: item.text + delta } : item,
          );
        });
      }
      if (method === "item/started" || method === "item/completed") {
        const item = object(params.item);
        const kind = String(item.type ?? "Agent activity");
        if (kind === "reasoning") return;
        if (kind === "agentMessage" && method === "item/completed") {
          const id = String(item.id ?? "assistant");
          setMessages((current) => {
            const text =
              typeof item.text === "string"
                ? item.text
                : (current.find((entry) => entry.id === id)?.text ?? "");
            const index = current.findIndex((entry) => entry.id === id);
            return index < 0
              ? [...current, { id, role: "assistant", text }]
              : current.map((entry) =>
                  entry.id === id ? { ...entry, text } : entry,
                );
          });
          return;
        }
        if (kind === "agentMessage" || kind === "userMessage") return;
        const title =
          kind === "commandExecution"
            ? String(item.command ?? "Command execution")
            : kind === "fileChange"
              ? "File changes"
              : kind;
        const id = String(item.id ?? crypto.randomUUID());
        setMessages((current) => {
          const existing = current.find((entry) => entry.id === id);
          const activity = {
            id,
            role: "activity" as const,
            text: `${method === "item/started" ? "Started" : "Updated"}: ${title}`,
            detail: params.item,
          };
          return existing
            ? current.map((entry) =>
                entry.id === id
                  ? { ...activity, text: `${existing.text}\n${activity.text}` }
                  : entry,
              )
            : [...current, activity];
        });
        if (kind === "fileChange" && method === "item/completed")
          void refreshThreads();
      }
      if (method === "error")
        setError(
          String(object(params.error).message ?? "Codex reported an error."),
        );
      if (method === "turn/completed") {
        setBusy(false);
        const turn = object(params.turn);
        setTurnId(null);
        if (turn.status && turn.status !== "completed")
          setError(
            String(object(turn.error).message ?? `Codex turn ${turn.status}.`),
          );
        void refreshThreads();
      }
      if (
        message.id !== undefined &&
        (method.includes("requestApproval") ||
          method === "tool/requestUserInput" ||
          method === "mcpServer/elicitation/request")
      ) {
        setApproval({ id: message.id, method, params });
      }
    },
    [loadModels, refreshAccount, refreshThreads, refreshUsage, threadId],
  );

  useEffect(() => {
    let alive = true;
    let unlistenMessage: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    void (async () => {
      unlistenMessage = await onCodexMessage(handleProtocolMessage);
      unlistenStatus = await onCodexStatus((payload, isConnected) => {
        if (isConnected !== null) setConnected(isConnected);
        if (payload.message) setError(payload.message);
      });
      try {
        const result = await codexStatus();
        if (!alive) return;
        setVersion(result.version);
        setConnected(result.connected);
        await refreshAccount();
        await Promise.all([refreshThreads(), loadModels()]);
      } catch (failure) {
        if (alive) setError(String(failure));
      }
    })();
    return () => {
      alive = false;
      unlistenMessage?.();
      unlistenStatus?.();
    };
  }, [handleProtocolMessage, loadModels, refreshAccount, refreshThreads]);

  const selectedModel = useMemo(
    () => models.find((entry) => String(entry.model ?? entry.id) === model),
    [models, model],
  );
  const reasoningEfforts = Array.isArray(
    selectedModel?.supportedReasoningEfforts,
  )
    ? selectedModel.supportedReasoningEfforts
        .map(object)
        .filter((entry) => typeof entry.reasoningEffort === "string")
    : [];
  useEffect(() => {
    const values = reasoningEfforts.map((entry) =>
      String(entry.reasoningEffort),
    );
    if (!values.includes(effort))
      setEffort(
        String(selectedModel?.defaultReasoningEffort ?? values[0] ?? ""),
      );
  }, [effort, reasoningEfforts, selectedModel]);
  useEffect(() => {
    if (!workspacePath) return;
    const savedModel = localStorage.getItem(`ace.codex.model:${workspacePath}`);
    const savedEffort = localStorage.getItem(
      `ace.codex.effort:${workspacePath}`,
    );
    if (savedModel) setModel(savedModel);
    if (savedEffort) setEffort(savedEffort);
  }, [workspacePath]);
  useEffect(() => {
    localStorage.setItem("ace.codex.usageThreshold", String(usageThreshold));
  }, [usageThreshold]);
  useEffect(() => {
    if (!signedIn) return;
    void refreshUsage();
    const timer = window.setInterval(() => void refreshUsage(), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [refreshUsage, signedIn]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (threadSearch.trim()) void searchThreads(threadSearch);
      else setThreadSearchResults(null);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchThreads, threadSearch]);
  useEffect(() => {
    if (!workspacePath) return;
    if (model) localStorage.setItem(`ace.codex.model:${workspacePath}`, model);
    if (effort)
      localStorage.setItem(`ace.codex.effort:${workspacePath}`, effort);
  }, [effort, model, workspacePath]);

  const startLogin = async () => {
    setError("");
    setLoginPending(true);
    try {
      const result = object(
        await codexRequest("account/login/start", {
          type: "chatgpt",
          useHostedLoginSuccessPage: true,
          appBrand: "chatgpt",
        }),
      );
      if (typeof result.loginId === "string") setLoginId(result.loginId);
      if (typeof result.authUrl === "string")
        await openCodexAuthUrl(result.authUrl);
      else {
        setLoginPending(false);
        setError("Codex did not return a ChatGPT sign-in URL.");
      }
    } catch (failure) {
      setLoginPending(false);
      setError(String(failure));
    }
  };
  const cancelLogin = async () => {
    if (!loginId) return;
    try {
      await codexRequest("account/login/cancel", { loginId });
      setLoginPending(false);
      setLoginId("");
    } catch (failure) {
      setError(String(failure));
    }
  };
  const startThread = async () => {
    if (!workspacePath) {
      setError("Open a project folder before starting an agent conversation.");
      return;
    }
    try {
      const params: JsonObject = {
        cwd: workspacePath,
        approvalPolicy: "on-request",
        sandbox: "workspace-write",
        serviceName: "acepp",
      };
      if (model) params.model = model;
      const result = object(await codexRequest("thread/start", params));
      const thread = object(result.thread);
      const id = String(thread.id ?? "");
      if (!id) throw new Error("Codex did not return a conversation ID.");
      setThreadId(id);
      setTurnId(null);
      setHistoryCursor(null);
      setMessages([]);
      setError("");
      setSection("chats");
      requestAnimationFrame(() => composerRef.current?.focus());
      await refreshThreads();
    } catch (failure) {
      setError(String(failure));
    }
  };
  const selectThread = async (thread: Thread) => {
    try {
      await codexRequest("thread/resume", {
        threadId: thread.id,
        excludeTurns: true,
      });
      setThreadId(thread.id);
      setTurnId(null);
      const page = object(
        await codexRequest("thread/turns/list", {
          threadId: thread.id,
          limit: 50,
          sortDirection: "asc",
          itemsView: "full",
        }),
      );
      const history = Array.isArray(page.data) ? page.data : [];
      setHistoryCursor(
        typeof page.nextCursor === "string" ? page.nextCursor : null,
      );
      const restored: ChatMessage[] = [];
      for (const turnEntry of history) {
        const turn = object(turnEntry);
        for (const itemValue of Array.isArray(turn.items) ? turn.items : []) {
          const item = object(itemValue);
          if (item.type === "userMessage")
            restored.push({
              id: String(item.id),
              role: "user",
              text: textFromItem(itemValue),
            });
          if (item.type === "agentMessage")
            restored.push({
              id: String(item.id),
              role: "assistant",
              text: textFromItem(itemValue),
            });
          if (item.type === "commandExecution" || item.type === "fileChange")
            restored.push({
              id: String(item.id),
              role: "activity",
              text:
                item.type === "commandExecution"
                  ? String(item.command ?? "Command")
                  : "File changes",
              detail: itemValue,
            });
        }
      }
      setMessages(restored);
      if (workspacePath)
        localStorage.setItem(
          `ace.codex.lastThread:${workspacePath}`,
          thread.id,
        );
      setSection("chats");
      requestAnimationFrame(() => composerRef.current?.focus());
    } catch (failure) {
      setError(String(failure));
    }
  };
  const renameThread = async (thread: Thread) => {
    const name = window.prompt("Conversation name", thread.name ?? "");
    if (!name?.trim()) return;
    try {
      await codexRequest("thread/name/set", {
        threadId: thread.id,
        name: name.trim(),
      });
      await refreshThreads();
    } catch (failure) {
      setError(String(failure));
    }
  };
  const archiveThread = async (thread: Thread) => {
    try {
      await codexRequest("thread/archive", { threadId: thread.id });
      if (thread.id === threadId) {
        setThreadId(null);
        setMessages([]);
      }
      await refreshThreads();
    } catch (failure) {
      setError(String(failure));
    }
  };
  const forkThread = async (thread: Thread) => {
    try {
      const result = object(
        await codexRequest("thread/fork", {
          threadId: thread.id,
          cwd: workspacePath,
        }),
      );
      const forked = object(result.thread);
      if (typeof forked.id !== "string")
        throw new Error("Codex did not return the forked conversation.");
      await refreshThreads();
      await selectThread(forked as unknown as Thread);
    } catch (failure) {
      setError(String(failure));
    }
  };
  const deleteThread = async (thread: Thread) => {
    if (
      !window.confirm(
        `Delete “${thread.name || thread.preview || "this conversation"}” from Codex history?`,
      )
    )
      return;
    try {
      await codexRequest("thread/delete", { threadId: thread.id });
      if (thread.id === threadId) {
        setThreadId(null);
        setMessages([]);
        setSection("home");
      }
      await refreshThreads();
    } catch (failure) {
      setError(String(failure));
    }
  };
  const loadOlderHistory = async () => {
    if (!threadId || !historyCursor) return;
    try {
      const page = object(
        await codexRequest("thread/turns/list", {
          threadId,
          cursor: historyCursor,
          limit: 50,
          sortDirection: "asc",
          itemsView: "full",
        }),
      );
      const restored: ChatMessage[] = [];
      for (const turnEntry of Array.isArray(page.data) ? page.data : []) {
        const turn = object(turnEntry);
        for (const itemValue of Array.isArray(turn.items) ? turn.items : []) {
          const item = object(itemValue);
          if (item.type === "userMessage")
            restored.push({
              id: String(item.id),
              role: "user",
              text: textFromItem(itemValue),
            });
          if (item.type === "agentMessage")
            restored.push({
              id: String(item.id),
              role: "assistant",
              text: textFromItem(itemValue),
            });
          if (item.type === "commandExecution" || item.type === "fileChange")
            restored.push({
              id: String(item.id),
              role: "activity",
              text:
                item.type === "commandExecution"
                  ? String(item.command ?? "Command")
                  : "File changes",
              detail: itemValue,
            });
        }
      }
      setMessages((current) => [...restored, ...current]);
      setHistoryCursor(
        typeof page.nextCursor === "string" ? page.nextCursor : null,
      );
    } catch (failure) {
      setError(String(failure));
    }
  };
  useEffect(() => {
    if (!workspacePath || threadId || threads.length === 0) return;
    const saved = localStorage.getItem(`ace.codex.lastThread:${workspacePath}`);
    const thread = saved
      ? threads.find((entry) => entry.id === saved)
      : undefined;
    if (thread) void selectThread(thread);
  }, [threadId, threads, workspacePath]);
  const send = async () => {
    const text = composer.trim();
    if (!text || busy) return;
    if (!workspacePath) {
      setError("Open a project folder before sending a Codex request.");
      return;
    }
    let activeId = threadId;
    try {
      if (!activeId) {
        const params: JsonObject = {
          cwd: workspacePath,
          approvalPolicy: "on-request",
          sandbox: "workspace-write",
          serviceName: "acepp",
        };
        if (model) params.model = model;
        const started = object(await codexRequest("thread/start", params));
        activeId = String(object(started.thread).id ?? "");
        if (!activeId)
          throw new Error("Codex did not return a conversation ID.");
        setThreadId(activeId);
        setHistoryCursor(null);
      }
      localStorage.setItem(`ace.codex.lastThread:${workspacePath}`, activeId);
      const prompt =
        includeActiveFile && activeFilePath
          ? `${text}\n\nActive file (explicitly shared by the user): ${activeFilePath}`
          : text;
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "user", text: prompt },
      ]);
      setComposer("");
      setBusy(true);
      setError("");
      const turnParams: JsonObject = {
        threadId: activeId,
        cwd: workspacePath,
        input: [{ type: "text", text: prompt }],
      };
      if (model) turnParams.model = model;
      if (effort) turnParams.effort = effort;
      const startedTurn = object(await codexRequest("turn/start", turnParams));
      const returnedTurnId = object(startedTurn.turn).id;
      if (typeof returnedTurnId === "string") setTurnId(returnedTurnId);
      await refreshThreads();
    } catch (failure) {
      setBusy(false);
      setError(String(failure));
    }
  };
  const interrupt = async () => {
    if (!threadId || !turnId) return;
    try {
      await codexRequest("turn/interrupt", { threadId, turnId });
    } catch (failure) {
      setError(String(failure));
    }
  };
  const decideApproval = async (accept: boolean) => {
    if (!approval) return;
    try {
      const decision = accept ? "accept" : "decline";
      await codexRespond(approval.id, { decision });
      setApproval(null);
    } catch (failure) {
      setError(String(failure));
    }
  };

  const planType =
    typeof accountDetails.planType === "string" ? accountDetails.planType : "";
  const accountType =
    typeof accountDetails.type === "string" ? accountDetails.type : "";
  const accountEmail =
    typeof accountDetails.email === "string" ? accountDetails.email : "";
  const visibleThreads = (threadSearchResults ?? threads).filter((thread) =>
    `${thread.name ?? ""} ${thread.preview ?? ""}`
      .toLocaleLowerCase()
      .includes(threadSearch.trim().toLocaleLowerCase()),
  );
  const rateLimits = object(usage?.rateLimits);
  const rateLimitsById = object(usage?.rateLimitsByLimitId);
  const usageBuckets = Object.entries(rateLimitsById).length
    ? Object.entries(rateLimitsById).map(([id, value]) => ({
        id,
        snapshot: object(value),
      }))
    : Object.keys(rateLimits).length
      ? [{ id: "codex", snapshot: rateLimits }]
      : [];
  const usageHasWindows = usageBuckets.some(({ snapshot }) =>
    (["primary", "secondary"] as const).some(
      (key) => typeof object(snapshot[key]).usedPercent === "number",
    ),
  );
  return (
    <section className="codex-panel" aria-label="Codex Agent">
      <header className="codex-panel-header">
        <div>
          <strong>Codex</strong>
          <span className={connected ? "codex-connected" : ""}>
            {connected ? `Connected · ${version}` : `Runtime ${version}`}
          </span>
        </div>
        <button
          className="codex-icon-button"
          title="Close Codex panel"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      {!signedIn ? (
        <div className="codex-auth-card">
          <h3>Sign in to Codex</h3>
          <p>
            Use your ChatGPT account through the official Codex authentication
            flow. ACE++ does not handle or display credentials.
          </p>
          {loginPending ? (
            <div className="codex-login-pending">
              <span>Waiting for ChatGPT sign-in in your browser…</span>
              {loginId && (
                <button onClick={() => void cancelLogin()}>
                  Cancel sign-in
                </button>
              )}
            </div>
          ) : (
            <button
              className="codex-primary-button"
              onClick={() => void startLogin()}
            >
              <ExternalLink size={15} /> Continue with ChatGPT
            </button>
          )}
        </div>
      ) : (
        <>
          <nav className="codex-nav" aria-label="Codex sections">
            <button
              className={section === "home" ? "active" : ""}
              onClick={() => setSection("home")}
            >
              <Home size={15} /> Home
            </button>
            <button
              className={section === "chats" ? "active" : ""}
              onClick={() => {
                setSection("chats");
                setChatScrollRequest((request) => request + 1);
              }}
            >
              <MessageSquare size={15} /> Chats
            </button>
            <button
              className="codex-nav-new"
              title="New conversation"
              aria-label="New conversation"
              onClick={() => void startThread()}
            >
              <MessageSquarePlus size={16} />
            </button>
          </nav>
          {section === "home" ? (
            <main className="codex-home">
              <header className="codex-home-heading">
                <div>
                  <h2>Home</h2>
                  <p>Your Codex conversations and account usage</p>
                </div>
                <button
                  className="codex-refresh"
                  title="Refresh usage and conversations"
                  onClick={() => {
                    void refreshThreads();
                    void refreshUsage();
                  }}
                >
                  <RefreshCw size={15} />
                </button>
              </header>
              <section className="codex-usage" aria-label="Codex usage">
                <div className="codex-usage-heading">
                  <div>
                    <h3>Usage</h3>
                    <span>
                      {usageLoading
                        ? "Refreshing…"
                        : usageUpdatedAt
                          ? usageError
                            ? `Cached · updated ${new Date(usageUpdatedAt).toLocaleTimeString()}`
                            : `Current · updated ${new Date(usageUpdatedAt).toLocaleTimeString()}`
                          : "Not available yet"}
                    </span>
                  </div>
                  <button
                    className="codex-icon-button"
                    title="Refresh usage"
                    aria-label="Refresh usage"
                    onClick={() => void refreshUsage()}
                    disabled={usageLoading}
                  >
                    <RefreshCw size={15} />
                  </button>
                </div>
                {usageHasWindows ? (
                  <div className="codex-usage-buckets">
                    {usageBuckets.flatMap(({ id, snapshot }) =>
                      (["primary", "secondary"] as const).flatMap((key) => {
                        const window = object(snapshot[key]);
                        if (typeof window.usedPercent !== "number") return [];
                        const used = Math.max(0, Math.min(100, window.usedPercent));
                        const reset =
                          typeof window.resetsAt === "number"
                            ? new Date(window.resetsAt * 1000).toLocaleString()
                            : "Not provided";
                        const thresholdReached = used >= usageThreshold;
                        return [
                          <div className="codex-usage-window" key={`${id}-${key}`}>
                            <div className="codex-usage-window-label">
                              <strong>{String(snapshot.limitName ?? id)}</strong>
                              <span>{key === "primary" ? "Primary window" : "Secondary window"}</span>
                            </div>
                            <div
                              className="codex-usage-progress"
                              role="progressbar"
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={used}
                              aria-label={`${used}% consumed`}
                            >
                              <span style={{ width: `${used}%` }} />
                            </div>
                            <div className="codex-usage-numbers">
                              <span>{window.usedPercent}% consumed</span>
                              <span>{Math.max(0, 100 - window.usedPercent)}% remaining</span>
                            </div>
                            <small>
                              {typeof window.windowDurationMins === "number"
                                ? `Window ${window.windowDurationMins >= 60 ? `${Math.round(window.windowDurationMins / 60)}h` : `${window.windowDurationMins}m`} · `
                                : ""}
                              Resets {reset}
                            </small>
                            {thresholdReached && (
                              <p className="codex-usage-warning" role="status">
                                Usage reached your {usageThreshold}% warning threshold. This is a warning only; Codex remains available.
                              </p>
                            )}
                          </div>,
                        ];
                      }),
                    )}
                  </div>
                ) : (
                  <p className="codex-usage-unavailable">
                    {usageError
                      ? "Current usage is unavailable from the Codex account. Threshold warnings are off."
                      : "Codex has not provided usage windows for this account. Threshold warnings are off."}
                  </p>
                )}
                {showUsageSettings && (
                  <label className="codex-usage-setting">
                    Warn when consumed usage reaches {usageThreshold}%
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={usageThreshold}
                      onChange={(event) => setUsageThreshold(Number(event.target.value))}
                      disabled={!usageHasWindows}
                    />
                    <small>This local warning never changes your account quota or blocks a turn.</small>
                  </label>
                )}
                <button
                  className="codex-usage-settings-toggle"
                  onClick={() => setShowUsageSettings((shown) => !shown)}
                >
                  <Settings2 size={14} /> {showUsageSettings ? "Hide usage settings" : "Usage settings"}
                </button>
              </section>
              <section className="codex-home-conversations">
                <div className="codex-home-list-heading">
                  <h3>Conversations</h3>
                  <button className="codex-new-thread" onClick={() => void startThread()}>
                    <MessageSquarePlus size={15} /> New
                  </button>
                </div>
                <label className="codex-thread-search">
                  <Search size={15} />
                  <input
                    value={threadSearch}
                    onChange={(event) => setThreadSearch(event.target.value)}
                    placeholder="Search conversations and messages"
                    aria-label="Search conversations"
                  />
                </label>
                <div className="codex-home-thread-list">
                  {visibleThreads.length === 0 ? (
                    <p className="codex-empty">
                      {threadSearch ? "No loaded conversations match." : "No conversations yet. Start a new chat to begin."}
                    </p>
                  ) : visibleThreads.map((thread) => (
                    <article key={thread.id} className={`codex-home-thread ${thread.id === threadId ? "selected" : ""}`}>
                      <button className="codex-home-thread-main" onClick={() => void selectThread(thread)}>
                        <strong>{thread.name || thread.preview || "New conversation"}</strong>
                        {thread.preview && thread.name && <span>{thread.preview}</span>}
                        <small>{typeof thread.updatedAt === "number" ? new Date(thread.updatedAt * 1000).toLocaleString() : "Activity time unavailable"}</small>
                      </button>
                      <details className="codex-thread-menu">
                        <summary aria-label={`Conversation actions for ${thread.name || "conversation"}`}><MoreHorizontal size={16} /></summary>
                        <div>
                          <button onClick={() => void renameThread(thread)}>Rename</button>
                          <button onClick={() => void forkThread(thread)}>Fork</button>
                          <button onClick={() => void archiveThread(thread)}>Archive</button>
                          <button onClick={() => void deleteThread(thread)}>Delete…</button>
                        </div>
                      </details>
                    </article>
                  ))}
                </div>
                {threadSearchLoading && <p className="codex-home-search-status">Searching Codex history…</p>}
                {(threadSearchResults ? threadSearchCursor : threadCursor) && (
                  <button className="codex-load-history" onClick={() => threadSearchResults && threadSearch.trim() ? void searchThreads(threadSearch, threadSearchCursor ?? undefined) : void loadMoreThreads()}>
                    Load more conversations
                  </button>
                )}
              </section>
            </main>
          ) : (
            <main className="codex-chat">
              <header className="codex-chat-header">
                <div>
                  <h2>{threads.find((thread) => thread.id === threadId)?.name || "New conversation"}</h2>
                  <span>{workspacePath || "No workspace selected"}</span>
                </div>
                <button className="codex-icon-button" onClick={() => setSection("home")} title="Back to Home">
                  <Home size={15} />
                </button>
              </header>
          <div ref={conversationRef} className="codex-conversation" aria-live="polite">
            {historyCursor && (
              <button
                className="codex-load-history"
                onClick={() => void loadOlderHistory()}
              >
                Load more history
              </button>
            )}
            {!threadId && messages.length === 0 && (
              <p className="codex-empty">
                Start a conversation with Codex in the current workspace.
              </p>
            )}
            {messages.map((message) => {
              const detail = object(message.detail);
              const changes = Array.isArray(detail.changes)
                ? detail.changes.map(object)
                : [];
              return (
                <article
                  key={message.id}
                  className={`codex-message codex-${message.role}`}
                >
                  <div className="codex-message-label">
                    {message.role === "user"
                      ? "You"
                      : message.role === "assistant"
                        ? "Codex"
                        : "Activity"}
                  </div>
                  <div className="codex-message-body">
                    {message.role === "assistant" ? (
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        rehypePlugins={[rehypeHighlight]}
                        components={markdownComponents}
                      >
                        {message.text}
                      </ReactMarkdown>
                    ) : (
                      message.text
                    )}
                  </div>
                  {changes.length > 0 ? (
                    <div className="codex-diff-list">
                      {changes.map((change, index) => (
                        <details key={`${String(change.path)}-${index}`} open>
                          <summary>
                            <span>{String(change.kind ?? "modified")}</span>
                            <button
                              type="button"
                              className="codex-file-link"
                              onClick={() => {
                                if (typeof change.path === "string")
                                  onOpenFile(change.path);
                              }}
                            >
                              {String(change.path ?? "Changed file")}
                            </button>
                          </summary>
                          <pre>
                            {String(
                              change.diff ??
                                "No unified diff was provided by Codex.",
                            )}
                          </pre>
                        </details>
                      ))}
                    </div>
                  ) : (
                    message.detail && (
                      <details>
                        <summary>Activity details</summary>
                        <pre>{JSON.stringify(message.detail, null, 2)}</pre>
                      </details>
                    )
                  )}
                </article>
              );
            })}
          </div>
          <div className="codex-composer">
            <label className="codex-context-toggle">
              <input
                type="checkbox"
                checked={includeActiveFile}
                disabled={!activeFilePath}
                onChange={(event) => setIncludeActiveFile(event.target.checked)}
              />{" "}
              Include active file path
            </label>
            <textarea
              ref={composerRef}
              value={composer}
              onChange={(event) => setComposer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send();
                }
              }}
              placeholder={
                workspacePath
                  ? "Ask Codex about this project…"
                  : "Open a workspace to use Codex"
              }
              disabled={!signedIn}
              rows={3}
            />
            <div className="codex-composer-actions">
              <select
                aria-label="Codex model"
                value={model}
                onChange={(event) => setModel(event.target.value)}
              >
                {models.map((entry) => {
                  const id = String(entry.model ?? entry.id);
                  return (
                    <option key={id} value={id}>
                      {String(entry.displayName ?? id)}
                    </option>
                  );
                })}
              </select>
              {reasoningEfforts.length > 0 && (
                <select
                  aria-label="Reasoning effort"
                  value={effort}
                  onChange={(event) => setEffort(event.target.value)}
                >
                  {reasoningEfforts.map((entry) => {
                    const value = String(entry.reasoningEffort);
                    return (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    );
                  })}
                </select>
              )}
              {busy ? (
                <button
                  className="codex-stop-button"
                  onClick={() => void interrupt()}
                  title="Stop turn"
                >
                  <CircleStop size={17} /> Stop
                </button>
              ) : (
                <button
                  className="codex-send-button"
                  onClick={() => void send()}
                  disabled={!composer.trim() || !workspacePath}
                  title="Send message"
                >
                  <Send size={16} /> Send
                </button>
              )}
            </div>
          </div>
            </main>
          )}
        </>
      )}
      {approval && (
        <div className="codex-approval-backdrop">
          <div className="codex-approval" role="alertdialog" aria-modal="true">
            <ShieldAlert size={20} />
            <h3>Codex requests approval</h3>
            <p>
              {String(
                approval.params.reason ??
                  approval.params.command ??
                  approval.method,
              )}
            </p>
            <pre>{JSON.stringify(approval.params, null, 2)}</pre>
            <div>
              <button onClick={() => void decideApproval(false)}>
                <X size={15} /> Decline
              </button>
              <button
                className="codex-primary-button"
                onClick={() => void decideApproval(true)}
              >
                <Check size={15} /> Allow
              </button>
            </div>
          </div>
        </div>
      )}
      {error && (
        <div className="codex-error" role="alert">
          <span>{error}</span>
          <button onClick={() => setError("")} aria-label="Dismiss error">
            <X size={14} />
          </button>
        </div>
      )}
      {account && signedIn && (
        <div className="codex-account-row">
          <span>
            {accountEmail ? `${accountEmail} · ` : ""}
            {accountType}
            {planType ? ` · ${planType}` : ""}
            <small>
              ChatGPT plan access; API key usage, if configured outside ACE++,
              is billed separately.
            </small>
          </span>
          <button
            onClick={() =>
              void codexRequest("account/logout")
                .then(() => {
                  setAccount(null);
                })
                .catch((failure) => setError(String(failure)))
            }
          >
            Sign out
          </button>
        </div>
      )}
    </section>
  );
}
