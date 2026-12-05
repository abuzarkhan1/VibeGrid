// FILE: tsConfigLoader.ts
// Purpose: Finds the nearest project tsconfig/jsconfig for an open file and
//          reads it through an injected reader, so the walk is testable without
//          the host and the worker keeps its no-disk boundary.
// Layer: Editor language intelligence

import { readTextFile } from "../../../../platform/tauri/fs";
import {
  isEqualOrInside,
  joinPath,
  parentPath,
  pathKey,
  slash,
} from "../../../../shared/lib/paths";
import type { TsConfigInput } from "./tsConfigOptions";

export type TsConfigTextReader = (path: string) => Promise<string | null>;

const CONFIG_NAMES = ["tsconfig.json", "jsconfig.json"];

async function tryRead(
  read: TsConfigTextReader,
  path: string,
): Promise<string | null> {
  try {
    return await read(path);
  } catch {
    // A missing or unreadable config is the same as no config at all.
    return null;
  }
}

export async function findNearestTsConfig(
  read: TsConfigTextReader,
  filePath: string,
  projectRoot: string,
): Promise<TsConfigInput | null> {
  const root = slash(projectRoot);
  let directory = parentPath(slash(filePath));
  while (isEqualOrInside(directory, root)) {
    for (const name of CONFIG_NAMES) {
      const path = joinPath(directory, name);
      const text = await tryRead(read, path);
      if (text !== null) return { path, text };
    }
    if (pathKey(directory) === pathKey(root)) return null;
    const parent = parentPath(directory);
    if (parent === directory) return null;
    directory = parent;
  }
  return null;
}

/** Reads the nearest config through the host's workspace file API. */
export function loadNearestTsConfig(
  filePath: string,
  projectRoot: string,
): Promise<TsConfigInput | null> {
  return findNearestTsConfig(
    (path) => readTextFile(path),
    filePath,
    projectRoot,
  );
}
