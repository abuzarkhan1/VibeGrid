// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  addVibeProject,
  createVibe,
  findVibe,
  listVibes,
  vibeLook,
  vibeProjectsPhrase,
  vibeWorksOn,
  removeVibe,
  removeVibeProject,
  reorderVibes,
} from "./vibe";
import { vibeBackgroundKey, vibeChatBackground } from "./vibeBackground";
import { saveProjectChatBackgroundSettings } from "../../projects/model/projectChatBackground";

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("gives each new Mono a color the others are not using", () => {
  const first = createVibe();
  const second = createVibe();
  expect(second.color).not.toBe(first.color);
  expect(vibeLook(first).name).toMatch(/^Vibe[A-Z]/);
  expect(first.projects).toEqual([]);
});

it("adds each project once and takes one away by its path", () => {
  const { id } = createVibe(["/code/app"]);
  addVibeProject(id, "/code/site");
  addVibeProject(id, "/code/app/");
  expect(findVibe(id)?.projects).toEqual(["/code/app", "/code/site"]);
  expect(vibeWorksOn(findVibe(id)!, "/code/site/")).toBe(true);
  removeVibeProject(id, "/code/app/");
  expect(findVibe(id)?.projects).toEqual(["/code/site"]);
});

it("keeps the rail's order and forgets a removed Mono", () => {
  const a = createVibe();
  const b = createVibe();
  const c = createVibe();
  reorderVibes([c.id, a.id, b.id]);
  expect(listVibes().map((mono) => mono.id)).toEqual([c.id, a.id, b.id]);
  removeVibe(a.id);
  expect(listVibes().map((mono) => mono.id)).toEqual([c.id, b.id]);
});

it("names its projects the way a sentence would", () => {
  const project = (name: string) => ({ path: `/code/${name}`, name });
  expect(vibeProjectsPhrase([])).toBe("");
  expect(vibeProjectsPhrase([project("app")])).toBe("app");
  expect(
    vibeProjectsPhrase([project("app"), project("site"), project("api")]),
  ).toBe("app, site and api");
});

it("forgets its background along with the Mono", () => {
  const mono = createVibe();
  saveProjectChatBackgroundSettings(vibeBackgroundKey(mono.id), {
    path: "/bg/mono.png",
    emptyOpacity: 0.24,
    sessionOpacity: 0.24,
    scope: "all",
    effect: "gradient-blur",
  });
  expect(vibeChatBackground(mono.id)?.path).toBe("/bg/mono.png");
  removeVibe(mono.id);
  expect(vibeChatBackground(mono.id)).toBeNull();
});
