import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { basename } from "../../../platform/tauri/fs";
import { projectKey } from "../../../shared/lib/paths";
import {
  looksLikeProject,
  type RecentProject,
} from "../../projects/model/recents";
import {
  pickerProjects,
  ProjectPickerPopover,
} from "../../projects/ui/SearchableProjectPicker";
import {
  loadTabGroupLabels,
  resolveTabGroupLabel,
  subscribeTabGroupLabels,
} from "../../workspace/model/tabGroups";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";

type Props = {
  cwd: string;
  composer?: ReactNode;
  recents?: RecentProject[];
  /** Lets the heading's project name open the picker; omitted when hidden. */
  onSelectProject?: (path: string) => void;
};

export function EmptySession({
  cwd,
  composer,
  recents,
  onSelectProject,
}: Props) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const projectButtonRef = useRef<HTMLButtonElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const getProjectLabel = () =>
    looksLikeProject(cwd)
      ? resolveTabGroupLabel(
          projectKey(cwd),
          loadTabGroupLabels(),
          basename(cwd),
        )
      : null;
  const project = useSyncExternalStore(
    subscribeTabGroupLabels,
    getProjectLabel,
    getProjectLabel,
  );
  const projects = pickerProjects(recents ?? [], cwd);

  return (
    <div
      ref={lockOverscroll}
      className="@container relative flex h-full min-h-0 overflow-y-auto overscroll-none"
    >
      {/* The composer is anchored to the bottom of the pane, where it lives
          once the first message docks it, so starting a chat never moves the
          input. The heading floats centered in the space above it,
          matching the reference app's landing. `overflow-clip` keeps the
          composer's blur and shadow from counting as scrollable overflow. */}
      {composer ? (
        <div
          data-chat-column
          className="empty-session-enter pointer-events-none relative z-10 mx-auto flex w-full max-w-[min(56rem,var(--chat-column-max-width))] flex-1 flex-col overflow-clip pb-3 sm:pb-4"
        >
          <div className="pointer-events-auto flex min-h-0 flex-1 items-end justify-center pb-[clamp(3rem,12vh,9rem)]">
            <div className="flex w-full min-w-0 max-w-xl flex-col items-center gap-5 px-6 text-center select-none">
              <h1
                data-testid="empty-landing-heading"
                className="max-w-full break-words text-balance text-center font-medium text-[26px] leading-[1.2] tracking-[-0.025em] text-content/95 select-none sm:text-[30px]"
                title={project ? cwd : undefined}
              >
                {project ? (
                  <>
                    What should we do in{" "}
                    {onSelectProject ? (
                      <button
                        ref={projectButtonRef}
                        type="button"
                        data-testid="empty-landing-heading-project-trigger"
                        aria-haspopup="dialog"
                        aria-expanded={pickerOpen}
                        onClick={() => setPickerOpen((open) => !open)}
                        className="cursor-pointer rounded-sm text-inherit underline decoration-dotted decoration-[1.5px] underline-offset-[6px] transition-opacity duration-150 ease-out hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 motion-reduce:transition-none"
                      >
                        {project}
                      </button>
                    ) : (
                      <span className="text-inherit">{project}</span>
                    )}
                    ?
                  </>
                ) : (
                  "What should we work on?"
                )}
              </h1>
              {!project && onSelectProject && projects.length > 0 ? (
                <button
                  ref={projectButtonRef}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={pickerOpen}
                  onClick={() => setPickerOpen((open) => !open)}
                  className="rounded-md border border-stroke px-3 py-1.5 text-[13px] font-medium text-content/75 hover:bg-content/5 hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  Choose a project (optional)
                </button>
              ) : null}
            </div>
          </div>

          {/* The docked composer keeps its own 6px frame, so the landing slot
              carries the same inset — the box must not resize on first send. */}
          <div className="pointer-events-auto w-full shrink-0 px-1.5">
            {composer}
          </div>
        </div>
      ) : null}
      {pickerOpen && onSelectProject && projects.length > 0 ? (
        <ProjectPickerPopover
          anchor={projectButtonRef}
          projects={projects}
          currentProject={project ? cwd : undefined}
          onDismiss={() => setPickerOpen(false)}
          onSelectProject={(path) => onSelectProject(path)}
        />
      ) : null}
    </div>
  );
}
