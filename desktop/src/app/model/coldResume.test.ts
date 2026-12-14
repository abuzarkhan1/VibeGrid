import { describe, expect, it, vi } from "vitest";
import { applyColdResumeChoice } from "./coldResume";

type Options = { coldCacheBypass?: boolean; extra?: string };

function pending(overrides: Partial<{
  sessionId: string;
  text: string;
  options: Options | undefined;
}> = {}) {
  return {
    sessionId: "s1",
    text: "Keep my message",
    attachments: [],
    options: { extra: "kept" } as Options | undefined,
    contextTokens: 120_000,
    idleMs: 60_000,
    ...overrides,
  };
}

describe("applyColdResumeChoice", () => {
  it("consumes nothing when there is no pending prompt", () => {
    const clearPrompt = vi.fn();
    expect(
      applyColdResumeChoice("resume", {
        pending: undefined,
        clearPrompt,
        submit: vi.fn(),
        compactThenSend: vi.fn(),
        clearDraft: vi.fn(),
        bumpDraftResetToken: vi.fn(),
      }),
    ).toBe(false);
    expect(clearPrompt).not.toHaveBeenCalled();
  });

  it("clears the prompt and leaves the draft alone on cancel", () => {
    const clearPrompt = vi.fn();
    const submit = vi.fn(() => true);
    expect(
      applyColdResumeChoice("cancel", {
        pending: pending(),
        clearPrompt,
        submit,
        compactThenSend: vi.fn(),
        clearDraft: vi.fn(),
        bumpDraftResetToken: vi.fn(),
      }),
    ).toBe(true);
    expect(clearPrompt).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it("sends with coldCacheBypass and clears the draft only after acceptance", () => {
    const clearDraft = vi.fn();
    const bump = vi.fn();
    const submit = vi.fn(() => true);
    applyColdResumeChoice("resume", {
      pending: pending(),
      clearPrompt: vi.fn(),
      submit,
      compactThenSend: vi.fn(),
      clearDraft,
      bumpDraftResetToken: bump,
    });
    expect(submit).toHaveBeenCalledWith(
      "s1",
      "Keep my message",
      [],
      { extra: "kept", coldCacheBypass: true },
    );
    expect(clearDraft).toHaveBeenCalledWith("s1");
    expect(bump).toHaveBeenCalledWith("s1");
  });

  it("keeps the draft when the send is rejected", () => {
    const clearDraft = vi.fn();
    const bump = vi.fn();
    applyColdResumeChoice("resume", {
      pending: pending(),
      clearPrompt: vi.fn(),
      submit: () => false,
      compactThenSend: vi.fn(),
      clearDraft,
      bumpDraftResetToken: bump,
    });
    expect(clearDraft).not.toHaveBeenCalled();
    expect(bump).not.toHaveBeenCalled();
  });

  it("compacts first and clears the draft only after the follow-up send succeeds", () => {
    const clearDraft = vi.fn();
    let finishCompact!: () => void;
    const submit = vi.fn(() => true);
    const compactThenSend = vi.fn((_sessionId: string, send: () => void) => {
      finishCompact = send;
    });
    applyColdResumeChoice("compact", {
      pending: pending(),
      clearPrompt: vi.fn(),
      submit,
      compactThenSend,
      clearDraft,
      bumpDraftResetToken: vi.fn(),
    });
    expect(compactThenSend).toHaveBeenCalledWith("s1", expect.any(Function));
    expect(submit).not.toHaveBeenCalled();
    expect(clearDraft).not.toHaveBeenCalled();
    finishCompact();
    expect(submit).toHaveBeenCalledOnce();
    expect(clearDraft).toHaveBeenCalledWith("s1");
  });
});
