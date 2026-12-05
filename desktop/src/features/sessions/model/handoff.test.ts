// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  appendPreparingHandoff,
  appendReadyHandoff,
  buildDeterministicHandoff,
  buildHandoffComposerCard,
  buildOutgoingHandoffPrompt,
  chooseHandoffBrief,
  completeHandoff,
  consumeHandoff,
  handoffTurnCard,
  hasSessionEdits,
  lastHandoffBlock,
  pendingHandoff,
  canCreateThreadHandoff,
  planComposerSwitch,
  resolveThreadHandoffTarget,
  restoreAccountAfterFailedHandoff,
  sessionChildHarnesses,
  threadHandoffTargets,
  sessionThroughTurn,
  shouldAskOutgoingAgent,
  userMessagesAfterHandoff,
  withAccountHandoff,
  wrapHandoffPrompt,
} from "./handoff";
import { newSession, type Block, type Session } from "./session";
import {
  newProviderAccount,
  saveProviderAccount,
} from "../../providers/model/providerAccounts";

function sessionWith(
  blocks: Block[],
  extra?: Partial<Session>,
): Session {
  return {
    ...newSession("cursor", "/tmp/project"),
    blocks,
    ...extra,
  };
}

describe("planComposerSwitch", () => {
  it("only updates the composer on an empty session", () => {
    expect(planComposerSwitch(newSession("cursor", "/tmp"), "claude")).toEqual({
      kind: "empty",
      forget: "cursor",
    });
  });

  it("arms a handoff for later instead of running it on picker change", () => {
    const session = sessionWith(
      [{ id: "u1", role: "user", text: "hey" }],
      { providerSessionId: "acp-1" },
    );
    expect(planComposerSwitch(session, "fx")).toEqual({
      kind: "arm",
      pending: {
        from: "cursor",
        fromModel: session.model,
        fromSettings: session.modelSettings,
        fromProviderSessionId: "acp-1",
      },
    });
  });

  it("keeps the original provider when retargeting before send", () => {
    const session = sessionWith([{ id: "u1", role: "user", text: "hey" }], {
      harness: "fx",
      pendingSwitch: {
        from: "cursor",
        fromModel: "cursor:composer-2",
        fromSettings: {},
        fromProviderSessionId: "acp-1",
      },
    });
    const plan = planComposerSwitch(session, "claude");
    expect(plan).toMatchObject({
      kind: "arm",
      pending: { from: "cursor", fromProviderSessionId: "acp-1" },
    });
  });

  it("reverts to the original provider if the user switches back", () => {
    const session = sessionWith([{ id: "u1", role: "user", text: "hey" }], {
      harness: "fx",
      pendingSwitch: {
        from: "cursor",
        fromModel: "cursor:composer-2",
        fromSettings: {},
        fromProviderSessionId: "acp-1",
      },
    });
    expect(planComposerSwitch(session, "cursor")).toEqual({
      kind: "revert",
      restoreProviderSessionId: "acp-1",
    });
  });
});

