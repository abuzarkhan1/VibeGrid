import { writeChild } from "./child";

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export type JsonRpcId = number | string;

export type JsonRpcMessage = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

export class JsonRpcError extends Error {
  constructor(message: string, readonly code?: number, readonly data?: unknown) {
    super(message);
    this.name = "JsonRpcError";
  }
}

const WRITE_TIMEOUT_MS = 15_000;

export type JsonRpcHandlers = {
  onNotification?: (method: string, params: unknown) => void;
  onRequest?: (
    id: JsonRpcId,
    method: string,
    params: unknown,
  ) => void | Promise<void>;
};

export type JsonRpcRequestOptions = {
  idle?: boolean;
};

export type JsonRpcClientOptions = {
  // EXTERNAL(Codex CLI): Codex app-server JSONL frames omit the `"jsonrpc":"2.0"` field that
  // ACP and standard JSON-RPC 2.0 require.
  includeJsonrpc?: boolean;
  label?: string;
};

export class JsonRpcClient {
  private nextId = 1;
  private readonly pending = new Map<string, Pending>();
  private readonly unanswered = new Set<string>();
  private lastActivityAt = 0;
  private closed = false;
  private closeError: Error | null = null;
  private readonly includeJsonrpc: boolean;
  private readonly label: string;

  constructor(
    private readonly sessionId: string,
    private readonly handlers: JsonRpcHandlers,
    options: JsonRpcClientOptions = {},
  ) {
    this.includeJsonrpc = options.includeJsonrpc !== false;
    this.label = options.label ?? "rpc";
  }

  pushLine(line: string) {
    const trimmed = line.trim();
    if (!trimmed) return;
    this.lastActivityAt = Date.now();
    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(trimmed) as JsonRpcMessage;
    } catch {
      console.debug(
        `[${this.label} ${this.sessionId}] non-json`,
        trimmed.slice(0, 200),
      );
      return;
    }
    this.handle(msg);
  }

  close(error?: Error) {
    if (this.closed) return;
    this.closed = true;
    const err = error ?? new Error("Harness process exited");
    this.closeError = err;
    this.unanswered.clear();
    this.rejectPending(err);
  }

  rejectPending(error?: Error) {
    const err = error ?? new Error("cancelled");
    for (const [, pending] of this.pending) pending.reject(err);
    this.pending.clear();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  async request<T>(
    method: string,
    params?: unknown,
    timeoutMs = 0,
    options: JsonRpcRequestOptions = {},
  ): Promise<T> {
    if (this.closed)
      throw this.closeError ?? new Error("Harness process is not running");
    const id = this.nextId++;
    const key = String(id);
    // EXTERNAL(Tauri): A local harness can reply quickly enough that Tauri delivers its stdout
    // event to the frontend before the `harness_write` invoke promise resolves, dropping the
    // response if registered after send().
    const response = new Promise<T>((resolve, reject) => {
      const startedAt = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expire = () => {
        if (options.idle) {
          const quietFor =
            Date.now() - Math.max(startedAt, this.lastActivityAt);
          const remaining =
            this.unanswered.size > 0 ? timeoutMs : timeoutMs - quietFor;
          if (remaining > 0) {
            timer = setTimeout(expire, remaining);
            return;
          }
        }
        this.pending.delete(key);
        reject(new Error(`${method} timed out`));
      };
      if (timeoutMs > 0) timer = setTimeout(expire, timeoutMs);
      this.pending.set(key, {
        resolve: (value) => {
          if (timer) clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          if (timer) clearTimeout(timer);
          reject(error);
        },
      });
    });
    response.catch(() => undefined);
    try {
      await this.send({
        ...(this.includeJsonrpc ? { jsonrpc: "2.0" } : {}),
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      });
    } catch (error) {
      const pending = this.pending.get(key);
      if (pending) {
        this.pending.delete(key);
        pending.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }
    return response;
  }

  async notify(method: string, params?: unknown): Promise<void> {
    if (this.closed) return;
    await this.send({
      ...(this.includeJsonrpc ? { jsonrpc: "2.0" } : {}),
      method,
      ...(params !== undefined ? { params } : {}),
    });
  }

  async respond(id: JsonRpcId, result: unknown): Promise<void> {
    this.markAnswered(id);
    await this.send({
      ...(this.includeJsonrpc ? { jsonrpc: "2.0" } : {}),
      id,
      result,
    });
  }

  async respondError(
    id: JsonRpcId,
    error: { code: number; message: string; data?: unknown },
  ): Promise<void> {
    this.markAnswered(id);
    await this.send({
      ...(this.includeJsonrpc ? { jsonrpc: "2.0" } : {}),
      id,
      error,
    });
  }

  private markAnswered(id: JsonRpcId): void {
    if (this.unanswered.delete(String(id))) this.lastActivityAt = Date.now();
  }

  private async send(payload: object): Promise<void> {
    const line = JSON.stringify(payload);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        writeChild(this.sessionId, line),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("harness write timed out")),
            WRITE_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private handle(msg: JsonRpcMessage) {
    if (msg.id != null && (msg.result !== undefined || msg.error)) {
      const key = String(msg.id);
      const pending = this.pending.get(key);
      if (!pending) return;
      this.pending.delete(key);
      if (msg.error) {
        pending.reject(
          new JsonRpcError(
            msg.error.message || `${this.label} error ${msg.error.code ?? ""}`,
            msg.error.code,
            msg.error.data,
          ),
        );
        return;
      }
      pending.resolve(msg.result);
      return;
    }

    if (msg.method && msg.id != null) {
      this.unanswered.add(String(msg.id));
      void this.handlers.onRequest?.(msg.id, msg.method, msg.params);
      return;
    }

    if (msg.method) {
      this.handlers.onNotification?.(msg.method, msg.params);
    }
  }
}
