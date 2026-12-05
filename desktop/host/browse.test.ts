import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browseHostDirectories } from "./browse";

describe("host directory browser", () => {
  it("lists folders without exposing files and rejects relative paths", async () => {
    const root = mkdtempSync(join(tmpdir(), "vibegrid-browse-"));
    try {
      mkdirSync(join(root, "repo"));
      writeFileSync(join(root, "secret.txt"), "private data");
      const result = await browseHostDirectories(root);
      expect(result.path).toBe(root);
      expect(result.entries).toEqual([
        { name: "repo", path: join(root, "repo") },
      ]);
      expect(result.parent).not.toBeNull();
      await expect(browseHostDirectories("relative/path")).rejects.toThrow(
        "absolute",
      );
      await expect(browseHostDirectories("bad\0path")).rejects.toThrow(
        "Invalid",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("host directory browser errors", () => {
  it("trims what the picker sent instead of failing on a stat of the raw string", async () => {
    const root = mkdtempSync(join(tmpdir(), "vibegrid-browse-trim-"));
    try {
      mkdirSync(join(root, "repo"));
      const result = await browseHostDirectories(`  ${root}  `);
      expect(result.path).toBe(root);
      expect(result.entries.map((entry) => entry.name)).toEqual(["repo"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("answers a missing folder in words the picker can show", async () => {
    const missing = join(tmpdir(), "vibegrid-does-not-exist-9f8a");
    await expect(browseHostDirectories(missing)).rejects.toThrow(
      `There is no folder at ${missing} on this computer`,
    );
  });

  it("says a file is not a folder", async () => {
    const root = mkdtempSync(join(tmpdir(), "vibegrid-browse-file-"));
    try {
      const file = join(root, "notes.txt");
      writeFileSync(file, "private data");
      await expect(browseHostDirectories(file)).rejects.toThrow(
        "Path is not a directory",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
