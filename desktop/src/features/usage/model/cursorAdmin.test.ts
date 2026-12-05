import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  connectCursorAdmin,
  cursorAdminStatus,
  disconnectCursorAdmin,
  loadCursorTeamSpend,
  parseCursorTeamSpend,
} from "./cursorAdmin";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("parseCursorTeamSpend", () => {
  it("converts reported cents to dollars", () => {
    const spend = parseCursorTeamSpend({
      status: "ok",
      totalSpendCents: 12_345,
      memberCount: 7,
      cycleStart: Date.UTC(2026, 10, 1),
      fetchedAt: Date.UTC(2026, 10, 3),
      error: null,
    });
    expect(spend).toEqual({
      status: "ok",
      totalSpendUsd: 123.45,
      memberCount: 7,
      cycleStart: Date.UTC(2026, 10, 1),
      fetchedAt: Date.UTC(2026, 10, 3),
      error: null,
    });
  });

  it("keeps a zero-spend cycle as a real zero", () => {
    const spend = parseCursorTeamSpend({
      status: "ok",
      totalSpendCents: 0,
      memberCount: 1,
      cycleStart: null,
      fetchedAt: Date.UTC(2026, 10, 3),
    });
    expect(spend.totalSpendUsd).toBe(0);
    expect(spend.cycleStart).toBeNull();
  });

  it("refuses a spend response without a usable amount", () => {
    for (const value of [
      { status: "ok" },
      { status: "ok", totalSpendCents: "12.34" },
      { status: "ok", totalSpendCents: -1 },
      { status: "nonsense" },
      null,
    ]) {
      const spend = parseCursorTeamSpend(value);
      expect(spend.status).toBe("error");
      expect(spend.error).toBe("The Cursor team spend response was unexpected.");
    }
  });

  it("keeps the unavailable notice for a missing key", () => {
    const spend = parseCursorTeamSpend({
      status: "unavailable",
      totalSpendCents: null,
      memberCount: null,
      cycleStart: null,
      fetchedAt: Date.UTC(2026, 10, 3),
      error: "Cursor Team Admin API key not connected.",
    });
    expect(spend.status).toBe("unavailable");
    expect(spend.totalSpendUsd).toBeNull();
    expect(spend.error).toBe("Cursor Team Admin API key not connected.");
  });
});

describe("cursor admin commands", () => {
  it("sends a trimmed key to the host and reports connection state", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    await connectCursorAdmin("  key_live_123  ");
    expect(invoke).toHaveBeenCalledWith("cursor_admin_connect", {
      apiKey: "key_live_123",
    });

    vi.mocked(invoke).mockResolvedValueOnce(true);
    await expect(cursorAdminStatus()).resolves.toBe(true);
    expect(invoke).toHaveBeenLastCalledWith("cursor_admin_status");

    vi.mocked(invoke).mockResolvedValueOnce(undefined);
    await disconnectCursorAdmin();
    expect(invoke).toHaveBeenLastCalledWith("cursor_admin_disconnect");
  });

  it("turns a failed spend request into an error result with the host message", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(
      "Cursor rejected this key. A Team Admin API key is required; personal plans are unsupported.",
    );
    const spend = await loadCursorTeamSpend();
    expect(spend.status).toBe("error");
    expect(spend.error).toBe(
      "Cursor rejected this key. A Team Admin API key is required; personal plans are unsupported.",
    );
    expect(spend.fetchedAt).toBeGreaterThan(0);
  });
});
