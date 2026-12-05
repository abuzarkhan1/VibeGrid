import { afterEach, describe, expect, it, vi } from "vitest";

import { createTsLanguageClient, type TsWorkerLike } from "./tsServiceClient";
import type { TsWorkerRequest, TsWorkerResponse } from "./tsServiceProtocol";

class FakeWorker implements TsWorkerLike {
  readonly posted: TsWorkerRequest[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<TsWorkerResponse>) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  postMessage(message: TsWorkerRequest) {
    this.posted.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  reply(response: TsWorkerResponse) {
    this.onmessage?.({ data: response } as MessageEvent<TsWorkerResponse>);
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const client = createTsLanguageClient(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker;
  });
  return { client, workers };
}

describe("createTsLanguageClient", () => {
  it("sends the current document with each request", async () => {
    const { client, workers } = setup();
    const pending = client.complete("src/a.ts", "const x = 'a'.", 14);
    const worker = workers[0]!;
    expect(worker.posted).toHaveLength(1);
    const request = worker.posted[0]!;
    expect(request).toMatchObject({
      kind: "complete",
      path: "src/a.ts",
      text: "const x = 'a'.",
      offset: 14,
    });

    worker.reply({
      id: request.id,
      ok: true,
      kind: "complete",
      result: { from: 9, options: [{ label: "charAt", kind: "method" }] },
    });
    await expect(pending).resolves.toEqual({
      from: 9,
      options: [{ label: "charAt", kind: "method" }],
    });
  });

  it("resolves out-of-order replies to the right request", async () => {
    const { client, workers } = setup();
    const first = client.hover("a.ts", "const a = 1;", 6);
    const second = client.hover("b.ts", "const b = 'x';", 6);
    const worker = workers[0]!;
    const [one, two] = worker.posted as [TsWorkerRequest, TsWorkerRequest];

    worker.reply({
      id: two.id,
      ok: true,
      kind: "hover",
      result: { text: 'const b: "x"', from: 6, to: 7 },
    });
    worker.reply({ id: one.id, ok: true, kind: "hover", result: null });

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual({
      text: 'const b: "x"',
      from: 6,
      to: 7,
    });
  });

  it("rejects pending work and replaces a crashed worker", async () => {
    const { client, workers } = setup();
    const pending = client.diagnostics("src/a.ts", "const x: number = 'a';");
    workers[0]!.onerror?.(new Error("boom"));
    await expect(pending).rejects.toThrow("stopped");
    expect(workers[0]!.terminated).toBe(true);

    const retry = client.diagnostics("src/a.ts", "const x = 1;");
    expect(workers).toHaveLength(2);
    const request = workers[1]!.posted[0]!;
    workers[1]!.reply({
      id: request.id,
      ok: true,
      kind: "diagnostics",
      result: [],
    });
    await expect(retry).resolves.toEqual([]);
  });

  it("terminates on dispose and rejects in-flight work", async () => {
    const { client, workers } = setup();
    const pending = client.complete("a.ts", "const x = 1;", 4);
    client.dispose();
    await expect(pending).rejects.toThrow("disposed");
    expect(workers[0]!.terminated).toBe(true);
  });

  it("forgets documents without creating a worker", async () => {
    const { client, workers } = setup();
    client.forget("a.ts");
    expect(workers).toHaveLength(0);

    const pending = client.diagnostics("a.ts", "const x = 1;");
    const worker = workers[0]!;
    const request = worker.posted[0]!;
    worker.reply({
      id: request.id,
      ok: true,
      kind: "diagnostics",
      result: [],
    });
    await pending;

    client.forget("a.ts");
    expect(worker.posted.at(-1)).toMatchObject({ kind: "forget", path: "a.ts" });
  });

  it("holds open documents for a worker created later", async () => {
    const { client, workers } = setup();
    client.update("src/b.ts", "const b = 1;");
    expect(workers).toHaveLength(0);

    const pending = client.diagnostics("src/a.ts", "const a = 1;");
    const worker = workers[0]!;
    expect(worker.posted.map((request) => request.kind)).toEqual([
      "sync",
      "diagnostics",
    ]);
    expect(worker.posted[0]).toMatchObject({
      kind: "sync",
      path: "src/b.ts",
      text: "const b = 1;",
    });
    const request = worker.posted[1]!;
    worker.reply({ id: request.id, ok: true, kind: "diagnostics", result: [] });
    await expect(pending).resolves.toEqual([]);
  });

  it("pushes later document edits to the live worker", async () => {
    const { client, workers } = setup();
    const pending = client.diagnostics("src/a.ts", "const a = 1;");
    const worker = workers[0]!;
    const request = worker.posted[0]!;
    worker.reply({ id: request.id, ok: true, kind: "diagnostics", result: [] });
    await pending;

    client.update("src/a.ts", "const a = 2;");
    expect(worker.posted.at(-1)).toMatchObject({
      kind: "sync",
      path: "src/a.ts",
      text: "const a = 2;",
    });
  });

  it("does not replay a closed document into a replacement worker", async () => {
    const { client, workers } = setup();
    client.update("a.ts", "const a = 1;");
    const first = client.diagnostics("a.ts", "const a = 1;");
    const worker = workers[0]!;
    worker.reply({
      id: worker.posted.at(-1)!.id,
      ok: true,
      kind: "diagnostics",
      result: [],
    });
    await first;

    client.forget("a.ts");
    worker.onerror?.(new Error("boom"));

    const retry = client.diagnostics("b.ts", "const b = 1;");
    const replacement = workers[1]!;
    expect(replacement.posted.map((request) => request.kind)).toEqual([
      "diagnostics",
    ]);
    const request = replacement.posted[0]!;
    replacement.reply({
      id: request.id,
      ok: true,
      kind: "diagnostics",
      result: [],
    });
    await expect(retry).resolves.toEqual([]);
  });

  it("surfaces worker errors as rejections", async () => {
    const { client, workers } = setup();
    const pending = client.hover("a.ts", "const a = 1;", 6);
    const request = workers[0]!.posted[0]!;
    workers[0]!.reply({ id: request.id, ok: false, error: "no program" });
    await expect(pending).rejects.toThrow("no program");
  });

  it("requests document symbols for the current text", async () => {
    const { client, workers } = setup();
    const pending = client.symbols("src/a.ts", "function go() {}");
    const worker = workers[0]!;
    const request = worker.posted[0]!;
    expect(request).toMatchObject({
      kind: "symbols",
      path: "src/a.ts",
      text: "function go() {}",
    });

    worker.reply({
      id: request.id,
      ok: true,
      kind: "symbols",
      result: [{ name: "go", kind: "function", depth: 0, from: 9, to: 11 }],
    });
    await expect(pending).resolves.toEqual([
      { name: "go", kind: "function", depth: 0, from: 9, to: 11 },
    ]);
  });

  it("times out a wedged request without killing the worker", async () => {
    vi.useFakeTimers();
    try {
      const { client, workers } = setup();
      const pending = client.diagnostics("src/a.ts", "const x = 1;");
      const expired = vi.advanceTimersByTimeAsync(15_000);
      await expect(pending).rejects.toThrow("timed out");
      await expired;
      // The worker is wedged, not crashed: it stays alive for other replies.
      expect(workers[0]!.terminated).toBe(false);
      expect(workers).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("replaces a stalled worker that never answers", async () => {
    vi.useFakeTimers();
    try {
      const { client, workers } = setup();
      const pending = client.diagnostics("src/a.ts", "const x = 1;");
      // The per-request deadline gives up first…
      const expired = vi.advanceTimersByTimeAsync(15_000);
      await expect(pending).rejects.toThrow("timed out");
      await expired;
      // …but the stall timer keeps watching and replaces the wedged worker.
      const settled = vi.advanceTimersByTimeAsync(45_000);
      await settled;
      expect(workers[0]!.terminated).toBe(true);
      // The next request recreates the worker.
      const retry = client.diagnostics("src/a.ts", "const x = 1;");
      expect(workers).toHaveLength(2);
      const request = workers[1]!.posted[0]!;
      workers[1]!.reply({ id: request.id, ok: true, kind: "diagnostics", result: [] });
      await expect(retry).resolves.toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects immediately when too many requests are in flight", async () => {
    const { client } = setup();
    const requests = Array.from({ length: 16 }, (_, index) =>
      client.diagnostics(`a${index}.ts`, "const x = 1;"),
    );
    await expect(client.diagnostics("a16.ts", "const x = 1;")).rejects.toThrow(
      "busy",
    );
    expect(requests).toHaveLength(16);
  });

  it("sends every offset operation with its kind and position", async () => {
    const { client, workers } = setup();
    const kinds = ["signature", "definition", "typeDefinition", "references"] as const;
    for (const kind of kinds) {
      const pending = client[kind]("src/a.ts", "const a = 1;", 6);
      const request = workers[0]!.posted.at(-1)!;
      expect(request).toMatchObject({
        kind,
        path: "src/a.ts",
        text: "const a = 1;",
        offset: 6,
      });
      const result = kind === "signature" ? null : [];
      workers[0]!.reply({
        id: request.id,
        ok: true,
        kind,
        result,
      } as TsWorkerResponse);
      await expect(pending).resolves.toEqual(result);
    }
  });

  it("passes the rename target and the new name", async () => {
    const { client, workers } = setup();
    const pending = client.rename("src/a.ts", "const a = 1;", 6, "value");
    const request = workers[0]!.posted[0]!;
    expect(request).toMatchObject({
      kind: "rename",
      offset: 6,
      newName: "value",
    });

    workers[0]!.reply({ id: request.id, ok: true, kind: "rename", result: [] });
    await expect(pending).resolves.toEqual([]);
  });

  it("sends both ends of the range for actions and hints", async () => {
    const { client, workers } = setup();
    const actions = client.codeActions("src/a.ts", "const a = 1;", 2, 6);
    const actionRequest = workers[0]!.posted.at(-1)!;
    expect(actionRequest).toMatchObject({
      kind: "codeActions",
      from: 2,
      to: 6,
    });
    const hints = client.inlayHints("src/a.ts", "const a = 1;", 0, 12);
    const hintRequest = workers[0]!.posted.at(-1)!;
    expect(hintRequest).toMatchObject({ kind: "inlayHints", from: 0, to: 12 });

    workers[0]!.reply({
      id: actionRequest.id,
      ok: true,
      kind: "codeActions",
      result: [],
    });
    workers[0]!.reply({
      id: hintRequest.id,
      ok: true,
      kind: "inlayHints",
      result: [],
    });
    await expect(actions).resolves.toEqual([]);
    await expect(hints).resolves.toEqual([]);
  });

  it("asks for organized imports and workspace symbols", async () => {
    const { client, workers } = setup();
    const organize = client.organizeImports("src/a.ts", "import a from 'a';");
    const organizeRequest = workers[0]!.posted.at(-1)!;
    expect(organizeRequest).toMatchObject({ kind: "organizeImports" });

    const symbols = client.workspaceSymbols("src/a.ts", "const a = 1;", "wid");
    const symbolRequest = workers[0]!.posted.at(-1)!;
    expect(symbolRequest).toMatchObject({
      kind: "workspaceSymbols",
      query: "wid",
      text: "const a = 1;",
    });

    workers[0]!.reply({
      id: organizeRequest.id,
      ok: true,
      kind: "organizeImports",
      result: [],
    });
    workers[0]!.reply({
      id: symbolRequest.id,
      ok: true,
      kind: "workspaceSymbols",
      result: [],
    });
    await expect(organize).resolves.toEqual([]);
    await expect(symbols).resolves.toEqual([]);
  });

  it("keeps the project config for a replacement worker", async () => {
    const { client, workers } = setup();
    const config = { path: "/repo/tsconfig.json", text: '{"compilerOptions":{}}' };

    client.configure(config);
    expect(workers[0]!.posted[0]).toMatchObject({ kind: "configure", config });
    expect(workers).toHaveLength(1);

    workers[0]!.onerror?.(new Error("boom"));
    const pending = client.diagnostics("src/a.ts", "const x = 1;");
    expect(workers[1]!.posted[0]).toMatchObject({ kind: "configure", config });
    const request = workers[1]!.posted[1]!;
    workers[1]!.reply({
      id: request.id,
      ok: true,
      kind: "diagnostics",
      result: [],
    });
    await expect(pending).resolves.toEqual([]);
  });

  it("survives a host without web workers and retries on the first request", async () => {
    let unavailable = true;
    const workers: FakeWorker[] = [];
    const client = createTsLanguageClient(() => {
      if (unavailable) throw new Error("Worker is not defined");
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    });
    const config = { path: "/repo/tsconfig.json", text: '{"compilerOptions":{}}' };

    expect(() => client.configure(config)).not.toThrow();
    expect(workers).toHaveLength(0);

    unavailable = false;
    const pending = client.diagnostics("src/a.ts", "const x = 1;");
    expect(workers[0]!.posted[0]).toMatchObject({ kind: "configure", config });
    const request = workers[0]!.posted[1]!;
    workers[0]!.reply({
      id: request.id,
      ok: true,
      kind: "diagnostics",
      result: [],
    });
    await expect(pending).resolves.toEqual([]);
  });
});
