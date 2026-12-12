import { ChevronDown } from "../../../shared/ui/icons";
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
  COMPOSER_FROST_DEFAULT,
  loadComposerFrost,
  subscribeComposerFrost,
} from "../../settings/model/appearance";
import {
  loadTabGroupLabels,
  resolveTabGroupLabel,
  subscribeTabGroupLabels,
} from "../../workspace/model/tabGroups";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import { LandingWinterAtmosphere } from "./ComposerFrostEffect";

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
  const composerFrost = useSyncExternalStore(
    subscribeComposerFrost,
    loadComposerFrost,
    () => COMPOSER_FROST_DEFAULT,
  );

  return (
    <div
      ref={lockOverscroll}
      className="@container relative flex h-full min-h-0 overflow-y-auto overscroll-none"
    >
      {composerFrost ? <LandingWinterAtmosphere /> : null}
      {/* Both composer slots share an inset so the field stays put on send. */}
      {composer ? (
        <div
          data-chat-column
          className="pointer-events-none relative z-10 mx-auto flex w-full max-w-[min(56rem,var(--chat-column-max-width))] flex-1 flex-col overflow-clip pb-3 sm:pb-4"
        >
          <div className="pointer-events-auto flex min-h-0 flex-1 items-end pb-[clamp(2.75rem,11vh,7.25rem)]">
            <div className="flex w-full min-w-0 flex-col items-start gap-3 px-6">
              <h1
                data-testid="empty-landing-heading"
                className="chat-landing-title min-w-0 max-w-full"
              >
                {project && onSelectProject ? (
                  <button
                    ref={projectButtonRef}
                    type="button"
                    data-testid="empty-landing-heading-project-trigger"
                    aria-haspopup="dialog"
                    aria-expanded={pickerOpen}
                    onClick={() => setPickerOpen((open) => !open)}
                    className="chat-landing-project"
                  >
                    <span className="min-w-0 truncate">{project}</span>
                    <ChevronDown
                      aria-hidden="true"
                      className="size-4 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                  </button>
                ) : (
                  project ?? "New chat"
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
                  Choose a project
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