describe("deterministic handoff", () => {
  it("recaps the chat and files edited, without a Goal heading", () => {
    const brief = buildDeterministicHandoff(
      sessionWith(
        [
          { id: "u1", role: "user", text: "hey whats up" },
          { id: "a1", role: "assistant", text: "Hey — ready to help." },
          {
            id: "t-read",
            role: "tool",
            text: "Read CHANGELOG.md",
            tool: {
              title: "Read CHANGELOG.md",
              kind: "read",
              preview: { kind: "read", path: "/tmp/project/CHANGELOG.md" },
            },
          },
          {
            id: "t-edit",
            role: "tool",
            text: "Edited src/index.css",
            tool: {
              title: "Edited src/index.css",
              kind: "edit",
              preview: { kind: "write", path: "/tmp/project/src/index.css" },
            },
          },
          { id: "u2", role: "user", text: "add dark mode" },
        ],
        { cwd: "/tmp/project" },
      ),
      "add dark mode",
    );
    expect(brief).not.toMatch(/##\s*Goal/i);
    expect(brief).not.toContain("add dark mode");
    expect(brief).toContain("hey whats up");
    expect(brief).toContain("src/index.css");
    expect(brief).not.toContain("CHANGELOG.md");
  });

  it("labels live task progress separately from an authored plan", () => {
    const brief = buildDeterministicHandoff(
      sessionWith([
        { id: "u1", role: "user", text: "fix it" },
        { id: "tasks", role: "tasks", text: "[x] Inspect\n[~] Implement" },
        { id: "plan", role: "plan", text: "Use two layers." },
      ]),
    );
    expect(brief).toContain("## Plan\nUse two layers.");
    expect(brief).toContain("## Current tasks\n[x] Inspect\n[~] Implement");
  });

  it("keeps a short recent recap instead of the whole transcript", () => {
    const brief = buildDeterministicHandoff(
      sessionWith([
        { id: "u1", role: "user", text: "first" },
        { id: "a1", role: "assistant", text: "long ".repeat(400) },
        { id: "u2", role: "user", text: "second" },
        { id: "a2", role: "assistant", text: "ok" },
        { id: "u3", role: "user", text: "third" },
        {
          id: "a3",
          role: "assistant",
          text: "Ready to dig into agent-os whenever you are. ".repeat(20),
        },
        { id: "u4", role: "user", text: "fourth" },
      ]),
      "fourth",
    );
    expect(brief).not.toMatch(/##\s*Goal/i);
    expect(brief).not.toContain("fourth");
    expect(brief).toContain("third");
    expect(brief).toContain("earlier messages omitted");
    expect(brief).not.toContain("first");
    expect(brief.length).toBeLessThan(2_100);
  });

  it("does not treat a greeting-only chat as having session edits", () => {
    const session = sessionWith([
      { id: "u1", role: "user", text: "hey" },
      { id: "a1", role: "assistant", text: "hello" },
      {
        id: "t1",
        role: "tool",
        text: "Read src/App.tsx",
        tool: {
          title: "Read src/App.tsx",
          kind: "read",
          preview: { kind: "read", path: "/tmp/project/src/App.tsx" },
        },
      },
    ]);
    expect(hasSessionEdits(session)).toBe(false);
    expect(
      shouldAskOutgoingAgent({
        ...session,
        pendingSwitch: {
          from: "cursor",
          fromModel: session.model,
          fromSettings: {},
          fromProviderSessionId: "acp-1",
        },
      }),
    ).toBe(false);
  });

  it("prefers a long agent recap over the fallback and drops a Goal heading", () => {
    const agent =
      "## Goal\nadd dark mode\n\n## Session so far\nShipped tokens.\n\n## Files edited in this session\n- src/index.css";
    const session = sessionWith([
      { id: "u1", role: "user", text: "fallback packet" },
    ]);
    expect(chooseHandoffBrief(agent, session)).toContain("Shipped tokens");
    expect(chooseHandoffBrief(agent, session)).toContain("src/index.css");
    expect(chooseHandoffBrief(agent, session)).not.toMatch(/##\s*Goal/i);
    expect(chooseHandoffBrief("too short", session)).toBe(
      "## Session so far\nUser: fallback packet",
    );
  });
});

describe("handoff block lifecycle", () => {
  it("keeps the inject pending until the incoming harness accepts a turn", () => {
    let session = appendPreparingHandoff(
      sessionWith([{ id: "u1", role: "user", text: "go" }]),
      "cursor",
      "claude",
    );
    session = completeHandoff(session, "Left: tests");
    expect(pendingHandoff(session)?.text).toContain("Left: tests");
    session = consumeHandoff(session);
    expect(pendingHandoff(session)).toBeNull();
  });

  it("keeps a ready divider pending so a failed first turn can retry the wrap", () => {
    const session = appendReadyHandoff(
      sessionWith([{ id: "u1", role: "user", text: "go" }]),
      "cursor",
      "fx",
      "Session so far: go",
    );
    expect(pendingHandoff(session)).toEqual({
      from: "cursor",
      to: "fx",
      text: "Session so far: go",
    });
    const afterFailedSend = {
      ...session,
      blocks: [
        ...session.blocks,
        { id: "u2", role: "user", text: "hey what is this" },
        { id: "e1", role: "system", text: "fx did not start. fx exited" },
      ],
    };
    expect(pendingHandoff(afterFailedSend)?.from).toBe("cursor");
    expect(userMessagesAfterHandoff(afterFailedSend)).toEqual([
      "hey what is this",
    ]);
  });

  it("tracks the outgoing child while a switch is armed or preparing", () => {
    const armed = sessionWith([{ id: "u1", role: "user", text: "go" }], {
      harness: "claude",
      pendingSwitch: {
        from: "cursor",
        fromModel: "cursor:composer-2",
        fromSettings: {},
      },
    });
    expect(sessionChildHarnesses(armed).sort()).toEqual(["claude", "cursor"]);

    const preparing = {
      ...appendPreparingHandoff(
        sessionWith([{ id: "u1", role: "user", text: "go" }]),
        "cursor",
        "claude",
      ),
      harness: "claude" as const,
    };
    expect(sessionChildHarnesses(preparing).sort()).toEqual([
      "claude",
      "cursor",
    ]);
  });
});

describe("handoff account naming", () => {
  it("rides account ids on preparing and ready dividers", () => {
    const preparing = appendPreparingHandoff(
      sessionWith([{ id: "u1", role: "user", text: "go" }]),
      "claude",
      "claude",
      { from: "default", to: "work" },
    );
    expect(lastHandoffBlock(preparing.blocks)?.handoff).toMatchObject({
      fromAccount: "default",
      toAccount: "work",
    });
    const ready = appendReadyHandoff(
      sessionWith([{ id: "u1", role: "user", text: "go" }]),
      "claude",
      "claude",
      "Session so far: go",
      { from: "default", to: "work" },
    );
    expect(lastHandoffBlock(ready.blocks)?.handoff).toMatchObject({
      fromAccount: "default",
      toAccount: "work",
    });
  });

  it("omits account fields when no accounts are named", () => {
    const preparing = appendPreparingHandoff(
      sessionWith([{ id: "u1", role: "user", text: "go" }]),
      "cursor",
      "claude",
    );
    const handoff = lastHandoffBlock(preparing.blocks)?.handoff;
    expect(handoff?.fromAccount).toBeUndefined();
    expect(handoff?.toAccount).toBeUndefined();
  });
});

describe("sessionThroughTurn", () => {
  it("keeps blocks through the chosen turn and drops later ones", () => {
    const first: Block[] = [
      { id: "u1", role: "user", text: "go" },
      { id: "a1", role: "assistant", text: "working" },
    ];
    const later: Block[] = [{ id: "u2", role: "user", text: "keep going" }];
    const session = sessionWith([...first, ...later]);
    expect(sessionThroughTurn(session, first).blocks).toEqual(first);
  });

  it("returns the session when the turn is not in the transcript", () => {
    const session = sessionWith([{ id: "u1", role: "user", text: "go" }]);
    expect(
      sessionThroughTurn(session, [{ id: "missing", role: "user", text: "go" }])
        .blocks,
    ).toEqual(session.blocks);
  });
});

describe("account handoff keeps the thread's own choices", () => {
  it("switches account in place: same thread, same model, same settings", () => {
    const before = sessionWith([{ id: "u1", role: "user", text: "go" }], {
      harness: "claude",
      providerAccountId: "default",
      providerSessionId: "native-1",
      model: "claude-opus-4-5",
      modelSettings: { thinking: "high", fast: "true" },
    });
    const carried = withAccountHandoff(before, "work", true);
    expect(carried.id).toBe(before.id);
    expect(carried.harness).toBe("claude");
    expect(carried.model).toBe("claude-opus-4-5");
    expect(carried.modelSettings).toEqual({ thinking: "high", fast: "true" });
    // A carried thread is the very same provider session, on the new account.
    expect(carried.providerSessionId).toBe("native-1");
    expect(carried.pendingSwitch).toBeUndefined();
    expect(carried.providerAccountId).toBe("work");
  });

  it("remembers the outgoing model and session when it has to hand off", () => {
    const before = sessionWith([{ id: "u1", role: "user", text: "go" }], {
      harness: "claude",
      providerAccountId: "default",
      providerSessionId: "native-1",
      model: "claude-opus-4-5",
      modelSettings: { thinking: "high" },
    });
    const handoff = withAccountHandoff(before, "work", false);
    expect(handoff.id).toBe(before.id);
    expect(handoff.model).toBe("claude-opus-4-5");
    expect(handoff.providerSessionId).toBeUndefined();
    // The recap is asked of the account that still owns the transcript.
    expect(handoff.pendingSwitch).toMatchObject({
      from: "claude",
      fromModel: "claude-opus-4-5",
      fromSettings: { thinking: "high" },
      fromProviderSessionId: "native-1",
      fromProviderAccountId: "default",
    });
  });
});

describe("handoff composer card", () => {
  it("keeps the recap and a short request for the chip", () => {
    expect(
      buildHandoffComposerCard({
        from: "claude",
        to: "codex",
        brief: "Session so far: footer",
        userRequest: "  fix the footer\nplease  ",
        files: ["a.ts", "b.ts"],
      }),
    ).toEqual({
      from: "claude",
      to: "codex",
      brief: "Session so far: footer",
      request: "fix the footer please",
      files: 2,
    });
  });

  it("drops empty request and file fields on the transcript card", () => {
    expect(
      handoffTurnCard(
        buildHandoffComposerCard({
          from: "cursor",
          to: "pi",
          brief: "hello",
          userRequest: "   ",
          files: [],
        }),
      ),
    ).toEqual({ from: "cursor", to: "pi", kind: "handoff" });
  });
});

describe("wrapHandoffPrompt", () => {
  it("leads with the user request and says this is not a new session", () => {
    const prompt = wrapHandoffPrompt(
      "Session so far: hello",
      "cursor",
      "do the sidebar",
    );
    expect(prompt).toContain("not a new session");
    expect(prompt).toContain("do the sidebar");
    expect(prompt).toContain("Cursor");
    expect(prompt.indexOf("do the sidebar")).toBeLessThan(
      prompt.indexOf("Session so far"),
    );
  });

  it("does not forward a Goal heading in the recap", () => {
    const prompt = wrapHandoffPrompt(
      "## Goal\nhey whats happening\n\n## Session so far\nUser: hey",
      "cursor",
      "hey whats happening",
    );
    expect(prompt).toContain("hey whats happening");
    expect(prompt).toContain("Session so far");
    expect(prompt).not.toMatch(/##\s*Goal/i);
  });

  it("includes user messages sent after the switch when retrying", () => {
    const prompt = wrapHandoffPrompt(
      "## Session so far\nhey what is this",
      "cursor",
      "hello",
      ["hey what is this"],
    );
    expect(prompt).toContain("hello");
    expect(prompt).toContain("hey what is this");
    expect(prompt).toContain("before this message");
  });

  it("tells the outgoing agent not to inspect git", () => {
    expect(buildOutgoingHandoffPrompt("add dark mode")).toContain(
      "Do not run git",
    );
    expect(buildOutgoingHandoffPrompt("add dark mode")).toContain(
      "add dark mode",
    );
    expect(buildOutgoingHandoffPrompt("add dark mode")).toContain(
      "Do not paste the whole transcript",
    );
    expect(buildOutgoingHandoffPrompt("add dark mode")).not.toContain(
      "Goal (the user request)",
    );
  });
});

describe("withAccountHandoff", () => {
  const started = (extra?: Partial<Session>): Session =>
    sessionWith([{ id: "u1", role: "user", text: "go" }], {
      harness: "claude",
      providerSessionId: "thread-1",
      providerAccountId: "personal",
      ...extra,
    });

  it("keeps the provider session when the transcript was carried over", () => {
    const original = started();
    const next = withAccountHandoff(original, "work", true);
    expect(next.providerAccountId).toBe("work");
    expect(next.providerSessionId).toBe("thread-1");
    expect(next.pendingSwitch).toBeUndefined();
    expect(next.accountHandoffRollback).toMatchObject({
      from: "claude",
      fromProviderSessionId: "thread-1",
      fromProviderAccountId: "personal",
    });
    expect(next.blocks).toEqual(original.blocks);
  });

  it("hands off to a new provider session without skipping the outgoing recap", () => {
    const original = started();
    const next = withAccountHandoff(original, "work", false);
    expect(next.providerAccountId).toBe("work");
    expect(next.providerSessionId).toBeUndefined();
    expect(next.pendingSwitch).toMatchObject({
      from: "claude",
      fromModel: original.model,
      fromSettings: original.modelSettings,
      fromProviderSessionId: "thread-1",
      fromProviderAccountId: "personal",
    });
    // A healthy account can still be asked for a recap, unlike a limited one.
    expect(next.pendingSwitch?.skipOutgoingRecap).toBeFalsy();
  });

  it("keeps an already armed switch instead of re-arming it", () => {
    const pending = {
      from: "codex" as const,
      fromModel: "gpt-5",
      fromSettings: {},
      fromProviderSessionId: "old-thread",
      fromProviderAccountId: "personal",
    };
    const next = withAccountHandoff(
      started({ pendingSwitch: pending }),
      "work",
      false,
    );
    expect(next.pendingSwitch).toEqual(pending);
  });

  it("preserves a recap skip the armed switch already carries", () => {
    const next = withAccountHandoff(
      started({
        pendingSwitch: {
          from: "claude",
          fromModel: "opus",
          fromSettings: {},
          skipOutgoingRecap: true,
        },
      }),
      "work",
      false,
    );
    expect(next.pendingSwitch?.skipOutgoingRecap).toBe(true);
  });

  it("leaves a session without a provider thread to a plain account swap", () => {
    const next = withAccountHandoff(
      started({ providerSessionId: undefined }),
      "work",
      false,
    );
    expect(next.providerAccountId).toBe("work");
    expect(next.pendingSwitch).toMatchObject({
      from: "claude",
      fromProviderAccountId: "personal",
    });
    expect(next.pendingSwitch?.fromProviderSessionId).toBeUndefined();
  });
});

describe("handoff divider accounts", () => {
  it("records the outgoing and incoming accounts on a preparing divider", () => {
    const session = appendPreparingHandoff(sessionWith([]), "claude", "claude", {
      from: "personal",
      to: "work",
    });
    expect(lastHandoffBlock(session.blocks)?.handoff).toMatchObject({
      from: "claude",
      to: "claude",
      status: "preparing",
      fromAccount: "personal",
      toAccount: "work",
    });
  });

  it("keeps the account ids when the divider completes", () => {
    const session = appendPreparingHandoff(sessionWith([]), "claude", "claude", {
      from: "personal",
      to: "work",
    });
    const completed = completeHandoff(session, "## Session so far\n- work");
    expect(lastHandoffBlock(completed.blocks)?.handoff).toMatchObject({
      status: "ready",
      pending: true,
      fromAccount: "personal",
      toAccount: "work",
    });
  });

  it("records accounts on a ready divider", () => {
    const session = appendReadyHandoff(
      sessionWith([]),
      "claude",
      "codex",
      "Session so far: go",
      { from: "personal", to: "work" },
    );
    expect(lastHandoffBlock(session.blocks)?.handoff).toMatchObject({
      status: "ready",
      pending: true,
      fromAccount: "personal",
      toAccount: "work",
    });
  });

  it("omits account fields when no accounts are given", () => {
    const session = appendPreparingHandoff(sessionWith([]), "cursor", "fx");
    expect(lastHandoffBlock(session.blocks)?.handoff).toEqual({
      from: "cursor",
      to: "fx",
      status: "preparing",
    });
  });
});

describe("thread handoff preconditions", () => {
  it("offers a handoff only for an idle thread on a provider Accounts covers", () => {
    expect(canCreateThreadHandoff({ busy: false, harness: "claude" })).toBe(true);
    expect(canCreateThreadHandoff({ busy: true, harness: "claude" })).toBe(false);
    // A provider with a single login has nowhere to hand the thread off to.
    expect(canCreateThreadHandoff({ busy: false, harness: "cursor" })).toBe(
      false,
    );
  });

  it("offers the provider's other accounts as targets, never the running one", () => {
    const work = newProviderAccount("claude", "Work");
    saveProviderAccount(work);
    const targets = threadHandoffTargets({
      harness: "claude",
      providerAccountId: "default",
    });
    expect(targets.map((account) => account.id)).toContain(work.id);
    expect(targets.some((account) => account.id === "default")).toBe(false);
    // The other side of the same check: picking the running account is a no-op.
    expect(
      threadHandoffTargets({ harness: "claude", providerAccountId: work.id }).some(
        (account) => account.id === work.id,
      ),
    ).toBe(false);
    expect(threadHandoffTargets({ harness: "cursor" })).toEqual([]);
  });

  it("refuses a handoff while the turn runs, and for an account the provider lacks", () => {
    const idle = { busy: false, harness: "claude" as const, providerAccountId: "default" };
    expect(resolveThreadHandoffTarget(idle, "default")).toBe(false);
    expect(resolveThreadHandoffTarget(idle, "missing-account")).toBe(false);
    expect(resolveThreadHandoffTarget({ ...idle, busy: true }, "default")).toBe(
      false,
    );
  });
});

describe("failed handoff restore", () => {
  const pending = {
    from: "claude" as const,
    fromModel: "claude-opus",
    fromSettings: {},
    fromProviderSessionId: "native-1",
    fromProviderAccountId: "default",
  };

  it("returns the thread to the account it came from", () => {
    const moved = sessionWith(
      [
        { id: "u1", role: "user", text: "carry on" },
        {
          id: "h1",
          role: "handoff",
          text: "Preparing a handoff",
          handoff: {
            from: "claude",
            to: "claude",
            status: "preparing",
            fromAccount: "default",
            toAccount: "work",
          },
        },
      ],
      { harness: "claude", providerAccountId: "work", providerSessionId: undefined },
    );
    const restored = restoreAccountAfterFailedHandoff(moved, pending);
    expect(restored?.providerAccountId).toBe("default");
    expect(restored?.providerSessionId).toBe("native-1");
    expect(restored?.pendingSwitch).toBeUndefined();
    // The divider that never became ready is gone: the thread never moved.
    expect(restored?.blocks.some((block) => block.role === "handoff")).toBe(false);
    expect(restored?.blocks.map((block) => block.id)).toEqual(["u1"]);
  });

  it("restores a default-account thread, which stores no account id at all", () => {
    // The common shape: a thread on the provider's own login never stored an
    // account id, so the fallback handoff carries `undefined` as its source.
    const moved = sessionWith([{ id: "u1", role: "user", text: "go" }], {
      harness: "claude",
      providerAccountId: "work",
      providerSessionId: undefined,
    });
    const restored = restoreAccountAfterFailedHandoff(moved, {
      from: "claude",
      fromModel: "claude-opus-4-5",
      fromSettings: {},
      fromProviderSessionId: undefined,
      fromProviderAccountId: undefined,
    });
    expect(restored?.providerAccountId).toBe("default");
    expect(restored?.providerSessionId).toBeUndefined();
  });

  it("leaves a thread alone when nothing moved", () => {
    const stayed = sessionWith([], {
      harness: "claude",
      providerAccountId: "default",
    });
    expect(restoreAccountAfterFailedHandoff(stayed, pending)).toBeNull();
    expect(restoreAccountAfterFailedHandoff(stayed, null)).toBeNull();
    // Nothing to undo when the thread already sits on the source account,
    // whether it named it or left it to the provider's default.
    expect(
      restoreAccountAfterFailedHandoff(
        { ...stayed, providerAccountId: "default" },
        { ...pending, fromProviderAccountId: undefined },
      ),
    ).toBeNull();
  });

  it("keeps a ready divider, which already told the provider what it needs", () => {
    const ready = sessionWith(
      [
        {
          id: "h1",
          role: "handoff",
          text: "## Session so far",
          handoff: {
            from: "claude",
            to: "claude",
            status: "ready",
            fromAccount: "default",
            toAccount: "work",
          },
        },
      ],
      { harness: "claude", providerAccountId: "work" },
    );
    expect(restoreAccountAfterFailedHandoff(ready, pending)?.blocks).toHaveLength(
      1,
    );
  });
});
