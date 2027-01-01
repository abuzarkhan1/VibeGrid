import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HEADLESS_ACTIONS } from "../../features/orchestration/model/headlessOrchestration";
import { PINNED_LABEL_MAX_LENGTH } from "../../features/sessions/model/pinnedMessages";
import {
  REPLY_PREVIEW_MAX_LENGTH,
  REPLY_PREVIEW_READ_CHARS,
} from "../../features/sessions/model/replyPreview";

const DESKTOP_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const read = (rel: string) => readFileSync(`${DESKTOP_ROOT}${rel}`, "utf8");

function rustUsizeConst(source: string, name: string): number {
  const match = new RegExp(
    `(?:pub(?:\\([^)]*\\))?\\s+)?const\\s+${name}\\s*:\\s*usize\\s*=\\s*([^;]+);`,
  ).exec(source);
  if (!match) throw new Error(`Missing Rust const ${name}`);
  const expr = match[1].trim();
  const digits = expr.replaceAll("_", "");
  if (/^\d+$/.test(digits)) return Number(digits);
  const mul = /^([A-Z0-9_]+)\s*\*\s*(\d[\d_]*)$/.exec(expr);
  if (mul) return rustUsizeConst(source, mul[1]) * Number(mul[2].replaceAll("_", ""));
  throw new Error(`Unsupported Rust const expression for ${name}: ${expr}`);
}

function rustStringArrayConst(source: string, name: string): string[] {
  const match = new RegExp(
    `(?:pub(?:\\([^)]*\\))?\\s+)?const\\s+${name}\\s*:\\s*(?:&\\s*\\[\\s*&str\\s*\\]|\\[\\s*&str\\s*;\\s*\\d+\\s*\\])\\s*=\\s*&?\\[([\\s\\S]*?)\\];`,
  ).exec(source);
  if (!match) throw new Error(`Missing Rust string array const ${name}`);
  return Array.from(match[1].matchAll(/"([^"]+)"/g), (m) => m[1]);
}

describe("cross-layer invariants", () => {
  it("keeps pinned label limit aligned with Rust pinned_messages", () => {
    const rustMax = rustUsizeConst(read("src-tauri/src/pinned_messages.rs"), "LABEL_MAX");
    expect(PINNED_LABEL_MAX_LENGTH).toBe(rustMax);
  });

  it("keeps todo title limit aligned with Rust todos", () => {
    const tsSource = read("src/features/sessions/model/saveTaskAsTodo.ts");
    const tsMax = Number(/const TITLE_MAX\s*=\s*(\d+)/.exec(tsSource)?.[1]);
    const rustMax = rustUsizeConst(read("src-tauri/src/todos.rs"), "TITLE_MAX");
    expect(tsMax).toBe(rustMax);
  });

  it("keeps reply preview limits aligned with Rust reply_preview", () => {
    const rustSource = read("app/src/reply_preview.rs");
    expect(REPLY_PREVIEW_MAX_LENGTH).toBe(
      rustUsizeConst(rustSource, "REPLY_PREVIEW_MAX_LENGTH"),
    );
    expect(REPLY_PREVIEW_READ_CHARS).toBe(
      rustUsizeConst(rustSource, "REPLY_PREVIEW_READ_CHARS"),
    );
  });

  it("keeps streamable video extensions aligned between UI and Rust fs", () => {
    const tsSource = read("src/features/files/model/filePreview.ts");
    const block = /const VIDEO_MIME_TYPES[^=]*=\s*\{([\s\S]*?)\};/.exec(tsSource)?.[1] ?? "";
    const tsExts = Array.from(block.matchAll(/"\.([^"]+)"\s*:/g), (m) => m[1]).sort();
    const rustExts = rustStringArrayConst(
      read("src-tauri/src/fs.rs"),
      "STREAMABLE_VIDEO_EXTENSIONS",
    ).sort();
    expect(tsExts).toEqual(rustExts);
  });

  it("keeps headless orchestration actions aligned with Rust control_cli", () => {
    const rustActions = rustStringArrayConst(read("src-tauri/src/control_cli.rs"), "ACTIONS");
    expect([...HEADLESS_ACTIONS]).toEqual(rustActions);
  });

  it("keeps TurnState variants aligned between session.ts and Rust turn_lifecycle", () => {
    const tsSource = read("src/features/sessions/model/session.ts");
    const tsType = /export type TurnState\s*=([\s\S]*?);/.exec(tsSource)?.[1] ?? "";
    const tsVariants = Array.from(tsType.matchAll(/"([^"]+)"/g), (m) => m[1]).sort();

    const rustSource = read("app/src/turn_lifecycle.rs");
    const rustEnum = /pub enum TurnState\s*\{([\s\S]*?)\}/.exec(rustSource)?.[1] ?? "";
    const cleaned = rustEnum.replace(/\/\/[^\n]*/g, "").replace(/#\[[^\]]*\]/g, "");
    const rustVariants = Array.from(cleaned.matchAll(/\b([A-Z][A-Za-z0-9]*)\b/g), (m) =>
      m[1].toLowerCase(),
    ).sort();
    expect(tsVariants).toEqual(rustVariants);
  });

  it("keeps macOS dev bundle id aligned with tauri.conf.json", () => {
    const tauriConf = JSON.parse(read("src-tauri/tauri.conf.json")) as { identifier: string };
    const macosSource = read("src-tauri/src/macos.rs");
    const devBundleId = /const DEV_BUNDLE_ID:\s*&str\s*=\s*"([^"]+)"/.exec(macosSource)?.[1];
    expect(devBundleId).toBe(tauriConf.identifier);
  });

  it("keeps backgroundTasks.ts as a zero-import leaf module", () => {
    const source = read("src/features/sessions/model/backgroundTasks.ts");
    expect(source).not.toMatch(/^\s*import\s/m);
  });

  it("keeps VIBEGRID_INCLUDE_CANVAS build flag gating in both Rust build scripts", () => {
    const appBuild = read("app/build.rs");
    const tauriBuild = read("src-tauri/build.rs");
    expect(appBuild).toContain("VIBEGRID_INCLUDE_CANVAS");
    expect(tauriBuild).toContain("VIBEGRID_INCLUDE_CANVAS");
    expect(appBuild).toContain("canvas_feature");
    expect(tauriBuild).toContain("canvas_feature");
  });

  it("ships Design Canvas in releases when the repository variable is unset", () => {
    const workflow = read("../.github/workflows/build.yml");
    expect(workflow).toContain(
      "VIBEGRID_INCLUDE_CANVAS: ${{ vars.VIBEGRID_INCLUDE_CANVAS || '1' }}",
    );
    expect(workflow).toContain("canvas-render-worker.html");
  });
});
