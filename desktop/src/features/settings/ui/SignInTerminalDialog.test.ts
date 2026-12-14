// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { SignInTerminalDialog } from "./SignInTerminalDialog";
import { trackProviderAuth } from "../../telemetry/telemetry";

vi.mock("../../telemetry/telemetry", () => ({ trackProviderAuth: vi.fn() }));

const terminals: { id: string; initialInput?: string; active: boolean }[] = [];
vi.mock("../../terminal/ui/TerminalView", () => ({
  TerminalView: (props: {
    id: string;
    initialInput?: string;
    active: boolean;
  }) => {
    terminals.push(props);
    return null;
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => true,
}));
vi.mock("../../../platform/tauri/fs", () => ({
  homeDir: async () => "/Users/tester",
}));

let container: HTMLDivElement;
let root: Root;
let authState: "authenticated" | "unauthenticated" | "unknown";

async function render(
  props: Partial<Parameters<typeof SignInTerminalDialog>[0]> = {},
) {
  await act(async () =>
    root.render(
      createElement(SignInTerminalDialog, {
        provider: "claude",
        accountId: "account-work",
        label: "Work",
        command: "claude-work",
        onCancel: () => {},
        onSignedIn: () => {},
        pollIntervalMs: 10,
        timeoutMs: 60_000,
        ...props,
      }),
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  terminals.length = 0;
  vi.mocked(trackProviderAuth).mockReset();
  authState = "unauthenticated";
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (command) => {
      if (command === "provider_auth_status") return authState;
      return undefined;
    });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("sign-in terminal dialog", () => {
  it("runs the profile's login command in an embedded terminal", async () => {
    await render();
    const terminal = terminals.at(-1);
    expect(terminal?.id).toBe("signin-claude-account-work");
    expect(terminal?.initialInput).toBe("claude-work auth login\r");
    expect(document.body.textContent).toContain("Sign in to Claude");
    expect(document.body.textContent).toContain("Work");
  });

  it("closes on its own once the provider confirms the sign-in", async () => {
    const onSignedIn = vi.fn();
    authState = "authenticated";
    await render({ onSignedIn });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(trackProviderAuth).mock.calls).toEqual([["claude", "provider_sign_in_opened"], ["claude", "provider_sign_in_confirmed"]]);
  });

  it("reports a timeout with an actionable message", async () => {
    const onSignedIn = vi.fn();
    await render({ onSignedIn, timeoutMs: 30 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(document.body.textContent?.toLowerCase()).toContain("timed out");
    expect(trackProviderAuth).toHaveBeenCalledWith("claude", "provider_sign_in_timed_out");
  });

  it("cancel closes the dialog without signing in", async () => {
    const onCancel = vi.fn();
    const onSignedIn = vi.fn();
    await render({ onCancel, onSignedIn });
    const close = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Close"),
    );
    await act(async () => close?.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it.each([
    ["opencode", "opencode-work", "opencode-work auth login\r"],
    ["minimax", "mcode-work", "mcode-work login\r"],
    ["kimi", "kimi-work", "kimi-work\r"],
  ] as const)(
    "types the %s profile sign-in command and waits for manual confirmation",
    async (provider, command, initialInput) => {
      const onSignedIn = vi.fn();
      await render({
        provider,
        command,
        onSignedIn,
        pollIntervalMs: 10,
        timeoutMs: 60_000,
      });
      const terminal = terminals.at(-1);
      expect(terminal?.initialInput).toBe(initialInput);
      // No provider auth-status polling for these CLIs; they wait for manual
      // confirmation until the dialog timeout.
      expect(
        vi
          .mocked(invoke)
          .mock.calls.some(([name]) => name === "provider_auth_status"),
      ).toBe(false);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      expect(document.body.textContent?.toLowerCase()).not.toContain(
        "timed out",
      );
      expect(onSignedIn).not.toHaveBeenCalled();

      const confirm = [...document.querySelectorAll("button")].find((button) =>
        button.textContent?.includes("I've finished signing in"),
      );
      expect(confirm).toBeTruthy();
      await act(async () => confirm?.click());
      expect(onSignedIn).toHaveBeenCalledTimes(1);
      expect(vi.mocked(trackProviderAuth).mock.calls).toEqual([
        [provider, "provider_sign_in_opened"],
        [provider, "provider_sign_in_confirmed"],
      ]);
    },
  );

  it("times out manual sign-in providers and disables confirmation", async () => {
    const onSignedIn = vi.fn();
    await render({
      provider: "kimi",
      command: "kimi-work",
      onSignedIn,
      timeoutMs: 30,
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    expect(document.body.textContent?.toLowerCase()).toContain("timed out");
    expect(trackProviderAuth).toHaveBeenCalledWith(
      "kimi",
      "provider_sign_in_timed_out",
    );
    const confirm = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("I've finished signing in"),
    ) as HTMLButtonElement | undefined;
    expect(confirm?.disabled).toBe(true);
    await act(async () => confirm?.click());
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("tells Kimi users to type /login in the terminal", async () => {
    await render({ provider: "kimi", command: "kimi-work" });
    const text = document.body.textContent ?? "";
    expect(text).toContain("/login");
    expect(text).toContain("Type");
    expect(text).toContain("Kimi");
  });

  it("says VibeGrid cannot verify providers without a status probe", async () => {
    await render({ provider: "opencode", command: "opencode-work" });
    const text = document.body.textContent ?? "";
    expect(text).toContain("cannot check this provider's sign-in automatically");
  });
});
