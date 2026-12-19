import { IS_WIN } from "../../platform/tauri/platform";

function windowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\") || path.startsWith("//");
}

export function slash(path: string): string {
  return windowsPath(path) || (IS_WIN && !path.startsWith("/"))
    ? path.replace(/\\/g, "/") : path;
}

function trimSlash(path: string): string {
  return slash(path).replace(/\/+$/, "") || "/";
}

export function pathKey(path: string): string {
  const normalized = trimSlash(path);
  return /^[A-Za-z]:(?:\/|$)/.test(normalized) || normalized.startsWith("//")
    ? normalized.toLowerCase()
    : normalized;
}

export function prettyCwd(cwd: string): string {
  const trimmed = trimSlash(cwd);
  if (trimmed === "~") return "~";

  const parts = trimmed.split("/").filter(Boolean);
  if (parts.length >= 2 && (parts[0] === "Users" || parts[0] === "home")) {
    const rest = parts.slice(2).join("/");
    return rest ? `~/${rest}` : "~";
  }
  if (
    parts.length >= 3 &&
    /^[A-Za-z]:$/.test(parts[0]) &&
    parts[1] === "Users"
  ) {
    const rest = parts.slice(3).join("/");
    return rest ? `~/${rest}` : "~";
  }
  return trimmed;
}

export function parentPath(path: string): string {
  const trimmed = trimSlash(path);
  if (/^\/\/[^/]+\/[^/]+$/.test(trimmed)) return trimmed;
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}/`;
  const i = trimmed.lastIndexOf("/");
  if (i <= 0) return "/";
  const parent = trimmed.slice(0, i);
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}/`;
  return parent;
}

export function rebasePath(path: string, from: string, to: string): string {
  const normalized = trimSlash(path);
  const source = trimSlash(from);
  const dest = trimSlash(to);
  const key = pathKey(normalized);
  const sourceKey = pathKey(source);
  if (key === sourceKey) return /^[A-Za-z]:$/.test(dest) ? `${dest}/` : dest;
  if (key.startsWith(`${sourceKey}/`)) {
    return `${dest}${normalized.slice(source.length)}`;
  }
  return slash(path);
}

export function isEqualOrInside(path: string, root: string): boolean {
  const normalized = trimSlash(path);
  const base = trimSlash(root);
  const key = pathKey(normalized);
  const baseKey = pathKey(base);
  return key === baseKey || key.startsWith(`${baseKey}/`);
}

