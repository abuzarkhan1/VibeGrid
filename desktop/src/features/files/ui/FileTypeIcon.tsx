import { memo, useMemo, useSyncExternalStore } from "react";

type Props = {
  name: string;
  isDir: boolean;
  isOpen?: boolean;
  isRoot?: boolean;
  size?: number;
};

type IconPack = typeof import("react-material-icon-theme");

let pack: IconPack | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function loadPack() {
  if (pack || loading) return;
  loading = import("react-material-icon-theme").then((mod) => {
    pack = mod;
    for (const listener of listeners) listener();
  });
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  loadPack();
  return () => {
    listeners.delete(onStoreChange);
  };
}

function getSnapshot() {
  return pack;
}

export const FileTypeIcon = memo(function FileTypeIcon({
  name,
  isDir,
  isOpen = false,
  isRoot = false,
  size = 16,
}: Props) {
  const icons = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const iconName = icons
    ? isDir
      ? icons.getFolderIcon({ folderName: name, isOpen, isRoot })
      : resolveFileIcon(icons, name)
    : "";
  const svg = icons?.getIconSvg(iconName) ?? "";
  const markup = useMemo(() => ({ __html: svg }), [svg]);

  if (!icons) {
    return (
      <span
        aria-hidden
        className="inline-block shrink-0"
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <span
      aria-hidden
      className="material-icon inline-block shrink-0 align-middle"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={markup}
    />
  );
});

// EXTERNAL(material-icon-theme): The icon pack package only checks fileExtension when
// explicitly provided and does not strip extensions from fileName, requiring callers to try
// compound suffixes manually.
function resolveFileIcon(icons: IconPack, fileName: string): string {
  const key = fileName.toLowerCase();
  const fromName = icons.getFileIcon({
    fileName: key,
    fallback: "",
    iconPack: "",
  });
  if (fromName) return fromName;

  for (const ext of compoundExtensions(key)) {
    const fromExt = icons.getFileIcon({
      fileExtension: ext,
      fallback: "",
      iconPack: "",
    });
    if (fromExt) return fromExt;
  }

  return "file";
}

function compoundExtensions(fileName: string): string[] {
  const parts = fileName.split(".");
  const start = parts[0] === "" ? 1 : 0;
  const exts: string[] = [];
  for (let i = start + 1; i < parts.length; i++) {
    exts.push(parts.slice(i).join("."));
  }
  return exts;
}
