import { modelSnapshots } from "./canvas-provider";
import {
  spawn,
  spawnSync,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const ENABLED = process.env.VIBEGRID_CANVAS_E2E === "1";
const DESKTOP_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const FIXTURE_BINARY =
  process.env.VIBEGRID_CANVAS_FIXTURE_BIN ??
  path.join(
    DESKTOP_ROOT,
    "target",
    "debug",
    "examples",
    "canvas_bridge_fixture",
  );
const WORK_ID = "work-e2e";
const PAGE_ID = "page-1";
const FRAME_ID = "frame-1";

interface HostInfo {
  http: string;
  session: string;
  env: Record<string, string>;
}

interface ActivityEntry {
  tool: string;
  activity: string;
  workId: string | null;
  pageId: string | null;
  frameIds: string[];
  layerIds: string[];
  ok: boolean;
  error: string | null;
}

interface FixtureState {
  work: {
    id: string;
    updatedAt: number;
    pages: Array<{
      id: string;
      frames: Array<{ id: string; revision: number }>;
    }>;
  };
  workRevision: number;
  activity: ActivityEntry[];
  ended: boolean;
}

function ensureFixtureBinary(): void {
  if (process.env.VIBEGRID_CANVAS_FIXTURE_BIN) {
    if (!existsSync(FIXTURE_BINARY)) throw new Error(`Missing canvas fixture at ${FIXTURE_BINARY}`);
    return;
  }
  const built = spawnSync(
    "cargo",
    ["build", "--locked", "-p", "vibegrid-app", "--example", "canvas_bridge_fixture"],
    { cwd: DESKTOP_ROOT, stdio: "inherit" },
  );
  if (built.status !== 0) {
    throw new Error(
      `failed to build the canvas bridge fixture (${FIXTURE_BINARY}); run \`cargo build -p vibegrid-app --example canvas_bridge_fixture\` in desktop/`,
    );
  }
}

function startHost(): Promise<{
  child: ChildProcessWithoutNullStreams;
  info: HostInfo;
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(FIXTURE_BINARY, [], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`canvas bridge fixture did not start: ${stderr}`));
    }, 20_000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.stdout.on("data", (chunk: string) => {
      if (settled) return;
      stdout += chunk;
      const newline = stdout.indexOf("\n");
      if (newline < 0) return;
      settled = true;
      clearTimeout(timer);
      const line = stdout.slice(0, newline).trim();
      try {
        resolve({ child, info: JSON.parse(line) as HostInfo });
      } catch (error) {
        child.kill();
        reject(
          new Error(
            `bad canvas bridge fixture banner: ${line} (${String(error)})`,
          ),
        );
      }
    });
    child.on("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`canvas bridge fixture exited with ${code}: ${stderr}`));
    });
  });
}

class McpStdioClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, (message: unknown) => void>();
  private stderr = "";

  constructor(binary: string, env: Record<string, string>) {
    this.child = spawn(binary, ["--mcp-stdio"], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk: string) => {
      this.stderr += chunk;
    });
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let newline = this.buffer.indexOf("\n");
      while (newline >= 0) {
        const line = this.buffer.slice(0, newline).trim();
        this.buffer = this.buffer.slice(newline + 1);
        newline = this.buffer.indexOf("\n");
        if (!line) continue;
        let message: { id?: number };
        try {
          message = JSON.parse(line) as { id?: number };
        } catch {
          continue;
        }
        if (typeof message.id !== "number") continue;
        const resolve = this.pending.get(message.id);
        if (resolve) {
          this.pending.delete(message.id);
          resolve(message);
        }
      }
    });
  }

  request(method: string, params: unknown): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          reject(new Error(`MCP ${method} timed out: ${this.stderr}`));
        }
      }, 20_000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message as Record<string, unknown>);
      });
      this.child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{
    isError: boolean;
    text: string;
    json: Record<string, unknown> | null;
  }> {
    const response = await this.request("tools/call", {
      name,
      arguments: args,
    });
    const result = response.result as
      { content?: Array<{ text?: string }>; isError?: boolean } | undefined;
    const error = response.error as { message?: string } | undefined;
    const text = String(result?.content?.[0]?.text ?? error?.message ?? "");
    const isError = result?.isError === true || Boolean(error);
    let json: Record<string, unknown> | null = null;
    if (!isError) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = null;
      }
    }
    return { isError, text, json };
  }

  close(): void {
    this.child.kill();
  }
}

function structureOf(treeText: string): string[] {
  return treeText
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const indent = line.length - line.trimStart().length;
      const [id, tag] = line.trim().split(/\s+/);
      return `${indent}:${id}:${tag}`;
    });
}

function layerProbe(
  page: Page,
  frameId: string,
  layerId: string,
  mode: "text" | "background",
): Promise<string> {
  return page.evaluate(
    ({ frameId, layerId, mode }) => {
      const host = document.querySelector(
        `[data-canvas-frame-shadow="${frameId}"]`,
      ) as HTMLElement | null;
      const layer = host?.shadowRoot?.querySelector(
        `[data-vc-layer="${layerId}"]`,
      ) as HTMLElement | null;
      if (!layer) return "";
      return mode === "text"
        ? (layer.textContent ?? "")
        : window.getComputedStyle(layer).backgroundColor;
    },
    { frameId, layerId, mode },
  );
}

