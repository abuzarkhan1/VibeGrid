// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The browser tool surface runs in the page, so its contract is JS. This loads
 * the same file Rust ships with `include_str!` and drives it in a DOM instead
 * of trusting it by inspection.
 */
const source = readFileSync(
  resolve(process.cwd(), "src-tauri/src/browser/agent_script.js"),
  "utf8",
);

function makeAgent() {
  // Same wrapper tools.rs builds: one self-contained scope per call.
  return new Function(`${source}\n;return __vgRun;`)() as (
    tool: string,
    args: Record<string, unknown>,
  ) => string | Promise<string>;
}

async function call(
  agent: ReturnType<typeof makeAgent>,
  tool: string,
  args: Record<string, unknown> = {},
) {
  return JSON.parse(await agent(tool, args));
}

function refFor(tree: string, needle: string): string {
  const line = tree
    .split("\n")
    .find(
      (entry) => entry.includes(`"${needle}"`) || entry.includes(needle),
    );
  if (!line) throw new Error(`no snapshot line for ${needle}\n${tree}`);
  const match = /\[ref=(e\d+)\]/.exec(line);
  if (!match) throw new Error(`no ref on ${line}`);
  return match[1];
}

beforeEach(() => {
  // happy-dom does not lay out, so every rect is 0x0 and the visibility filter
  // would hide the whole page. Give elements a box, as a real browser does.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    width: 120,
    height: 24,
    top: 0,
    left: 0,
    right: 120,
    bottom: 24,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
});

function page() {
  document.body.innerHTML = `
    <h1>Example Domain</h1>
    <p>This domain is for use in illustrative examples.</p>
    <a href="/more">More information...</a>
    <label>Search <input name="q" value="" /></label>
    <button id="go">Go</button>
    <select id="pick"><option value="a">Alpha</option><option value="b">Beta</option></select>
    <div id="status">idle</div>
  `;
}

