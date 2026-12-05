import { describe, expect, it } from "vitest";
import {
  sessionExportBlockedReason,
  sessionExportFileName,
  sessionExportMarkdown,
} from "./sessionExport";
import { newSession, type Block, type Session } from "./session";

function block(role: Block["role"], text: string, extra: Partial<Block> = {}): Block {
  return { id: `${role}-${text}`, role, text, ...extra };
}

function sessionWith(blocks: Block[], extra: Partial<Session> = {}): Session {
  return {
    ...newSession("cursor", "/tmp/project", "gpt-5"),
    title: "cursor · Fix login",
    blocks,
    ...extra,
  };
}

describe("sessionExportMarkdown", () => {
  it("writes the title and every user and assistant turn", () => {
    const markdown = sessionExportMarkdown(
      sessionWith([
        block("user", "Fix the login bug"),
        block("assistant", "Done — the guard now trims the email."),
      ]),
    );

    expect(markdown).toContain("# Fix login");
    expect(markdown).toContain("> Exported from VibeGrid.");
    expect(markdown).toContain("## User\n\nFix the login bug");
    expect(markdown).toContain(
      "## Assistant\n\nDone — the guard now trims the email.",
    );
  });

  it("keeps error notices but drops tool, reasoning, and internal rows", () => {
    const markdown = sessionExportMarkdown(
      sessionWith([
        block("user", "Run the tests"),
        block("tool", "npm test", { tool: { title: "npm test" } }),
        block("reasoning", "thinking about it"),
        block("system", "The provider stopped unexpectedly.", { notice: "error" }),
        block("user", "hidden prompt", { internal: true }),
        block("user", "unsent draft", { draft: true }),
        block("assistant", ""),
      ]),
    );

    expect(markdown).toContain("## System\n\nThe provider stopped unexpectedly.");
    expect(markdown).not.toContain("npm test");
    expect(markdown).not.toContain("thinking about it");
    expect(markdown).not.toContain("hidden prompt");
    expect(markdown).not.toContain("unsent draft");
    expect(markdown).not.toContain("## Assistant");
  });
});

describe("sessionExportBlockedReason", () => {
  it("blocks while the session is running", () => {
    expect(
      sessionExportBlockedReason(sessionWith([block("user", "hi")], { busy: true })),
    ).toContain("still running");
  });

  it("blocks while a message is streaming", () => {
    expect(
      sessionExportBlockedReason(
        sessionWith([block("assistant", "partial", { streaming: true })]),
      ),
    ).toContain("streaming");
  });

  it("allows a finished conversation", () => {
    expect(
      sessionExportBlockedReason(sessionWith([block("assistant", "done")])),
    ).toBeNull();
  });
});

describe("sessionExportFileName", () => {
  it("names the file from the display title and the export date", () => {
    expect(
      sessionExportFileName({
        title: "cursor · Fix the login bug!",
        harness: "cursor",
        now: new Date("2026-11-10T09:30:00Z"),
      }),
    ).toBe("vibegrid-thread-fix-the-login-bug-20261110.md");
  });

  it("falls back to a thread slug when the title has no usable characters", () => {
    expect(
      sessionExportFileName({
        title: "cursor · 你好",
        harness: "cursor",
        now: new Date("2026-11-10T09:30:00Z"),
      }),
    ).toBe("vibegrid-thread-thread-20261110.md");
  });
});
