import {
  parseRemotePath,
  remotePath,
} from "../../connections/model/remoteProjects";
import { isPdfPath } from "./pdf";
import { isImagePath, isVideoPath } from "./filePreview";

export function richKind(path: string) {
  if (/\.html?$/i.test(path)) return "html";
  if (/\.(csv|tsv)$/i.test(path)) return "table";
  if (/\.(vl|vega|vega-lite)\.json$/i.test(path)) return "chart";
  if (/\.json$/i.test(path)) return "json";
  if (/\.ipynb$/i.test(path)) return "notebook";
}

export function previewKind(path: string) {
  if (/\.(mdx?|markdown)$/i.test(path)) return "markdown";
  if (/\.svg$/i.test(path)) return "svg";
  if (isImagePath(path) || isVideoPath(path) || isPdfPath(path)) return "media";
  return richKind(path);
}

export function previewTarget(cwd: string, input: string) {
  const kind = previewKind(input);
  if (!kind || !cwd || cwd === "~" || input.includes("\0")) return;
  const remote = parseRemotePath(cwd);
  const linked = parseRemotePath(input);
  if (linked && linked.environmentId !== remote?.environmentId) return;
  const base = (remote?.hostPath ?? cwd)
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  const name = (linked?.hostPath ?? input).replace(/\\/g, "/");
  if (!base || /^(?![a-z]:\/)[a-z][\w+.-]*:/i.test(name)) return;
  const absolute = /^(?:\/|[a-z]:\/)/i.test(name) ? name : base + "/" + name;
  if (!absolute.startsWith(base + "/")) return;
  const parts = absolute
    .slice(base.length + 1)
    .split("/")
    .filter((p) => p && p !== ".");
  if (!parts.length || parts.includes("..")) return;
  const relative = parts.join("/");
  const full = base + "/" + relative;
  return {
    kind,
    relative,
    path: remote ? remotePath(remote.environmentId, full) : full,
    cwd,
    remote: !!remote,
  };
}
export type PreviewTarget = NonNullable<ReturnType<typeof previewTarget>>;
