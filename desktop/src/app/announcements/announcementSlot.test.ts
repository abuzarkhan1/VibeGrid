import { describe, expect, it } from "vitest";
import {
  dismissAnnouncement,
  openAnnouncement,
  type AnnouncementSlot,
} from "./announcementSlot";

const empty: AnnouncementSlot = { current: null, pending: [] };

describe("announcement slot", () => {
  it("shows one sheet at a time", () => {
    const first = openAnnouncement(empty, "a");
    const second = openAnnouncement(first, "b");

    expect(second.current).toBe("a");
    expect(second.pending).toEqual(["b"]);
  });

  it("hands the slot to the queued sheet only after the current one is dismissed", () => {
    const queued = openAnnouncement(openAnnouncement(empty, "a"), "b");

    expect(queued.current).toBe("a");

    const handedOff = dismissAnnouncement(queued);

    expect(handedOff.current).toBe("b");
    expect(handedOff.pending).toEqual([]);
  });

  it("closes when the last sheet is dismissed", () => {
    expect(dismissAnnouncement(openAnnouncement(empty, "a"))).toEqual({
      current: null,
      pending: [],
    });
  });

  it("ignores an announcement that is already showing or queued", () => {
    const queued = openAnnouncement(openAnnouncement(empty, "a"), "b");

    expect(openAnnouncement(queued, "a")).toBe(queued);
    expect(openAnnouncement(queued, "b")).toBe(queued);
  });
});
