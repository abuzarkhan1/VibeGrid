import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ProjectSearch } from "../../src/features/projects/ui/ProjectSearch";
import type {
  ProjectSearchOptions,
  ProjectSearchResult,
} from "../../src/features/search/model/search";
import "../../src/styles/index.css";

// Exercises the real sidebar project search against an injected search
// fixture so output modes, paging, and open-file routing stay isolated from
// the native backend.
const CWD = "/fixture/modes";
const calls: ProjectSearchOptions[] = [];
const opened: Array<{
  path: string;
  navigation?: unknown;
  options?: unknown;
}> = [];
const state = { closed: 0 };

function fixture(options: ProjectSearchOptions): Promise<ProjectSearchResult> {
  calls.push(options);
  const mode = options.mode ?? "content";
  const offset = options.offset ?? 0;
  const base: ProjectSearchResult = {
    matches: [],
    files: [],
    counts: [],
    total: 0,
    fileCount: 0,
    hasMore: false,
    nextOffset: null,
    truncated: false,
  };
  if (options.query === "limited") {
    return Promise.resolve({
      ...base,
      matches: [
        {
          path: `${CWD}/src/a.ts`,
          relative: "src/a.ts",
          line: 1,
          column: 1,
          preview: "limited needle one",
        },
        {
          path: `${CWD}/src/a.ts`,
          relative: "src/a.ts",
          line: 3,
          column: 1,
          preview: "limited needle two",
        },
      ],
      total: 2,
      fileCount: 1,
      truncated: true,
    });
  }
  if (mode === "files_with_matches") {
    return Promise.resolve({
      ...base,
      files: [
        { path: `${CWD}/src/a.ts`, relative: "src/a.ts" },
        { path: `${CWD}/src/b.ts`, relative: "src/b.ts" },
      ],
      total: 2,
      fileCount: 2,
    });
  }
  if (mode === "count") {
    return Promise.resolve({
      ...base,
      counts: [
        { path: `${CWD}/src/a.ts`, relative: "src/a.ts", count: 4 },
        { path: `${CWD}/src/b.ts`, relative: "src/b.ts", count: 2 },
      ],
      total: 6,
      fileCount: 2,
    });
  }
  if (offset >= 2) {
    return Promise.resolve({
      ...base,
      matches: [
        {
          path: `${CWD}/src/b.ts`,
          relative: "src/b.ts",
          line: 1,
          column: 1,
          preview: "needle in b",
        },
      ],
      total: 3,
      fileCount: 2,
    });
  }
  return Promise.resolve({
    ...base,
    matches: [
      {
        path: `${CWD}/src/a.ts`,
        relative: "src/a.ts",
        line: 1,
        column: 1,
        preview: "needle one",
      },
      {
        path: `${CWD}/src/a.ts`,
        relative: "src/a.ts",
        line: 2,
        column: 1,
        preview: "needle two",
      },
    ],
    total: 3,
    fileCount: 2,
    hasMore: true,
    nextOffset: 2,
    truncated: true,
  });
}

const invoke = async (command: string) => {
  if (command === "cancel_project_search") return;
  if (command === "plugin:event|unlisten") return;
  if (command.startsWith("plugin:event|")) return 0;
  return undefined;
};

Object.assign(window, {
  searchModesCalls: calls,
  searchModesOpened: opened,
  searchModesState: state,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke,
  },
});

window.addEventListener("error", (event) => {
  const log = document.createElement("pre");
  log.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:#222;color:#fff;padding:16px;overflow:auto";
  log.textContent = event.error?.stack ?? event.message;
  document.body.append(log);
});

function Harness() {
  const [closed, setClosed] = useState(false);
  if (closed) return <p>Search closed</p>;
  return (
    <div className="h-[520px]">
      <ProjectSearch
        cwd={CWD}
        search={fixture}
        onOpenFile={(path, navigation, options) => {
          opened.push({ path, navigation, options });
        }}
        onClose={() => {
          state.closed += 1;
          setClosed(true);
        }}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
