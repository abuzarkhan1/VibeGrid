import {
  JsonRpcClient,
  type JsonRpcHandlers,
  type JsonRpcId,
  type JsonRpcMessage,
} from "./jsonRpc";
import { browserMcpServer } from "../../../platform/tauri/browser";
import { canvasMcpServer } from "../../../features/canvas/model/canvasApi";
import { loadCanvasEnabled } from "../../../features/settings/model/settings";

export type { JsonRpcMessage };

/** A stdio server in the shape `session/new`, `session/load` and
 * `session/resume` accept. */
export type AcpMcpServer = {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
};

/**
 * The VibeGrid browser server for one ACP session. The descriptor names the
 * rendezvous file instead of a bearer token, so it is safe to send to a
 * provider; without a bridge the session simply starts without it.
 */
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
    // The session starts without the browser when the bridge is down.
  }
  if (loadCanvasEnabled()) {
    try {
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
      // The canvas tools fall back to the session environment CLI when absent.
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

/** ACP JSON-RPC client — thin wrapper preserving the Cursor numeric-id API. */
export class AcpClient {
  private readonly rpc: JsonRpcClient;

  constructor(
    sessionId: string,
    private readonly handlers: AcpHandlers,
  ) {
    const rpcHandlers: JsonRpcHandlers = {
      onNotification: (method, params) =>
        this.handlers.onNotification?.(method, params),
      onRequest: (id, method, params) => {
        const numeric =
          typeof id === "number" ? id : Number(id);
        void this.handlers.onRequest?.(numeric, method, params);
      },
    };
    this.rpc = new JsonRpcClient(sessionId, rpcHandlers, {
      includeJsonrpc: true,
      label: "acp",
    });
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

  request<T>(method: string, params?: unknown, timeoutMs = 0): Promise<T> {
    return this.rpc.request<T>(method, params, timeoutMs);
  }

  notify(method: string, params?: unknown): Promise<void> {
    return this.rpc.notify(method, params);
  }

  respond(id: number, result: unknown): Promise<void> {
    return this.rpc.respond(id as JsonRpcId, result);
  }

  respondError(
    id: number,
    error: { code: number; message: string; data?: unknown },
  ): Promise<void> {
    return this.rpc.respondError(id as JsonRpcId, error);
  }
}
