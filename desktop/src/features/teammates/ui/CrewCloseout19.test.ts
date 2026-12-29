// @vitest-environment happy-dom
import { it, expect } from "vitest";
import {
  notificationChoices,
  setNotificationChoices,
  setTeammateNotificationLevel,
} from "../model/teammateNotifyPrefs";
import { parseGuardrailSettingTarget } from "./SettingLinkCard";
import {
  dueReminder,
  loadProactivitySettings,
  extractFollowUpsFromText,
} from "../model/crewFollowUps";
it("resolves the specific watch without changing ID case", () => {
  expect(
    parseGuardrailSettingTarget("mate", "[[setting:watches:watch:AbC-123]]")
      ?.target.rowId,
  ).toBe("watch-AbC-123");
});
it("isolates event preferences and resets custom choices on mute", () => {
  setNotificationChoices("a", ["question"]);
  expect(notificationChoices("a")).toEqual(["question"]);
  expect(notificationChoices("b")).toContain("reply");
  setTeammateNotificationLevel("a", "muted");
  expect(notificationChoices("a")).toEqual([]);
});
it("excludes future and snoozed followups", () => {
  const items = extractFollowUpsFromText("I will file the report", "p", "m");
  expect(dueReminder(items, loadProactivitySettings(), 10)).toBe(items[0]);
  expect(
    dueReminder(
      items.map((i) => ({ ...i, dueAt: 11 })),
      loadProactivitySettings(),
      10,
    ),
  ).toBeUndefined();
});
