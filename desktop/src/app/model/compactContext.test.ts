import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import { runColdResumeChoice } from "./coldResumeChoice";

const source = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const start = source.indexOf("  const onCompactContext = useCallback(");
const end = source.indexOf("  const onColdResumeChoice = useCallback(", start);
if (start < 0 || end <= start) throw new Error("Compaction callback not found");
const { code } = transformSync(source.slice(start, end), { loader: "tsx" });

function fixture({ fails = false, busy = false, supported = true } = {}) {
  const sessionsRef = {
    current: [
      {
        id: "cold",
        cwd: "/fixture",
        harness: "claude",
        busy,
        blocks: [],
        model: "test",
      },
    ],
  };
  const events: { type: string }[] = [];
  const compact = runInNewContext(`${code}\nonCompactContext`, {
    useCallback: (fn: unknown) => fn,
    sessionsRef,
    remoteProjectFor: () => undefined,
    canCompactHarnessContext: () => supported,
    compactWithVibeGrid: () => false,
    HARNESS_TITLE: { claude: "Claude" },
    turnGen: { current: new Map() },
    sessionWorkCwd: (session: { cwd: string }) => session.cwd,
    applyHarnessEvent: (session: unknown) => session,
    syncDockBadge: () => {},
    setSessions: () => {},
    compactHarnessContext: async () => {
      if (fails) throw new Error("Compaction refused");
    },
    supportsProviderAccounts: () => false,
    isVibeSession: () => false,
    operatorEnabledInThread: () => false,
    orchestrator: { run: () => undefined },
    enqueueHarnessEvent: (_id: string, event: { type: string }) =>
      events.push(event),
    flushHarnessEvents: () => {},
  }) as (id: string, done: () => void) => boolean;
  let draft = "Keep my message";
  const send = vi.fn(() => true);
  runColdResumeChoice({
    choice: "compact",
    send,
    compactThenSend: (next) => compact("cold", next),
    onAccepted: () => {
      draft = "";
    },
  });
  return { sessionsRef, events, send, draft: () => draft };
}

describe("App cold compaction continuation", () => {
  it("preserves the draft and does not send after a compaction error", async () => {
    const rig = fixture({ fails: true });
    await vi.waitFor(() => expect(rig.sessionsRef.current[0].busy).toBe(false));
    expect(rig.events.some((event) => event.type === "session.error")).toBe(
      true,
    );
    expect(rig.send).not.toHaveBeenCalled();
    expect(rig.draft()).toBe("Keep my message");
  });

  it("sends once after successful compaction and only then clears the draft", async () => {
    const rig = fixture();
    expect(rig.draft()).toBe("Keep my message");
    await vi.waitFor(() => expect(rig.send).toHaveBeenCalledOnce());
    expect(rig.draft()).toBe("");
  });

  it.each([{ busy: true }, { supported: false }])(
    "keeps a declined compaction unsent: %j",
    (options) => {
      const rig = fixture(options);
      expect(rig.send).not.toHaveBeenCalled();
      expect(rig.draft()).toBe("Keep my message");
    },
  );
});
