import { pathKey } from "../../../shared/lib/paths";

export type EditorEdit = {
  from: number;
  to: number;
  text: string;
};

type Applier = (edits: readonly EditorEdit[]) => void;

const appliers = new Map<string, Applier>();

export function registerEditorEdits(path: string, apply: Applier): () => void {
  const key = pathKey(path);
  appliers.set(key, apply);
  return () => {
    if (appliers.get(key) === apply) appliers.delete(key);
  };
}

export function applyEditorEdits(
  path: string,
  edits: readonly EditorEdit[],
): boolean {
  const apply = appliers.get(pathKey(path));
  if (!apply) return false;
  apply(edits);
  return true;
}

export function resetEditorEdits(): void {
  appliers.clear();
}
