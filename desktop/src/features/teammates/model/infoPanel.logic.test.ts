// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { Block } from "../../sessions/model/session";
import type { TeammateTask } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

import {
  extractLibraryItems,
  filterLibraryItems,
  groupTasksByAge,
  handoffsForTeammate,
} from "./infoPanel.logic";

function block(id: string, text: string, extra: Partial<Block> = {}): Block {
  return {
    id,
    role: "assistant",
    text,
    at: 1_700_000_000_000,
    sentAt: 1_700_000_000_000,
    ...extra,
  } as Block;
}

describe("infoPanel logic", () => {
  it("extracts deduplicated links, media, files and artifacts", () => {
    const blocks: Block[] = [
      block("u1", "Please check https://github.com/acme/app/pull/12.", { role: "user" }),
      block(
        "a1",
        "See [the PR](https://github.com/acme/app/pull/12) and https://vite.dev/guide. File `src/app/main.tsx`.",
        {
          artifactCards: [{ id: "art-1", title: "Report", kind: "markdown" } as never],
        },
      ),
      block("a2", "Screenshot attached", {
        attachments: [
          {
            id: "img-1",
            name: "shot.png",
            kind: "image",
            mimeType: "image/png",
            size: 12,
            data: "data:image/png;base64,AAAA",
          },
        ],
      }),
    ];
    const items = extractLibraryItems(blocks);
    const links = items.filter((i) => i.kind === "link");
    expect(links).toHaveLength(2);
    expect(links[0]?.title).toBe("the PR");
    expect(items.filter((i) => i.kind === "media")).toHaveLength(1);
    expect(items.some((i) => i.kind === "artifact" && i.title === "Report")).toBe(true);
    expect(items.some((i) => i.kind === "file" && i.title === "main.tsx")).toBe(true);
  });

  it("filters by kind and query and sorts newest or oldest", () => {
    const items = [
      { id: "1", kind: "link" as const, blockId: "b1", at: 100, title: "GitHub Repo", url: "https://github.com" },
      { id: "2", kind: "media" as const, blockId: "b2", at: 300, title: "screenshot.png" },
      { id: "3", kind: "file" as const, blockId: "b3", at: 200, title: "README.md", path: "/tmp/README.md" },
      { id: "4", kind: "artifact" as const, blockId: "b4", at: 400, title: "Design Notes" },
    ];
    expect(filterLibraryItems(items, { query: "", filter: "all", sort: "newest" }).map((i) => i.id)).toEqual([
      "4",
      "2",
      "3",
      "1",
    ]);
    expect(filterLibraryItems(items, { query: "readme", filter: "all", sort: "oldest" }).map((i) => i.id)).toEqual(["3"]);
    expect(filterLibraryItems(items, { query: "", filter: "files", sort: "oldest" }).map((i) => i.id)).toEqual(["3", "4"]);
    expect(filterLibraryItems(items, { query: "", filter: "media", sort: "oldest" }).map((i) => i.id)).toEqual(["2"]);
  });

  it("groups tasks by 7-day window and selects teammate handoffs", () => {
    const now = 10_000_000_000;
    const task = (id: string, createdAt: number, updatedAt: number) =>
      ({ taskId: id, createdAt, updatedAt } as TeammateTask);
    const groups = groupTasksByAge(
      [task("old", now - 20 * 86_400_000, now - 10 * 86_400_000), task("fresh", now - 2 * 86_400_000, now - 1000)],
      now,
    );
    expect(groups.older.map((t) => t.taskId)).toEqual(["old"]);
    expect(groups.thisWeek.map((t) => t.taskId)).toEqual(["fresh"]);

    const delegations = [
      { delegationId: "d1", fromTeammateId: "me", toTeammateId: "other", updatedAt: 1 },
      { delegationId: "d2", fromTeammateId: "other", toTeammateId: "third", updatedAt: 2 },
    ] as never[];
    expect(handoffsForTeammate(delegations, "me").map((d) => d.delegationId)).toEqual(["d1"]);
  });
});
