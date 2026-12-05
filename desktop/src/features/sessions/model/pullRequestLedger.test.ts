// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dismissThreadPullRequest,
  indexThreadPullRequests,
  rememberThreadPullRequests,
  threadPullRequestBadge,
  threadPullRequests,
} from "./pullRequestLedger";

const readSession = vi.hoisted(() => vi.fn());
vi.mock("../data/sessionStore", () => ({ readSession }));
import type { PullRequestLink } from "./threadPullRequests";

const link = (number: number): PullRequestLink => ({
  key: `github.com/acme/app/${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  host: "github.com",
  repository: "acme/app",
  number,
});

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("pull request ledger", () => {
  it("reports nothing for a thread never remembered", () => {
    expect(threadPullRequestBadge("session-1").count).toBe(0);
    expect(threadPullRequestBadge("session-1").newestUrl).toBeNull();
    expect(threadPullRequests("session-1")).toEqual([]);
  });

  it("stores the count, the newest link and the list", () => {
    rememberThreadPullRequests("session-1", [link(1), link(2)]);
    const badge = threadPullRequestBadge("session-1");
    expect(badge.count).toBe(2);
    expect(badge.newestUrl).toBe("https://github.com/acme/app/pull/2");
    expect(badge.items.map((item) => item.number)).toEqual([1, 2]);
  });

  it("hides a link the user dismissed, and keeps it hidden on a rescan", () => {
    rememberThreadPullRequests("session-1", [link(1), link(2)]);
    dismissThreadPullRequest("session-1", link(1).key);
    expect(threadPullRequests("session-1").map((item) => item.number)).toEqual([2]);
    // The transcript still mentions #1, so the same scan must not bring it back.
    rememberThreadPullRequests("session-1", [link(1), link(2)]);
    expect(threadPullRequests("session-1").map((item) => item.number)).toEqual([2]);
  });

  it("notifies listeners only when the badge changes", () => {
    const onChange = vi.fn();
    window.addEventListener("vibegrid:thread-pull-requests-changed", onChange);
    rememberThreadPullRequests("session-1", [link(1)]);
    rememberThreadPullRequests("session-1", [link(1)]);
    expect(onChange).toHaveBeenCalledTimes(1);
    rememberThreadPullRequests("session-1", [link(1), link(3)]);
    expect(onChange).toHaveBeenCalledTimes(2);
    window.removeEventListener("vibegrid:thread-pull-requests-changed", onChange);
  });

  it("forgets a thread that no longer mentions any pull request", () => {
    rememberThreadPullRequests("session-1", [link(4)]);
    rememberThreadPullRequests("session-1", []);
    expect(threadPullRequestBadge("session-1").count).toBe(0);
  });

  it("keeps threads apart", () => {
    rememberThreadPullRequests("session-1", [link(1)]);
    expect(threadPullRequestBadge("session-2").count).toBe(0);
  });
});

describe("unopened thread indexing", () => {
  beforeEach(() => readSession.mockReset());

  it("reads a stored transcript once and remembers its pull requests", async () => {
    readSession.mockResolvedValue({
      blocks: [
        { role: "assistant", text: "Opened https://github.com/acme/app/pull/7" },
      ],
    });
    indexThreadPullRequests("never-opened");
    indexThreadPullRequests("never-opened");
    await vi.waitFor(() =>
      expect(threadPullRequestBadge("never-opened").count).toBe(1),
    );
    expect(readSession).toHaveBeenCalledTimes(1);
    expect(readSession).toHaveBeenCalledWith("never-opened");
  });

  it("retries after a failed read instead of caching the miss", async () => {
    readSession.mockRejectedValueOnce(new Error("offline"));
    indexThreadPullRequests("flaky");
    await vi.waitFor(() => expect(readSession).toHaveBeenCalledTimes(1));
    // Let the rejection settle before asking for the retry.
    await Promise.resolve();
    await Promise.resolve();
    readSession.mockResolvedValueOnce({
      blocks: [{ role: "assistant", text: "https://github.com/acme/app/pull/8" }],
    });
    indexThreadPullRequests("flaky");
    await vi.waitFor(() =>
      expect(threadPullRequestBadge("flaky").count).toBe(1),
    );
  });

  it("ignores a host thread this computer has no transcript for", async () => {
    readSession.mockResolvedValueOnce(null);
    indexThreadPullRequests("host-only-session");
    await vi.waitFor(() => expect(readSession).toHaveBeenCalledTimes(1));
    expect(threadPullRequestBadge("host-only-session").count).toBe(0);
  });
});
