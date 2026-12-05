// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  markAnnouncementSeen,
  readSeenAnnouncements,
  shouldShowAnnouncement,
} from "./announcements";

describe("announcement ledger", () => {
  beforeEach(() => localStorage.clear());

  it("shows an unseen announcement once and remembers the dismissal", () => {
    expect(shouldShowAnnouncement("whats-new:1.2.3")).toBe(true);

    markAnnouncementSeen("whats-new:1.2.3");

    expect(shouldShowAnnouncement("whats-new:1.2.3")).toBe(false);
    expect(JSON.parse(localStorage.getItem("vibegrid:announcements:v1")!)).toEqual(
      { seen: ["whats-new:1.2.3"] },
    );
  });

  it("keeps every other announcement unseen", () => {
    markAnnouncementSeen("whats-new:1.2.3");

    expect(shouldShowAnnouncement("whats-new:1.2.4")).toBe(true);
  });

  it("does not duplicate an id that is dismissed twice", () => {
    markAnnouncementSeen("whats-new:1.2.3");
    markAnnouncementSeen("whats-new:1.2.3");

    expect(readSeenAnnouncements()).toEqual(["whats-new:1.2.3"]);
  });

  it("treats a corrupt ledger as empty", () => {
    localStorage.setItem("vibegrid:announcements:v1", "{not json");

    expect(readSeenAnnouncements()).toEqual([]);
    expect(shouldShowAnnouncement("whats-new:1.2.3")).toBe(true);
  });
});
