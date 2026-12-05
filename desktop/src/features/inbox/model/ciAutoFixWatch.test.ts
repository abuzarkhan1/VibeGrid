// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  findCiAutoFixWatch,
  getCiAutoFixWatches,
  resetCiAutoFixWatches,
  unwatchCiAutoFix,
  updateCiAutoFixWatch,
  watchCiAutoFix,
} from "./ciAutoFixWatch";

beforeEach(() => {
  window.localStorage.clear();
  resetCiAutoFixWatches();
});

describe("ciAutoFixWatch", () => {
  it("adds one owner per PR and re-watching flips disabled back on", () => {
    watchCiAutoFix("acme/web", 12, "/repo", "s1");
    watchCiAutoFix("acme/web", 12, "/repo", "s1");
    expect(getCiAutoFixWatches()).toHaveLength(1);
    updateCiAutoFixWatch("acme/web#12", { status: "paused", pauseReason: "no-push" });
    watchCiAutoFix("acme/web", 12, "/repo", "s1");
    const watch = findCiAutoFixWatch("acme/web", 12);
    expect(watch?.status).toBe("watching");
    expect(watch?.pauseReason).toBeUndefined();
  });

  it("records attempts and handled heads", () => {
    watchCiAutoFix("acme/web", 7, "/repo", null);
    updateCiAutoFixWatch("acme/web#7", {
      attempts: 1,
      lastHandledHeadOid: "abc",
      lastFixFinishedAtMs: 123,
    });
    expect(findCiAutoFixWatch("acme/web", 7)).toMatchObject({
      attempts: 1,
      lastHandledHeadOid: "abc",
    });
  });

  it("removes a watch and persists the change", () => {
    watchCiAutoFix("acme/web", 7, "/repo", null);
    unwatchCiAutoFix("acme/web", 7);
    expect(getCiAutoFixWatches()).toEqual([]);
    expect(window.localStorage.getItem("vibegrid.ciAutoFix.v1")).toBeNull();
  });

  it("drops malformed persisted rows", () => {
    window.localStorage.setItem(
      "vibegrid.ciAutoFix.v1",
      JSON.stringify([
        { id: "acme/web#7", repo: "acme/web", number: 7, cwd: "/repo", sessionId: null, attempts: 0, lastHandledHeadOid: null, lastFixFinishedAtMs: null, status: "watching", updatedAt: 1 },
        "junk",
        { id: "broken" },
      ]),
    );
    resetCiAutoFixWatches();
    expect(getCiAutoFixWatches()).toHaveLength(1);
  });
});
