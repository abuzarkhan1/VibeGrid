import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { LibraryCommit, LibraryEntry, LibrarySearchResult, LibraryStatus } from "./library";

const ROOT_DIRECTORY = "";
let nextLibrarySearchId = 0;

type LibrarySearchState = {
  cwd: string;
  query: string;
  entries: readonly LibraryEntry[];
  truncated: boolean;
  busy: boolean;
};

const errorMessage = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : typeof cause === "string" ? cause : fallback;

// Project-scoped Library state over the `library_*` host commands. A cwd switch
// bumps a generation guard so a slow reply for the previous project can never
// surface in the new one; listing refreshes coalesce into a single follow-up.
export function useLibrary(cwd: string | null, enabled: boolean, query = "") {
  const [entriesByDir, setEntriesByDir] = useState<ReadonlyMap<string, readonly LibraryEntry[]>>(
    new Map(),
  );
  const [status, setStatus] = useState<LibraryStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [searchState, setSearchState] = useState<LibrarySearchState | null>(null);
  const [searchRevision, setSearchRevision] = useState(0);
  const cwdRef = useRef(cwd);
  const generation = useRef(0);
  const loadedDirs = useRef<ReadonlySet<string>>(new Set());
  const refreshInFlight = useRef<Promise<void> | null>(null);
  const refreshQueued = useRef(false);
  const activeSearchId = useRef<string | null>(null);

  const available = () => isTauri() && enabled && cwdRef.current !== null;

  const refreshStatus = async (project: string) => {
    const next = await invoke<LibraryStatus>("library_status", { cwd: project }).catch(() => null);
    if (next && cwdRef.current === project) setStatus(next);
    return next;
  };

  // Mutations push silently. A refused retry (backoff) and a failed push both
  // land in the status record, so the footer shows them without an error toast.
  const autoPush = (project: string) => {
    void (async () => {
      await invoke("library_push", { cwd: project }).catch(() => undefined);
      if (cwdRef.current === project) await refreshStatus(project);
    })();
  };

  const loadDirectory = async (relativePath: string | undefined): Promise<boolean> => {
    const project = cwdRef.current;
    if (!available() || project === null) return false;
    const dir = relativePath ?? ROOT_DIRECTORY;
    try {
      const listed = await invoke<LibraryEntry[]>("library_list", {
        cwd: project,
        relative: relativePath ?? null,
      });
      if (cwdRef.current !== project) return false;
      setEntriesByDir((current) => new Map(current).set(dir, listed));
      loadedDirs.current = new Set([...loadedDirs.current, dir]);
      return true;
    } catch (cause) {
      if (cwdRef.current === project) setError(errorMessage(cause, "Failed to list the library."));
      return false;
    }
  };

  // Refresh in place: keep each cached listing until its fresh one lands so
  // expanded subfolders never flash empty.
  const load = () => {
    const project = cwdRef.current;
    if (!available() || project === null) return;
    if (refreshInFlight.current !== null) {
      refreshQueued.current = true;
      return;
    }
    const gen = generation.current;
    const stillCurrent = () => cwdRef.current === project && generation.current === gen;
    const dirs = new Set(loadedDirs.current);
    dirs.add(ROOT_DIRECTORY);
    let failed = false;
    const run = (async () => {
      await Promise.all(
        Array.from(dirs, async (dir) => {
          try {
            const listed = await invoke<LibraryEntry[]>("library_list", {
              cwd: project,
              relative: dir === ROOT_DIRECTORY ? null : dir,
            });
            if (!stillCurrent()) return;
            setEntriesByDir((current) => new Map(current).set(dir, listed));
          } catch (cause) {
            if (!stillCurrent()) return;
            failed = true;
            setError(errorMessage(cause, "Failed to refresh the library."));
          }
        }),
      );
      await refreshStatus(project);
      if (stillCurrent() && !failed) setError(null);
    })();
    refreshInFlight.current = run;
    void run.finally(() => {
      refreshInFlight.current = null;
      if (!refreshQueued.current) return;
      refreshQueued.current = false;
      if (stillCurrent()) load();
    });
  };

  useEffect(() => {
    const project = cwd;
    cwdRef.current = project;
    generation.current += 1;
    setBusy(false);
    if (!isTauri() || !enabled || project === null) {
      setEntriesByDir(new Map());
      setStatus(null);
      loadedDirs.current = new Set();
      return;
    }
    const gen = generation.current;
    const stillCurrent = () => cwdRef.current === project && generation.current === gen;
    setEntriesByDir(new Map());
    loadedDirs.current = new Set();
    void (async () => {
      try {
        const [listed, nextStatus] = await Promise.all([
          invoke<LibraryEntry[]>("library_list", { cwd: project, relative: null }),
          invoke<LibraryStatus>("library_status", { cwd: project }),
        ]);
        // Eagerly list root directories so the seeded-expanded Artifacts folder
        // renders its contents on first open instead of an empty expander.
        const rootDirs = listed.filter((entry) => entry.kind === "directory");
        const childListings = await Promise.all(
          rootDirs.map((entry) =>
            invoke<LibraryEntry[]>("library_list", { cwd: project, relative: entry.relativePath }),
          ),
        );
        if (!stillCurrent()) return;
        const next = new Map<string, readonly LibraryEntry[]>([[ROOT_DIRECTORY, listed]]);
        const dirs = new Set([ROOT_DIRECTORY]);
        rootDirs.forEach((entry, index) => {
          const children = childListings[index];
          if (children) {
            next.set(entry.relativePath, children);
            dirs.add(entry.relativePath);
          }
        });
        loadedDirs.current = dirs;
        setEntriesByDir(next);
        setStatus(nextStatus);
        setError(null);
      } catch (cause) {
        if (stillCurrent()) setError(errorMessage(cause, "Failed to load the library."));
      }
    })();
  }, [enabled, cwd]);

  const searchQuery = query.trim();
  useEffect(() => {
    const project = cwd;
    if (!isTauri() || !enabled || project === null || searchQuery.length === 0) {
      activeSearchId.current = null;
      setSearchState(null);
      return;
    }

    const searchId = `library-search-${++nextLibrarySearchId}`;
    const gen = generation.current;
    activeSearchId.current = searchId;
    const stillCurrent = () =>
      cwdRef.current === project &&
      generation.current === gen &&
      activeSearchId.current === searchId;
    setSearchState({
      cwd: project,
      query: searchQuery,
      entries: [],
      truncated: false,
      busy: true,
    });
    void invoke<LibrarySearchResult>("library_search", {
      cwd: project,
      query: searchQuery,
      searchId,
    })
      .then((result) => {
        if (!stillCurrent()) return;
        setSearchState({
          cwd: project,
          query: searchQuery,
          entries: result.entries,
          truncated: result.truncated,
          busy: false,
        });
      })
      .catch((cause: unknown) => {
        if (!stillCurrent()) return;
        setSearchState({
          cwd: project,
          query: searchQuery,
          entries: [],
          truncated: false,
          busy: false,
        });
        setError(errorMessage(cause, "Failed to search the library."));
      });

    return () => {
      if (activeSearchId.current === searchId) activeSearchId.current = null;
      // Cancel even after completion: the host may still be finishing cleanup,
      // and the request id makes a repeated cancellation harmless.
      void invoke("library_cancel_search", { cwd: project, searchId }).catch(() => undefined);
    };
  }, [cwd, enabled, searchQuery, searchRevision]);

  const reloadLoaded = async (project: string): Promise<boolean> => {
    let refreshed = true;
    for (const dir of loadedDirs.current) {
      if (cwdRef.current !== project) return false;
      const ok = await loadDirectory(dir === ROOT_DIRECTORY ? undefined : dir);
      if (!ok) refreshed = false;
    }
    return refreshed;
  };

  const runMutation = async (work: (project: string) => Promise<void>): Promise<boolean> => {
    const project = cwdRef.current;
    if (!available() || project === null) return false;
    setBusy(true);
    let succeeded = false;
    try {
      await work(project);
      if (cwdRef.current === project) {
        const refreshed = await reloadLoaded(project);
        const next = await refreshStatus(project);
        if (cwdRef.current === project && refreshed) setError(null);
        if (next?.remoteConfigured) autoPush(project);
        if (cwdRef.current === project) setSearchRevision((revision) => revision + 1);
      }
      succeeded = true;
    } catch (cause) {
      if (cwdRef.current === project) setError(errorMessage(cause, "Library action failed."));
    } finally {
      if (cwdRef.current === project) setBusy(false);
    }
    return succeeded;
  };

  const forgetDirectory = (relativePath: string) => {
    const keep = (dir: string) => dir !== relativePath && !dir.startsWith(`${relativePath}/`);
    loadedDirs.current = new Set(Array.from(loadedDirs.current).filter(keep));
    setEntriesByDir((current) => new Map(Array.from(current).filter(([dir]) => keep(dir))));
  };

  const mkdir = (relativePath: string) =>
    runMutation((project) => invoke("library_mkdir", { cwd: project, relative: relativePath }));

  const rename = (from: string, to: string) =>
    runMutation(async (project) => {
      await invoke("library_rename", { cwd: project, from, to });
      if (cwdRef.current === project) forgetDirectory(from);
    });

  const deleteEntry = (relativePath: string) =>
    runMutation(async (project) => {
      await invoke("library_delete", { cwd: project, relative: relativePath });
      if (cwdRef.current === project) forgetDirectory(relativePath);
    });

  const writeFile = (relativePath: string, bytes: number[]) =>
    runMutation((project) =>
      invoke("library_write", { cwd: project, relative: relativePath, bytes }),
    );

  const readFile = async (relativePath: string): Promise<number[] | null> => {
    const project = cwdRef.current;
    if (!available() || project === null) return null;
    try {
      return await invoke<number[]>("library_read", { cwd: project, relative: relativePath });
    } catch (cause) {
      if (cwdRef.current === project) setError(errorMessage(cause, "Failed to read the file."));
      return null;
    }
  };

  const history = async (relativePath?: string): Promise<readonly LibraryCommit[]> => {
    const project = cwdRef.current;
    if (!available() || project === null) return [];
    try {
      return await invoke<LibraryCommit[]>("library_history", {
        cwd: project,
        relative: relativePath ?? null,
      });
    } catch (cause) {
      if (cwdRef.current === project) setError(errorMessage(cause, "Failed to load history."));
      return [];
    }
  };

  const restore = (relativePath: string, sha: string) =>
    runMutation((project) => invoke("library_restore", { cwd: project, relative: relativePath, sha }));

  const setRemote = async (url: string): Promise<boolean> => {
    const project = cwdRef.current;
    if (!available() || project === null) return false;
    setBusy(true);
    try {
      await invoke("library_set_remote", { cwd: project, url });
      await refreshStatus(project);
      if (cwdRef.current === project) setError(null);
      return true;
    } catch (cause) {
      if (cwdRef.current === project) setError(errorMessage(cause, "Failed to set the remote."));
      return false;
    } finally {
      if (cwdRef.current === project) setBusy(false);
    }
  };

  const push = async (): Promise<boolean> => {
    const project = cwdRef.current;
    if (!available() || project === null) return false;
    setBusy(true);
    try {
      await invoke("library_push", { cwd: project });
      await refreshStatus(project);
      if (cwdRef.current === project) setError(null);
      return true;
    } catch (cause) {
      if (cwdRef.current === project) setError(errorMessage(cause, "Push failed."));
      await refreshStatus(project);
      return false;
    } finally {
      if (cwdRef.current === project) setBusy(false);
    }
  };

  const currentSearch =
    searchState?.cwd === cwd && searchState.query === searchQuery ? searchState : null;
  return {
    entriesByDir,
    status,
    error,
    busy,
    searchEntries: currentSearch?.entries ?? [],
    searchTruncated: currentSearch?.truncated ?? false,
    searchBusy: currentSearch?.busy ?? false,
    load,
    loadDirectory,
    mkdir,
    rename,
    deleteEntry,
    writeFile,
    readFile,
    history,
    restore,
    setRemote,
    push,
    setError,
  };
}