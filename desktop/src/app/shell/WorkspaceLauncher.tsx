import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  loadProjectFiles,
  rankProjectFiles,
  recentOpenedFiles,
  rememberOpenedFile,
} from "../../features/files/model/fileIndex";
import type { OpenFileFn } from "../../features/search/model/search";
import {
  Search,
  MoreHorizontal,
  Globe,
  FileScript,
} from "../../shared/ui/icons";

function pageUrl(value: string) {
  if (!value || /\s/.test(value)) return null;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(
    value,
  );
  if (
    !local &&
    !/^https?:\/\//i.test(value) &&
    !/^[\w.-]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(value)
  )
    return null;
  try {
    const url = new URL(
      /^https?:\/\//i.test(value)
        ? value
        : (local ? "http://" : "https://") + value,
    );
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

type Props = {
  cwd?: string;
  onOpenFile: OpenFileFn;
  onPage: (url: string) => void;
  onMore: (anchor: HTMLElement) => void;
  onDismiss?: () => void;
  onOpenProject?: () => void;
  focus: boolean;
  children: ReactNode;
};

export function WorkspaceLauncher({
  cwd,
  onOpenFile,
  onPage,
  onMore,
  onDismiss,
  onOpenProject,
  focus,
  children,
}: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [index, setIndex] = useState(0);
  const [files, setFiles] =
    useState<Awaited<ReturnType<typeof loadProjectFiles>>>();
  const [failed, setFailed] = useState(false);
  const query = value.trim();
  const url = pageUrl(query);
  const explicitUrl =
    /^https?:\/\//i.test(query) ||
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(query);
  const search = Boolean(cwd && query && !/^https?:\/\//i.test(query));
  useEffect(() => {
    if (focus) input.current?.focus();
  }, [focus]);
  useEffect(() => {
    setFiles(undefined);
    setFailed(false);
  }, [cwd]);
  useEffect(() => {
    if (!cwd || !search) return;
    let live = true;
    setFailed(false);
    void loadProjectFiles(cwd)
      .then((result) => {
        if (live) setFiles(result.filter((file) => !file.isDir));
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [cwd, search]);

  const matches = useMemo(
    () =>
      search && files && cwd
        ? rankProjectFiles(files, query, recentOpenedFiles(cwd), 6)
        : [],
    [files, cwd, query, search],
  );
  const results = matches.map((file) => ({
    label: file.relative,
    icon: FileScript,
    open: () => {
      rememberOpenedFile(cwd!, file.path);
      onOpenFile(file.path, undefined, { exact: true });
      setValue("");
      onDismiss?.();
    },
  }));
  if (url && (explicitUrl || !search || files || failed)) {
    const page = {
      label: url,
      icon: Globe,
      open: () => {
        setValue("");
        onPage(url);
      },
    };
    if (!explicitUrl && matches.length > 0) results.push(page);
    else results.unshift(page);
  }
  const current = Math.min(index, results.length - 1);
  const expanded = Boolean(query) && results.length > 0;
  return (
    <div data-workspace-launcher className="min-h-0 flex-1 overflow-y-auto">
      <div className="dock-start">
        <div className="flex h-12 items-center gap-2.5 rounded-full bg-content/10 px-4 shadow-sm focus-within:ring-1 focus-within:ring-content/25">
          <Search aria-hidden className="size-4 shrink-0 text-content-muted" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-label="Search files or enter a URL"
            aria-expanded={expanded}
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={
              expanded && current >= 0 ? id + "-" + current : undefined
            }
            autoComplete="off"
            spellCheck={false}
            placeholder="Search files or enter a URL"
            value={value}
            className="min-w-0 flex-1 bg-transparent text-ui-lg text-content outline-none placeholder:text-content-muted"
            onChange={(event) => {
              setValue(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.stopPropagation();
                if (value) setValue("");
                else onDismiss?.();
              } else if (event.key === "Enter") {
                event.preventDefault();
                results[current]?.open();
              } else if (
                results.length &&
                (event.key === "ArrowDown" || event.key === "ArrowUp")
              ) {
                event.preventDefault();
                setIndex(
                  (current +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    results.length) %
                    results.length,
                );
              }
            }}
          />
        </div>
        <div
          id={id}
          role="listbox"
          aria-label="Files and pages"
          hidden={!expanded}
          className="flex flex-col gap-1.5"
        >
          {results.map(({ icon: Icon, label, open }, i) => (
            <button
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === current}
              id={id + "-" + i}
              key={label}
              className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-ui hover:bg-content/5 aria-selected:bg-content/10"
              onClick={open}
              title={label}
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
        {query && !results.length && (
          <div className="mt-3 text-center text-ui text-content-muted">
            <div role="status">
              {!cwd
                ? "No project folder"
                : failed
                  ? "Couldn’t load files"
                  : search && !files
                    ? "Searching…"
                    : "No matching files"}
            </div>
            {!cwd && onOpenProject ? (
              <button
                type="button"
                className="mt-1 underline"
                onClick={onOpenProject}
              >
                Choose a project
              </button>
            ) : null}
          </div>
        )}
        {!query && (
          <>
            <div className="mb-3 mt-8 flex items-center justify-between text-ui font-medium text-content-muted">
              Open
              <button
                type="button"
                aria-label="More workspace tools"
                aria-haspopup="menu"
                className="grid size-7 place-items-center rounded-lg hover:bg-content/10"
                onClick={(e) => onMore(e.currentTarget)}
              >
                <MoreHorizontal className="size-4" />
              </button>
            </div>
            <div className="dock-actions">{children}</div>
          </>
        )}
      </div>
    </div>
  );
}
