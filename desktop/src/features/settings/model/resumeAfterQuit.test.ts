// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadResumeAfterQuit,
  saveResumeAfterQuit,
  subscribeResumeAfterQuit,
} from "./resumeAfterQuit";

beforeEach(() => {
  window.localStorage.clear();
  window.dispatchEvent(new Event("vibegrid:resume-after-quit-changed"));
});

describe("resumeAfterQuit", () => {
  it("defaults to true and round-trips the choice", () => {
    expect(loadResumeAfterQuit()).toBe(true);
    saveResumeAfterQuit(false);
    expect(loadResumeAfterQuit()).toBe(false);
    saveResumeAfterQuit(true);
    expect(loadResumeAfterQuit()).toBe(true);
  });

  it("treats a stored junk value as resume", () => {
    window.localStorage.setItem("vibegrid.resumeAfterQuit", "sometimes");
    window.dispatchEvent(new Event("vibegrid:resume-after-quit-changed"));
    expect(loadResumeAfterQuit()).toBe(true);
  });

  it("notifies subscribers through the change event", () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeResumeAfterQuit(() => {
      seen.push(loadResumeAfterQuit());
    });
    saveResumeAfterQuit(false);
    unsubscribe();
    saveResumeAfterQuit(true);
    expect(seen).toEqual([false]);
  });
});
