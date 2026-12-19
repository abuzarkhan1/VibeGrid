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
