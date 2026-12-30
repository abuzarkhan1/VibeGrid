// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import {
  DEFAULT_RAIL_TOOLS,
  loadRailTools,
  loadRailView,
  saveRailView,
  toggleRailTool,
} from "./railPreferences";

beforeEach(() => localStorage.clear());

it("starts with the default tools and falls back when storage is damaged", () => {
  expect(loadRailTools()).toEqual(DEFAULT_RAIL_TOOLS);
  localStorage.setItem("vibegrid.railTools", "{nope");
  expect(loadRailTools()).toEqual(DEFAULT_RAIL_TOOLS);
});

it("remembers pinned tools in strip order and ignores unknown ones", () => {
  toggleRailTool(toggleRailTool(loadRailTools(), "hubs"), "board");
  expect(loadRailTools()).toEqual(["inbox", "tasks", "board", "automations", "canvas"]);
  localStorage.setItem("vibegrid.railTools", '["usage","gone","hubs"]');
  expect(loadRailTools()).toEqual(["hubs", "usage"]);
  localStorage.setItem("vibegrid.railTools", "[]");
  expect(loadRailTools()).toEqual([]);
});

it("remembers the chosen session view", () => {
  expect(loadRailView()).toBe("projects");
  saveRailView("recent");
  expect(loadRailView()).toBe("recent");
});
