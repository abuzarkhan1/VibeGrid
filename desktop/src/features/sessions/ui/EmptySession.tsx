import { useSignatureDesign } from "../../themes/signature/effects";
import {
  FolderOpen,
  ChevronDown,
} from "../../../shared/ui/icons";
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
  visible?: boolean;
  onOpenProject?: () => void;
  onGeneralChat?: () => void;
  cwd: string;
  composer?: ReactNode;
  recents?: RecentProject[];
  onSelectProject?: (path: string) => void;
};

export function EmptySession({
  cwd,
  visible = true,
  onOpenProject,
  onGeneralChat,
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
  const signatureDesign = useSignatureDesign();
  const composerFrost = useSyncExternalStore(
    subscribeComposerFrost,
    loadComposerFrost,
    () => COMPOSER_FROST_DEFAULT,
  );

  return (
    <div
      ref={lockOverscroll}
      className="landing-pane @container relative flex h-full min-h-0 overflow-y-auto overscroll-none"
    >
      {visible && composerFrost && !signatureDesign ? <LandingWinterAtmosphere /> : null}
      {composer ? (
        <div
          data-chat-column
          className="pointer-events-none relative z-10 mx-auto flex w-full max-w-[min(56rem,var(--chat-column-max-width))] flex-1 flex-col overflow-clip pb-3 sm:pb-4"
        >
          <div className="landing-stage">
            <div className="empty-session-enter landing-welcome">
              <h1
                data-testid="empty-landing-heading"
                className="chat-landing-title"
              >
                {project ? (
                  <>What should we <em>work on?</em></>
                ) : (
                  <>What would you like to <em>build?</em></>
                )}
              </h1>
              {onSelectProject && (projects.length > 0 || onOpenProject) ? (
                <button
                  ref={projectButtonRef}
                  type="button"
                  data-testid="empty-landing-heading-project-trigger"
                  aria-haspopup="dialog"
                  aria-expanded={pickerOpen}
                  title={project ? cwd : undefined}
                  aria-label={project ?? "Choose a project"}
                  aria-description={project ? cwd : undefined}
                  onClick={() => setPickerOpen((open) => !open)}
                  className="chat-landing-project"
                >
                  <FolderOpen aria-hidden className="size-4 shrink-0" />
                  {project && project.length > 32 ? (
                    <span className="flex min-w-0">
                      <span className="truncate">{project.slice(0, -12)}</span>
                      <span className="shrink-0">{project.slice(-12)}</span>
                    </span>
                  ) : (
                    <span className="min-w-0 truncate">
                      {project ?? "Choose a project"}
                    </span>
                  )}
                  <ChevronDown aria-hidden className="size-3.5 shrink-0" />
                </button>
              ) : project ? (
                <span
                  className="max-w-full truncate text-ui-lg text-content-muted"
                  title={cwd}
                >
                  {project}
                </span>
              ) : null}
            </div>
          </div>
          <div className="pointer-events-auto w-full shrink-0 px-1.5">
            {composer}
          </div>
        </div>
      ) : null}
      {pickerOpen && onSelectProject ? (
        <ProjectPickerPopover
          anchor={projectButtonRef}
          projects={projects}
          onOpenProject={onOpenProject}
          onGeneralChat={project ? onGeneralChat : undefined}
          currentProject={project ? cwd : undefined}
          onDismiss={(reason) => {
            setPickerOpen(false);
            if (reason === "escape")
              projectButtonRef.current?.focus({ preventScroll: true });
          }}
          onSelectProject={(path) => onSelectProject(path)}
        />
      ) : null}
    </div>
  );
}