export function joinPath(parent: string, relative: string): string {
  const base = trimSlash(parent);
  const parts = relative
    .split(windowsPath(parent) ? /[/\\]/ : /\//)
    .filter((part) => part && part !== ".");
  let out = base;
  for (const part of parts) {
    if (part === "..") {
      out = parentPath(out);
      continue;
    }
    out = out === "/" ? `/${part}` : `${out}/${part}`;
  }
  return out;
}

const DOCUMENT_IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i;

function isForeignImageReference(value: string): boolean {
  return (
    /^[a-z][a-z0-9+.-]*:/i.test(value) ||
    value.startsWith("//") ||
    value.startsWith("~") ||
    value.includes("\\") ||
    value.includes("\0")
  );
}

export function resolveDocumentImage(
  src: string,
  documentPath: string,
  root: string,
): { path: string; relative: string } | undefined {
  let value = src.trim();
  if (!value || !documentPath || !root || root.trim() === "~") return undefined;
  if (isForeignImageReference(value)) return undefined;
  value = value.replace(/[?#][\s\S]*$/, "");
  try {
    value = decodeURIComponent(value);
  } catch {
    return undefined;
  }
  if (!value || isForeignImageReference(value)) return undefined;

  const base = trimSlash(root);
  const path = value.startsWith("/")
    ? joinPath(base, value)
    : joinPath(parentPath(documentPath), value);
  if (!isEqualOrInside(path, base) || pathKey(path) === pathKey(base))
    return undefined;
  if (!DOCUMENT_IMAGE_EXTENSION.test(path)) return undefined;
  const relative = path.slice(base.length).replace(/^\/+/, "");
  return relative ? { path, relative } : undefined;
}

let cachedHomeDir: string | undefined;

export function setHomeDir(path: string | undefined): void {
  cachedHomeDir = path ? trimSlash(slash(path)) : undefined;
}

function homeDirFromCwd(cwd: string): string | undefined {
  const remoteRoot = /^remote:\/\/[^/]+\//.exec(cwd)?.[0];
  const trimmed = trimSlash(remoteRoot ? `/${cwd.slice(remoteRoot.length)}` : cwd);
  if (trimmed === "~") return undefined;
  const parts = trimmed.split("/").filter(Boolean);
  if (parts.length >= 2 && (parts[0] === "Users" || parts[0] === "home")) {
    const home = `/${parts[0]}/${parts[1]}`;
    return remoteRoot ? `${remoteRoot}${home.slice(1)}` : home;
  }
  if (
    parts.length >= 3 &&
    /^[A-Za-z]:$/.test(parts[0]) &&
    parts[1].toLowerCase() === "users"
  ) {
    const home = `${parts[0]}/${parts[1]}/${parts[2]}`;
    return remoteRoot ? `${remoteRoot}${home}` : home;
  }
  return undefined;
}

export function resolveWorkspacePath(
  href: string,
  cwd?: string,
): string | undefined {
  return parseWorkspaceFileReference(href, cwd, false)?.path;
}

export function resolveWorkspaceFileReference(
  href: string,
  cwd?: string,
): { path: string; navigation?: { line: number; column?: number } } | undefined {
  return parseWorkspaceFileReference(href, cwd, true);
}

function parseWorkspaceFileReference(
  href: string,
  cwd: string | undefined,
  decodeUrl: boolean,
) {
  let value = href.trim();
  if (!value) return undefined;

  if (decodeUrl) {
    const hash = value.indexOf("#");
    if (hash > 0 && !/^L\d+(?:-L\d+)?$/.test(value.slice(hash + 1)))
      value = value.slice(0, hash);
  }
  const location = value.match(/(?::(\d+)(?::(\d+))?|#L(\d+)(?:-L\d+)?)$/);
  const line = Number(location?.[1] ?? location?.[3]);
  const column = location?.[2] ? Number(location[2]) : undefined;
  const navigation =
    Number.isSafeInteger(line) && line > 0
      ? { line, ...(column && Number.isSafeInteger(column) ? { column } : {}) }
      : undefined;
  if (location) value = value.slice(0, location.index);

  const fileUrl = value.startsWith("file://");
  if (fileUrl) {
    value = value.slice("file://".length);
    if (value.startsWith("localhost/")) value = value.slice("localhost".length);
  }
  if (decodeUrl || fileUrl) {
    try {
      value = decodeURIComponent(value);
    } catch {
    }
  }

  value = slash(value);
  const remoteRoot = cwd ? /^remote:\/\/[^/]+\//.exec(cwd)?.[0] : undefined;
  if (remoteRoot && value.startsWith(remoteRoot))
    return { path: value, navigation };
  if ((decodeUrl || fileUrl) && /^[\\/]{2}/.test(value)) return undefined;
  if (value === "~" || value.startsWith("~/")) {
    const home = remoteRoot
      ? homeDirFromCwd(cwd!)
      : cachedHomeDir ?? (cwd ? homeDirFromCwd(cwd) : undefined);
    if (!home) return undefined;
    value = value === "~" ? home : joinPath(home, value.slice(2));
  }
  if (remoteRoot && value.startsWith(remoteRoot))
    return { path: value, navigation };
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[A-Za-z]:\//.test(value))
    return undefined;
  if (!value || value === "." || value.startsWith("#") || value.startsWith("?") || value.includes("://")) {
    return undefined;
  }
  if (!looksLikeFilePath(value)) return undefined;

  if (/^[A-Za-z]:\//.test(value))
    return { path: remoteRoot ? `${remoteRoot}${value}` : value, navigation };
  if (remoteRoot && value.startsWith("//"))
    return { path: `${remoteRoot}${value.slice(1)}`, navigation };
  if (value.startsWith("/")) {
    return {
      path: remoteRoot
        ? `${remoteRoot}${value.replace(/^\/+/, "")}`
        : /^\/[A-Za-z]:\//.test(value) ? value.slice(1) : value,
      navigation,
    };
  }
  if (!cwd || cwd === "~") return undefined;
  return { path: joinPath(cwd, value), navigation };
}

export function isExtensionlessFileName(value: string): boolean {
  return /^(dockerfile|makefile|gemfile|license)$/i.test(value);
}

export function looksLikeFilePath(value: string): boolean {
  if (value.startsWith("/") || /^[A-Za-z]:\//.test(value)) return true;
  if (value.includes("/")) return true;
  return isExtensionlessFileName(value) ||
    /\.[A-Za-z][A-Za-z0-9+]{0,11}$/.test(value);
}

export function prettyParent(path: string): string {
  return prettyCwd(parentPath(path));
}

export function displayPath(path: string, cwd?: string): string {
  const normalized = trimSlash(path);
  const base = cwd ? trimSlash(cwd) : undefined;
  if (base && base !== "~") {
    const key = pathKey(normalized);
    const baseKey = pathKey(base);
    if (key === baseKey) {
      return normalized.split("/").filter(Boolean).pop() || normalized;
    }
    const prefix = `${base}/`;
    if (key.startsWith(`${baseKey}/`)) {
      return normalized.slice(prefix.length);
    }
  }
  return normalized;
}

export function projectName(cwd: string): string {
  if (!cwd || prettyCwd(cwd) === "~") return "~";
  const trimmed = trimSlash(cwd);
  if (/^[A-Za-z]:$/.test(trimmed)) return trimmed;
  const parts = trimmed.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}

export function projectKey(cwd: string): string {
  return pathKey(cwd);
}
