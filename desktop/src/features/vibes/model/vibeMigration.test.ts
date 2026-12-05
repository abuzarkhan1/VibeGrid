// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function stubStorage(entries: [string, string][]) {
  const stored = new Map(entries);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  return stored;
}

it("turns each project's Mono into one of its own that works on that project", async () => {
  const stored = stubStorage([
    ["vibegrid:project-agents", JSON.stringify({ "/code/app": "chat-1" })],
    [
      "vibegrid:project-agent-profiles",
      JSON.stringify({
        "/code/app": { name: "Skull", claim: "claimed" },
        "/code/site": { claim: "claimed" },
        "/code/off": { claim: "declined" },
      }),
    ],
  ]);
  const { isVibeSession, listVibes, vibeForSession } = await import("./vibe");

  const monos = listVibes();
  expect(monos.map((mono) => mono.projects)).toEqual([
    ["/code/app"],
    ["/code/site"],
  ]);
  expect(vibeForSession("chat-1")).toMatchObject({
    name: "Skull",
    projects: ["/code/app"],
    legacyProject: "/code/app",
  });
  expect(isVibeSession("chat-1")).toBe(true);
  expect(monos[1].sessionId).toBeUndefined();
  expect(
    [...stored.keys()].filter((key) => /agent|monos|profiles/.test(key)),
  ).toEqual([]);
});

it("migrates only once, so a deleted Mono stays deleted", async () => {
  stubStorage([["vibegrid:monos", JSON.stringify({ "/code/app": "chat-1" })]]);
  const mono = await import("./vibe");
  const [only] = mono.listVibes();
  mono.removeVibe(only.id);
  vi.resetModules();
  const again = await import("./vibe");
  expect(again.listVibes()).toEqual([]);
});


it("copies the previous roster to the Vibe key without losing its data", async () => {
  const roster = JSON.stringify([{ id: "saved-agent", color: "#fff", projects: ["/repo"] }]);
  const stored = stubStorage([["vibegrid:mono-roster", roster]]);
  const { listVibes } = await import("./vibe");
  expect(listVibes()).toMatchObject([{ id: "saved-agent", projects: ["/repo"] }]);
  expect(stored.get("vibegrid:vibe-roster")).toBe(roster);
  expect(stored.get("vibegrid:mono-roster")).toBe(roster);
});

it("prefers the new roster when both versions exist", async () => {
  stubStorage([
    ["vibegrid:mono-roster", JSON.stringify([{ id: "old", color: "#fff", projects: [] }])],
    ["vibegrid:vibe-roster", JSON.stringify([{ id: "new", color: "#fff", projects: [] }])],
  ]);
  const { listVibes } = await import("./vibe");
  expect(listVibes().map((vibe) => vibe.id)).toEqual(["new"]);
});

it("keeps the old roster readable and retries if the new key cannot be written", async () => {
  const roster = JSON.stringify([{ id: "saved", color: "#fff", projects: [] }]);
  const stored = new Map([["vibegrid:mono-roster", roster]]);
  let rejectWrite = true;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === "vibegrid:vibe-roster" && rejectWrite) throw new Error("storage unavailable");
      stored.set(key, value);
    },
    removeItem: (key: string) => stored.delete(key),
  });
  const { listVibes } = await import("./vibe");
  expect(listVibes()[0]?.id).toBe("saved");
  expect(stored.has("vibegrid:vibe-roster")).toBe(false);
  rejectWrite = false;
  expect(listVibes()[0]?.id).toBe("saved");
  expect(stored.get("vibegrid:vibe-roster")).toBe(roster);
});
