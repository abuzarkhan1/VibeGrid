import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, parse, resolve } from "node:path";
import type { HostDirectory } from "../src/features/connections/model/protocol";

/** Lists host directories for the project picker without reading file contents. */
export async function browseHostDirectories(
  rawPath: unknown,
): Promise<HostDirectory> {
  if (
    rawPath !== undefined &&
    (typeof rawPath !== "string" ||
      rawPath.length > 4096 ||
      rawPath.includes("\0"))
  )
    throw new Error("Invalid directory path");
  // Trim what the picker sent: a folder typed with a leading space is the same
  // folder, and passing the untrimmed string to stat() fails with ENOENT on a
  // path the user can see is right.
  const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
  const requested = trimmed || homedir();
  if (!isAbsolute(requested))
    throw new Error("Choose an absolute directory path");
  const path = resolve(requested);
  // A host error crosses the wire as a sentence, not errno: a picker cannot do
  // anything with "ENOENT: no such file or directory, stat '/x/y'".
  let isDirectory = false;
  try {
    isDirectory = (await stat(path)).isDirectory();
  } catch {
    throw new Error(`There is no folder at ${path} on this computer`);
  }
  if (!isDirectory) throw new Error("Path is not a directory");
  let listing;
  try {
    listing = await readdir(path, { withFileTypes: true });
  } catch {
    throw new Error(`This computer cannot read ${path}`);
  }
  const entries = listing
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 500)
    .map((entry) => ({ name: entry.name, path: resolve(path, entry.name) }));
  return {
    path,
    parent: path === parse(path).root ? null : dirname(path),
    entries,
  };
}