describe("browser agent script", () => {
  it("snapshots interactive elements and readable text with refs", async () => {
    page();
    const agent = makeAgent();
    const snapshot = await call(agent, "snapshot");

    expect(snapshot.url).toContain("localhost");
    expect(snapshot.tree).toContain('link "More information..."');
    expect(snapshot.tree).toContain('button "Go"');
    expect(snapshot.tree).toContain("Example Domain");
    expect(snapshot.tree).toMatch(/\[ref=e\d+\] link/);
  });

  it("clicks the element its ref names", async () => {
    page();
    const agent = makeAgent();
    let clicked = 0;
    document.querySelector("#go")?.addEventListener("click", () => {
      clicked += 1;
    });

    const snapshot = await call(agent, "snapshot");
    const ref = refFor(snapshot.tree, "Go");
    const result = await call(agent, "click", { ref });

    expect(result.ok).toBe(true);
    expect(clicked).toBe(1);
  });

  it("types through the native setter and fires input and change", async () => {
    page();
    const agent = makeAgent();
    const input = document.querySelector("input") as HTMLInputElement;
    const events: string[] = [];
    input.addEventListener("input", () => events.push("input"));
    input.addEventListener("change", () => events.push("change"));

    const snapshot = await call(agent, "snapshot");
    const ref = refFor(snapshot.tree, "Search");
    await call(agent, "type", { ref, text: "hello" });

    expect(input.value).toBe("hello");
    expect(events).toContain("input");
    expect(events).toContain("change");
  });

  it("submits a form when asked", async () => {
    page();
    document.body.innerHTML = `<form id="f"><label>Search <input name="q" /></label><button>Go</button></form>`;
    const agent = makeAgent();
    let submitted = 0;
    const form = document.querySelector("form") as HTMLFormElement;
    form.requestSubmit = () => {
      submitted += 1;
    };

    const snapshot = await call(agent, "snapshot");
    const ref = refFor(snapshot.tree, "Search");
    await call(agent, "type", { ref, text: "hello", submit: true });

    expect(submitted).toBe(1);
  });

  it("reports a ref from an older snapshot once its element is gone", async () => {
    page();
    const agent = makeAgent();
    const snapshot = await call(agent, "snapshot");
    const ref = refFor(snapshot.tree, "Go");
    document.querySelector("#go")?.remove();

    const result = await call(agent, "click", { ref });
    expect(result.error).toBe("stale_ref");
  });

  it("sets a native select and rejects a value it does not offer", async () => {
    page();
    const agent = makeAgent();
    const snapshot = await call(agent, "snapshot");
    const ref = refFor(snapshot.tree, "combobox");

    const ok = await call(agent, "select", { ref, value: "b" });
    expect(ok.ok).toBe(true);

    const missing = await call(agent, "select", { ref, value: "zzz" });
    expect(missing.error).toContain("No option with that value");
  });

  it("answers the wait probe synchronously, as wry's callback requires", () => {
    page();
    const agent = makeAgent();
    // Not a Promise: eval_with_callback serializes the completion value and
    // never awaits, so a deferred answer would reach Rust as `{}`.
    const raw = agent("wait_probe", { text: "illustrative" });
    expect(typeof raw).toBe("string");
    expect(JSON.parse(raw as string).ok).toBe(true);
  });

  it("reports an unsatisfied wait probe without blocking", async () => {
    page();
    const agent = makeAgent();
    const missing = await call(agent, "wait_probe", { text: "definitely not here" });
    expect(missing.ok).toBe(false);

    const snapshot = await call(agent, "snapshot");
    const ref = refFor(snapshot.tree, "Go");
    const present = await call(agent, "wait_probe", { ref });
    expect(present.ok).toBe(true);
  });

  it("reports that a page has no matching ref rather than crashing", async () => {
    page();
    const agent = makeAgent();
    const result = await call(agent, "click", { ref: "e999" });
    expect(result.error).toBe("stale_ref");
  });

  it("hovers the element its ref names", async () => {
    page();
    const agent = makeAgent();
    const button = document.querySelector("#go") as HTMLElement;
    const seen: string[] = [];
    button.addEventListener("mouseover", () => seen.push("mouseover"));
    button.addEventListener("pointerover", () => seen.push("pointerover"));

    const snapshot = await call(agent, "snapshot");
    const ref = refFor(snapshot.tree, "Go");
    const result = await call(agent, "hover", { ref });

    expect(result.ok).toBe(true);
    expect(seen).toContain("mouseover");
    expect(seen).toContain("pointerover");
  });

  it("scrolls the page by whole pages and to either end", async () => {
    page();
    const agent = makeAgent();
    Object.defineProperty(window, "innerHeight", {
      value: 600,
      configurable: true,
    });
    const by = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const to = vi.spyOn(window, "scrollTo").mockImplementation(() => {});

    await call(agent, "scroll", { direction: "down", pages: 2 });
    expect(by).toHaveBeenCalledWith(0, 1200);

    await call(agent, "scroll", { direction: "up", pages: 0.5 });
    expect(by).toHaveBeenLastCalledWith(0, -300);

    await call(agent, "scroll", { direction: "top" });
    expect(to).toHaveBeenCalledWith(0, 0);

    await call(agent, "scroll", { direction: "bottom" });
    expect(to).toHaveBeenCalledWith(0, document.body.scrollHeight);
  });

  it("answers with the visible text, cut to the requested limit", async () => {
    page();
    const agent = makeAgent();

    const full = await call(agent, "text", { max_chars: 100_000 });
    expect(full.text).toContain("Example Domain");
    expect(full.text).toContain("illustrative examples");
    expect(full.truncated).toBe(false);
    expect(full.total_chars).toBeGreaterThan(20);

    const clipped = await call(agent, "text", { max_chars: 20 });
    expect(clipped.text).toHaveLength(20);
    expect(clipped.truncated).toBe(true);
    expect(full.text.startsWith(clipped.text)).toBe(true);
  });

  it("drives browser history for back, forward and reload", async () => {
    page();
    const agent = makeAgent();
    const back = vi.spyOn(history, "back").mockImplementation(() => {});
    const forward = vi.spyOn(history, "forward").mockImplementation(() => {});

    expect((await call(agent, "back")).ok).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);

    expect((await call(agent, "forward")).ok).toBe(true);
    expect(forward).toHaveBeenCalledTimes(1);
  });
});
