import { describe, expect, it } from "vitest";
import type { Block } from "./session";
import { vibegridToolCall, vibegridWorkSummary } from "./vibegridToolCall";

function shell(text: string): Block {
  return { id: text, role: "tool", text, tool: { kind: "shell" } };
}

describe("VibeGrid CLI tool calls", () => {
  it("recognizes app actions with absolute, quoted, or bare executables", () => {
    expect(
      vibegridToolCall(
        shell(
          "/repo/target/debug/VibeGrid.app/Contents/MacOS/vibegrid app notes.list --json '{}'",
        ),
      )?.label,
    ).toBe("List notes");
    expect(
      vibegridToolCall(
        shell(
          "'/Applications/VibeGrid App/vibegrid' app folders.move --input -",
        ),
      )?.label,
    ).toBe("Move a session");
    expect(
      vibegridToolCall(
        shell('"C:\\Program Files\\VibeGrid\\vibegrid.exe" app notes.list'),
      )?.label,
    ).toBe("List notes");
    expect(vibegridToolCall(shell("vibegrid app --help"))?.label).toBe(
      "View CLI commands",
    );
    expect(
      vibegridToolCall(shell("vibegrid app sessions.read --json '{}'"))?.label,
    ).toBe("Read a session");
    expect(
      vibegridToolCall(shell("vibegrid app sessions.send --json '{}'"))?.label,
    ).toBe("Continue a session");
    expect(
      vibegridToolCall(shell("vibegrid app sessions.draft --json '{}'"))?.label,
    ).toBe("Save a draft");
    for (const [action, label] of [
      ["sessions.stop", "Stop a session"],
      ["sessions.archive", "Archive a session"],
      ["sessions.delete", "Delete a session"],
    ]) {
      expect(
        vibegridToolCall(shell(`vibegrid app ${action} --json '{}'`))?.label,
      ).toBe(label);
    }
    expect(
      vibegridToolCall(shell("vibegrid app notes.write --input -"))?.label,
    ).toBe("Write a note");
    expect(
      vibegridToolCall({
        id: "generic",
        role: "tool",
        text: "Run command:",
        tool: { kind: "other", title: "vibegrid app sessions.start" },
      })?.label,
    ).toBe("Start a session");
    expect(
      vibegridToolCall({
        id: "codex-action",
        role: "tool",
        text: "List",
        tool: {
          kind: "execute",
          preview: { kind: "shell", title: "vibegrid app notes.list" },
        },
      })?.label,
    ).toBe("List notes");
  });

  it("does not restyle unrelated commands or text mentioning the CLI", () => {
    expect(
      vibegridToolCall(shell("echo vibegrid app notes.list")),
    ).toBeUndefined();
    expect(vibegridToolCall(shell("vibegrid control list"))).toBeUndefined();
    expect(
      vibegridToolCall({
        id: "prose",
        role: "assistant",
        text: "vibegrid app notes.list",
      }),
    ).toBeUndefined();
  });

  it("does not compact compound shell commands or hide a longer shell preview", () => {
    for (const command of [
      "vibegrid app notes.list && echo extra",
      "vibegrid app notes.list; echo extra",
      "vibegrid app notes.list | cat",
      "vibegrid app notes.list\necho extra",
      "vibegrid app notes.list --json \"$(echo extra)\"",
    ]) {
      expect(vibegridToolCall(shell(command))).toBeUndefined();
    }
    expect(
      vibegridToolCall({
        id: "short-title",
        role: "tool",
        text: "vibegrid app notes.list",
        tool: {
          kind: "shell",
          title: "vibegrid app notes.list",
          preview: {
            kind: "shell",
            title: "vibegrid app notes.list && echo extra",
          },
        },
      }),
    ).toBeUndefined();
    expect(
      vibegridToolCall(
        shell("vibegrid app sessions.send --json '{\"prompt\":\"a; b\"}'"),
      )?.command,
    ).toBe("vibegrid app sessions.send --json '{\"prompt\":\"a; b\"}'");
  });

  it("names a group only when all its tool calls use VibeGrid", () => {
    const calls = [
      shell("vibegrid app --help"),
      shell("vibegrid app notes.list"),
    ];
    expect(vibegridWorkSummary(calls, true)).toBe("Using VibeGrid");
    expect(vibegridWorkSummary(calls, false)).toBe("Used VibeGrid");
    expect(
      vibegridWorkSummary([...calls, shell("git status")], true),
    ).toBeUndefined();
  });
});