test.describe("Design Canvas agent bridge", () => {
  test.skip(
    !ENABLED,
    "Set VIBEGRID_CANVAS_E2E=1 to run the env-gated canvas agent e2e (see CONTRIBUTING.md).",
  );

  let host: { child: ChildProcessWithoutNullStreams; info: HostInfo } | null =
    null;
  let mcp: McpStdioClient | null = null;

  test.beforeAll(async () => {
    if (!ENABLED) return;
    test.setTimeout(300_000);
    ensureFixtureBinary();
    host = await startHost();
    mcp = new McpStdioClient(FIXTURE_BINARY, host.info.env);
  });

  test.afterAll(() => {
    mcp?.close();
    host?.child.kill();
  });

  test("golden sequence edits a frame live in the editor", async ({ page }) => {
    test.setTimeout(120_000);
    const activeHost = host;
    const activeMcp = mcp;
    if (!activeHost || !activeMcp)
      throw new Error("canvas e2e fixture did not start");
    const readState = async (): Promise<FixtureState> => {
      const response = await fetch(`${activeHost.info.http}/state`, {
        cache: "no-store",
      });
      expect(response.ok).toBe(true);
      return (await response.json()) as FixtureState;
    };

    await page.addInitScript((base: string) => {
      (
        window as unknown as { __CANVAS_E2E_FIXTURE?: string }
      ).__CANVAS_E2E_FIXTURE = base;
    }, activeHost.info.http);
    await page.goto("/tests/e2e/canvas-agent.html");
    await expect
      .poll(() => page.evaluate(() => Boolean(window.__canvasE2E)))
      .toBe(true);

    await test.step("MCP stdio advertises every canvas tool with an object schema", async () => {
      const initialized = await activeMcp.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "canvas-e2e", version: "1.0.0" },
      });
      const serverInfo = (
        initialized.result as { serverInfo?: { name?: string } }
      ).serverInfo;
      expect(serverInfo?.name).toBe("vibegrid_canvas");
      const listed = await activeMcp.request("tools/list", {});
      const tools =
        (
          listed.result as {
            tools?: Array<{ name: string; inputSchema?: { type?: string } }>;
          }
        ).tools ?? [];
      expect(tools).toHaveLength(24);
      expect(tools.map((tool) => tool.name)).toContain("canvas_guide");
      for (const tool of tools) {
        expect(tool.inputSchema?.type, tool.name).toBe("object");
      }
    });

    const guide = await activeMcp.callTool("canvas_guide", {});
    expect(guide.isError).toBe(false);
    expect(String(guide.json?.guide ?? "").length).toBeGreaterThan(100);

    const initialRead = await activeMcp.callTool("canvas_read", {
      workId: WORK_ID,
    });
    expect(initialRead.isError).toBe(false);
    const pages = (
      initialRead.json?.work as { pages: Array<{ frames: unknown[] }> }
    ).pages;
    expect(pages[0].frames).toEqual([]);

    await test.step("re-renders a static correction before proposing it", async () => {
      const { initial, score } = await page.evaluate(() =>
        window.__matchStyles(),
      );
      expect(initial).toBeGreaterThan(0);
      expect(score).toBe(0);
    });
    let generated = "";
    const model = process.env.VIBEGRID_CANVAS_MODEL;
    if (model) {
      let chunks = 0,
        previous = "",
        checkedPartial = false;
      for await (const snapshot of modelSnapshots(model, DESKTOP_ROOT)) {
        generated = snapshot;
        chunks++;
        const partial = JSON.stringify({
          workId: WORK_ID,
          pageId: PAGE_ID,
          title: "Home",
          html: generated,
        }).slice(0, -2);
        const delta =
          previous && partial.startsWith(previous)
            ? partial.slice(previous.length)
            : (previous ? "<<<end-preview>>>" : "") +
              "<<<canvas-preview>>>" +
              partial;
        await page.evaluate(
          (detail) =>
            window.dispatchEvent(new CustomEvent("fixture-chunk", { detail })),
          delta,
        );
        if (
          !checkedPartial &&
          /Plan<\/h1>/i.test(generated) &&
          !generated.includes("</main>")
        ) {
          await expect(
            page.locator(
              "[data-canvas-live-draft] [data-canvas-frame-preview]",
            ),
          ).toContainText("Plan");
          checkedPartial = true;
        }
        previous = partial;
      }
      expect(checkedPartial).toBe(true);
      expect(chunks).toBeGreaterThan(1);
      expect(generated).toContain("Plan");
      generated = generated.replace(/^\s*`{3}html|`{3}\s*$/gi, "").trim();
      if (!/^<main[ >]/i.test(generated))
        generated = "<main>" + generated + "</main>";
      await page.evaluate(() =>
        window.dispatchEvent(
          new CustomEvent("fixture-chunk", { detail: '"}<<<end-preview>>>' }),
        ),
      );
      const preview = page.locator(
        "[data-canvas-live-draft] [data-canvas-frame-preview]",
      );
      await expect(preview).toBeVisible();
      await expect(preview).toContainText("Plan");
      await page.evaluate(() =>
        window.dispatchEvent(
          new CustomEvent("fixture-chunk", { detail: null }),
        ),
      );
      expect(await page.evaluate(() => window.__canvasTranscript)).toBe("");
      console.log(model, "model snapshots", chunks);
    }
    const put = await activeMcp.callTool("canvas_put_view", {
      workId: WORK_ID,
      pageId: PAGE_ID,
      title: "Home",
      html:
        generated ||
        '<main class="page"><div class="card"><h1>Plan</h1><p>Start here</p></div></main>',
    });
    expect(put.isError, put.text).toBe(false);
    expect(put.json).toMatchObject({
      frameId: FRAME_ID,
      frameRevision: 1,
      created: true,
    });
    expect(Number(put.json?.layerCount)).toBeGreaterThanOrEqual(4);

    const firstTree = await activeMcp.callTool("canvas_read_layers", {
      workId: WORK_ID,
      frameId: FRAME_ID,
    });
    expect(firstTree.isError, firstTree.text).toBe(false);
    expect(firstTree.json?.revision).toBe(1);
    const firstText = String(firstTree.json?.text ?? "");
    expect(firstText).toContain("<main>");
    expect(firstText).toContain("<div>");
    const lines = firstText
      .split("\n")
      .filter((line) => line.trim().length > 0);
    const rootId = lines[0].trim().split(/\s+/)[0];
    const cardLine = lines.find((line) => line.includes("<div>"));
    expect(cardLine).toBeTruthy();
    const cardId = (cardLine as string).trim().split(/\s+/)[0];
    expect(cardId).not.toBe(rootId);

    await expect(
      page.locator(`[data-canvas-frame-view="${FRAME_ID}"]`),
    ).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(() => layerProbe(page, FRAME_ID, cardId, "text"))
      .toContain("Plan");

    let color = "#112233";
    if (model) {
      let answer = "";
      for await (const value of modelSnapshots(model, DESKTOP_ROOT, true))
        answer = value;
      const hex = answer.match(/#[0-9a-f]{6}\b/i);
      if (!hex) throw Error("Provider did not generate a CSS color");
      color = hex[0].toLowerCase();
      expect(["#000080", "#102040", "#16284a"]).toContain(color);
      console.log(model, "generated edit", color);
    }
    const rgb = color
      .slice(1)
      .match(/../g)!
      .map((x) => parseInt(x, 16))
      .join(", ");
    const edit = await activeMcp.callTool("canvas_edit_layers", {
      workId: WORK_ID,
      pageId: PAGE_ID,
      frameId: FRAME_ID,
      operations: [
        {
          op: "set_styles",
          layerId: cardId,
          styles: { "background-color": color },
        },
      ],
    });
    expect(edit.isError, edit.text).toBe(false);
    expect(edit.json?.revision).toBe(2);
    expect(edit.json?.delta).toBe(true);

    const secondTree = await activeMcp.callTool("canvas_read_layers", {
      workId: WORK_ID,
      frameId: FRAME_ID,
    });
    expect(secondTree.isError, secondTree.text).toBe(false);
    expect(secondTree.json?.revision).toBe(2);
    expect(structureOf(String(secondTree.json?.text ?? ""))).toEqual(
      structureOf(firstText),
    );
    expect(String(secondTree.json?.text ?? "")).toContain(color);

    await expect
      .poll(() => layerProbe(page, FRAME_ID, cardId, "background"))
      .toBe("rgb(" + rgb + ")");

    const beforeEnd = await readState();
    expect(beforeEnd.ended).toBe(false);
    expect(beforeEnd.activity.map((entry) => entry.tool)).toEqual([
      "canvas_guide",
      "canvas_read",
      "canvas_put_view",
      "canvas_read_layers",
      "canvas_edit_layers",
      "canvas_read_layers",
    ]);
    expect(beforeEnd.activity.map((entry) => entry.activity)).toEqual([
      "read",
      "read",
      "write",
      "read",
      "edit",
      "read",
    ]);
    expect(beforeEnd.activity.every((entry) => entry.ok)).toBe(true);
    const putActivity = beforeEnd.activity[2];
    expect(putActivity.workId).toBe(WORK_ID);
    expect(putActivity.pageId).toBe(PAGE_ID);
    expect(putActivity.frameIds).toEqual([FRAME_ID]);
    const editActivity = beforeEnd.activity[4];
    expect(editActivity.workId).toBe(WORK_ID);
    expect(editActivity.frameIds).toEqual([FRAME_ID]);

    activeHost.child.stdin.write("end\n");
    await expect
      .poll(async () => (await readState()).ended, { timeout: 10_000 })
      .toBe(true);
    const refused = await activeMcp.callTool("canvas_read", {
      workId: WORK_ID,
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/turn|ended|active/i);
    await expect
      .poll(() => page.evaluate(() => window.__canvasE2E?.ended ?? false))
      .toBe(true);
  });
});
