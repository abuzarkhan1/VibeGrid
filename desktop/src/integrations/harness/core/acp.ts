import {
  JsonRpcClient,
  type JsonRpcHandlers,
  type JsonRpcId,
  type JsonRpcMessage,
  type JsonRpcRequestOptions,
} from "./jsonRpc";
import { browserMcpServer } from "../../../platform/tauri/browser";
import { CANVAS_INCLUDED } from "../../../features/canvas/model/canvasFeature";
import { loadCanvasEnabled } from "../../../features/settings/model/settings";

export type { JsonRpcMessage };

export type AcpMcpServer = {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
};

export async function acpBrowserServers(
  sessionId: string,
): Promise<AcpMcpServer[]> {
  const servers: AcpMcpServer[] = [];
  try {
    const server = await browserMcpServer(sessionId);
    servers.push({
      name: server.name,
      command: server.command,
      args: server.args,
      env: Object.entries(server.env).map(([name, value]) => ({
        name,
        value,
      })),
    });
  } catch {
  }
  if (CANVAS_INCLUDED) {
    if (loadCanvasEnabled()) {
      try {
        const { canvasMcpServer } =
          await import("../../../features/canvas/model/canvasApi");
        const server = await canvasMcpServer(sessionId);
        servers.push({
          name: server.name,
          command: server.command,
          args: server.args,
          env: Object.entries(server.env).map(([name, value]) => ({
            name,
            value,
          })),
        });
      } catch {
      }
    }
  }
  return servers;
}

export type AcpHandlers = {
  onNotification?: (method: string, params: unknown) => void;
  onRequest?: (
    id: number,
    method: string,
    params: unknown,
  ) => void | Promise<void>;
};

export class AcpClient {
  private readonly rpc: JsonRpcClient;
  private readonly stringIds = new Map<number, string>();
  private nextStringId = 2 ** 40;

  constructor(
    sessionId: string,
    private readonly handlers: AcpHandlers,
  ) {
    const rpcHandlers: JsonRpcHandlers = {
      onNotification: (method, params) =>
        this.handlers.onNotification?.(method, params),
      onRequest: (id, method, params) => {
        void this.handlers.onRequest?.(this.numericId(id), method, params);
      },
    };
    this.rpc = new JsonRpcClient(sessionId, rpcHandlers, {
      includeJsonrpc: true,
      label: "acp",
    });
  }

  private numericId(id: JsonRpcId): number {
    if (typeof id === "number") return id;
    const numeric = this.nextStringId++;
    this.stringIds.set(numeric, id);
    return numeric;
  }

  private wireId(id: number): JsonRpcId {
    const original = this.stringIds.get(id);
    if (original === undefined) return id;
    this.stringIds.delete(id);
    return original;
  }

  pushLine(line: string) {
    this.rpc.pushLine(line);
  }

  close(error?: Error) {
    this.rpc.close(error);
  }

  rejectPending(error?: Error) {
    this.rpc.rejectPending(error);
  }

  request<T>(
    method: string,
    params?: unknown,
    timeoutMs = 0,
    options?: JsonRpcRequestOptions,
  ): Promise<T> {
    return this.rpc.request<T>(method, params, timeoutMs, options);
  }

  notify(method: string, params?: unknown): Promise<void> {
    return this.rpc.notify(method, params);
  }

  respond(id: number, result: unknown): Promise<void> {
    return this.rpc.respond(this.wireId(id), result);
  }

  respondError(
    id: number,
    error: { code: number; message: string; data?: unknown },
  ): Promise<void> {
    return this.rpc.respondError(this.wireId(id), error);
  }
}
