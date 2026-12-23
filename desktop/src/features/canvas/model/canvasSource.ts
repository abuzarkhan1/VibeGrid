import { loadProjectFiles } from "../../files/model/fileIndex";
import { readTextFile } from "../../../platform/tauri/fs";

// Extract bounded navigation and styling hints, never the source body.
// Dynamic paths and framework conventions still need inspection by the agent.
export function sourceSignals(source: string) {
  const text = source.slice(0, 256 * 1024);
  const values = (pattern: RegExp) =>
    [...new Set(Array.from(text.matchAll(pattern), (match) => match[1]))].slice(
      0,
      24,
    );
  return {
    imports: values(
      /\b(?:from|import|require)\s*\(?\s*["']([@\w./-]{1,160})["']/g,
    ),
    destinations: values(
      /\b(?:href|to|navigate|push|replace|redirect)\s*[=(]\s*\{?\s*["'](\/[\w./:-]{0,150})["']/g,
    ),
    components: values(/<([A-Z][\w.]{0,70})\b/g),
    colors: values(
      /(#[\da-f]{3,8}\b|var\(--[\w-]{1,70}\)|\b(?:bg|text|border|ring)-[\w-]{1,50})/gi,
    ),
    states: values(
      /\b((?:is|has)?(?:loading|pending|empty|error|success|disabled|submitting|offline))\b/gi,
    ),
  };
}

export async function inspectSource(cwd: string, name: string) {
  const files = (await loadProjectFiles(cwd)).filter(
    (f) =>
      !f.isDir &&
      /\.(tsx?|jsx?|vue|svelte|html?|astro|swift|dart|kt)$/i.test(f.name),
  );
  const exact = files.find((f) => f.relative === name);
  const candidates = exact
    ? [exact]
    : files.filter(
        (f) => f.name === name || f.name.replace(/\.[^.]+$/, "") === name,
      );
  if (candidates.length !== 1)
    return candidates.length
      ? { ambiguous: candidates.slice(0, 8).map((f) => f.relative) }
      : null;
  const file = candidates[0];
  const src = sourceSignals(await readTextFile(file.path));
  const dirs = file.relative.split("/");
  dirs.pop();
  const nearby = files
    .filter(
      (f) =>
        f !== file &&
        /^(?:_?layout|app|router|routes|theme|tokens|navigation)\./i.test(
          f.name,
        ),
    )
    .sort(
      (a, b) =>
        Number(b.relative.startsWith(dirs.join("/") + "/")) -
        Number(a.relative.startsWith(dirs.join("/") + "/")),
    )
    .slice(0, 8);
  const stem = file.name.replace(/\.[^.]+$/, "");
  const routeFiles = await Promise.all(
    nearby.map(async (f) => {
      const signals = await readTextFile(f.path)
        .then(sourceSignals)
        .catch(() => null);
      return {
        path: f.relative,
        importsTarget: signals?.imports.some(
          (i) =>
            i
              .split("/")
              .pop()
              ?.replace(/\.[^.]+$/, "") === stem,
        ),
        routes: signals?.destinations.slice(0, 8),
      };
    }),
  );
  return { file: file.relative, ...src, routeFiles };
}
