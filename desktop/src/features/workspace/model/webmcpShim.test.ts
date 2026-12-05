// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The WebMCP shim is injected into the page by both webview hosts, so its
 * contract is JS. This loads the exact file Rust ships with `include_str!` and
 * drives it in a DOM with a fake message handler.
 */
const source = readFileSync(
  resolve(process.cwd(), "crates/app-core/assets/webmcp-shim.js"),
  "utf8",
);

type Post = Record<string, unknown>;

function installChannel(): { posts: Post[]; raw: string[] } {
  const posts: Post[] = [];
  const raw: string[] = [];
  (window as unknown as Record<string, unknown>).webkit = {
    messageHandlers: {
      vibegridWebMcp: {
        postMessage: (text: string) => {
          raw.push(text);
          posts.push(JSON.parse(text));
        },
      },
    },
  };
  return { posts, raw };
}

function load(): void {
  new Function(source)();
}

function context(): Record<string, any> {
  return (document as any).modelContext;
}

function bridge(): Record<string, any> {
  return (window as any).__vibegridWebMcp;
}

function tool(name: string, execute: (args: any, options: any) => unknown) {
  return {
    name,
    title: name,
    description: `${name} tool.`,
    inputSchema: { type: "object" },
    annotations: { readOnlyHint: true },
    execute,
  };
}

beforeEach(() => {
  delete (window as any).__vibegridWebMcp;
  delete (window as any).webkit;
  delete (document as any).modelContext;
  delete (navigator as any).modelContext;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("webmcp shim", () => {
  it("installs document.modelContext and posts a registered tool", () => {
    const { posts, raw } = installChannel();
    load();

    expect(typeof context().registerTool).toBe("function");
    expect(typeof context().unregisterTool).toBe("function");
    expect(typeof context().executeTool).toBe("function");
    expect(typeof context().addEventListener).toBe("function");

    context().registerTool(tool("lookup", () => ({ ok: true })));

    expect(posts).toHaveLength(1);
    expect(posts[0].kind).toBe("tools");
    const [posted] = posts[0].tools as Post[];
    expect(posted.name).toBe("lookup");
    expect(posted.signature).toMatch(/^[0-9a-f]{8}$/);
    // The post is one JSON string on the named handler, nothing else.
    expect(typeof raw[0]).toBe("string");
    expect(raw[0]).toContain("lookup");
  });

  it("accepts the legacy navigator.modelContext provideContext form", () => {
    const { posts } = installChannel();
    load();

    (navigator as any).modelContext.provideContext({
      tools: [tool("legacy", () => 1)],
    });

    expect(posts).toHaveLength(1);
    expect((posts[0].tools as Post[])[0].name).toBe("legacy");
  });

  it("invokes a tool by name and posts its result on the call id", async () => {
    const { posts } = installChannel();
    load();
    context().registerTool(
      tool("echo", (args) => ({ seen: args.x })),
    );

    const accepted = bridge().invoke(7, "echo", JSON.stringify({ x: 1 }), 5000);
    expect(accepted).toBe(true);

    await vi.waitFor(() => {
      const result = posts.find((post) => post.kind === "result");
      expect(result).toMatchObject({
        kind: "result",
        callId: 7,
        ok: true,
        result: { seen: 1 },
      });
    });
  });

  it("reports unknown tools, bad arguments and thrown errors as results", async () => {
    const { posts } = installChannel();
    load();
    context().registerTool(
      tool("explode", () => {
        throw new Error("boom");
      }),
    );

    bridge().invoke(1, "missing", "{}", 5000);
    bridge().invoke(2, "explode", "{not json", 5000);
    bridge().invoke(3, "explode", "{}", 5000);

    await vi.waitFor(() => {
      const results = posts.filter((post) => post.kind === "result");
      expect(results).toHaveLength(3);
      expect(results[0]).toMatchObject({ callId: 1, ok: false });
      expect(String(results[0].error)).toContain("No page tool named missing");
      expect(results[1]).toMatchObject({ callId: 2, ok: false });
      expect(String(results[1].error)).toContain("not valid JSON");
      expect(results[2]).toMatchObject({ callId: 3, ok: false, error: "boom" });
    });
  });

  it("parses an input schema given as a JSON string", () => {
    const { posts } = installChannel();
    load();

    context().registerTool({
      ...tool("schemed", () => 1),
      inputSchema: JSON.stringify({ type: "object", properties: { q: {} } }),
    });

    expect((posts[0].tools as Post[])[0].inputSchema).toEqual({
      type: "object",
      properties: { q: {} },
    });
  });

  it("refuses a registration that breaks the name or description rules", () => {
    installChannel();
    load();

    expect(() =>
      context().registerTool(tool("bad name", () => 1)),
    ).toThrow(TypeError);
    expect(() =>
      context().registerTool({ ...tool("fine", () => 1), description: "" }),
    ).toThrow(TypeError);
    expect(() =>
      context().registerTool({ ...tool("fine", () => 1), execute: undefined }),
    ).toThrow(TypeError);
  });

  it("posts the updated list when a tool is unregistered or cleared", () => {
    const { posts } = installChannel();
    load();
    context().registerTool(tool("one", () => 1));
    context().registerTool(tool("two", () => 2));
    context().unregisterTool("one");

    const last = posts[posts.length - 1];
    expect((last.tools as Post[]).map((entry) => entry.name)).toEqual(["two"]);

    (navigator as any).modelContext.clearContext();
    expect((posts[posts.length - 1].tools as Post[]).length).toBe(0);
  });

  it("cancels a running call when the host cancels its call id", async () => {
    const { posts } = installChannel();
    load();
    context().registerTool(
      tool(
        "slow",
        (_args, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () =>
              reject(new Error(String(signal.reason))),
            );
          }),
      ),
    );

    bridge().invoke(9, "slow", "{}", 60_000);
    bridge().cancel(9);

    await vi.waitFor(() => {
      const result = posts.find(
        (post) => post.kind === "result" && post.callId === 9,
      );
      expect(result).toMatchObject({ ok: false });
      expect(String(result?.error)).toContain("The page changed.");
    });
  });

  it("yields to a native modelContext that loaded first", () => {
    installChannel();
    const native = { registerTool: () => undefined };
    (document as any).modelContext = native;

    load();

    expect((document as any).modelContext).toBe(native);
    expect((window as any).__vibegridWebMcp).toBeUndefined();
  });

  it("installs nothing inside a subframe", () => {
    const fakeWindow: Record<string, any> = { top: {} };
    const fakeDocument: Record<string, any> = {};

    new Function("window", "document", "navigator", source)(
      fakeWindow,
      fakeDocument,
      {},
    );

    expect(fakeDocument.modelContext).toBeUndefined();
    expect(fakeWindow.__vibegridWebMcp).toBeUndefined();
  });
});
