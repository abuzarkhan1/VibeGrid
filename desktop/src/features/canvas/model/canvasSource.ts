import { loadProjectFiles } from "../../files/model/fileIndex";
import { readTextFile } from "../../../platform/tauri/fs";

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
    typography: values(
      /\b((?:font-(?:family|size|weight)|line-height|letter-spacing)\s*:\s*[\w .,%()'"-]{1,80}|(?:font|leading|tracking)-[\w-]{1,40})/gi,
    ),
    spacing: values(
      /\b((?:margin|padding|gap)(?:-\w+)?\s*:\s*[\w .,%()-]{1,80}|(?:p[xytrbl]?|m[xytrbl]?|gap)-[\d.]+)/gi,
    ),
    radii: values(
      /\b(border-radius\s*:\s*[\w .,%()-]{1,60}|rounded(?:-[\w-]+)?)/gi,
    ),
    shadows: values(
      /\b(box-shadow\s*:\s*[#\w .,%()-]{1,96}|shadow(?:-[\w-]+)?)/gi,
    ),
    motion: values(
      /\b((?:transition|animation)\s*:\s*[\w .,%()-]{1,80}|(?:ease|duration|animate)-[\w-]+)/gi,
    ),
    icons: values(/(?:<|\b)([A-Z][\w.]*Icon)\b/g),
    states: values(
      /\b((?:is|has)?(?:loading|pending|empty|error|success|disabled|submitting|offline))\b/gi,
    ),
  };
}

export async function inspectSource(cwd: string, name: string) {
  const files = (await loadProjectFiles(cwd)).filter(
    (f) =>
      !f.isDir &&
      /\.(tsx?|jsx?|vue|svelte|html?|astro|swift|dart|kt|css|scss)$/i.test(
        f.name,
      ),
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
        /^(?:_?layout|app|router|routes|theme|tokens|globals|variables|navigation)\./i.test(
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
        styles:
          signals && /^(theme|tokens|globals|variables)\./i.test(f.name)
            ? [
                ...signals.colors,
                ...signals.typography,
                ...signals.spacing,
                ...signals.radii,
                ...signals.shadows,
                ...signals.motion,
              ].slice(0, 20)
            : undefined,
      };
    }),
  );
  return { file: file.relative, ...src, routeFiles };
}
