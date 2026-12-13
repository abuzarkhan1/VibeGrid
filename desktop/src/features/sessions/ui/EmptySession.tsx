import { Popover } from "../../../shared/ui/Popover";
import {
  FolderOpen,
  Sparkles,
  ChevronDown,
  Code,
  FileDiff,
  FolderTree,
  ListBullet,
  PenLine,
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

const projectActions = [
  {
    icon: FolderTree,
    label: "Explore codebase",
    prompt:
      "Map this project's structure and show me where to start reading the code.",
  },
  {
    icon: FileDiff,
    label: "Review changes",
    prompt:
      "Review my local changes for bugs and missing tests. Include file references.",
  },
  {
    icon: ListBullet,
    label: "Plan a feature",
    prompt:
      "Help me plan a feature for this project. Ask about the requirements before proposing changes.",
  },
];

const generalActions = [
  {
    icon: ListBullet,
    label: "Make a plan",
    prompt:
      "Help me turn my idea into a practical step-by-step plan. Ask me about the goal first.",
  },
  {
    icon: Code,
    label: "Explain code",
    prompt: "Explain the following code with a small example:",
  },
  {
    icon: PenLine,
    label: "Draft a spec",
    prompt:
      "Help me write a concise product spec. Start by asking what problem I want to solve.",
  },
];

type Props = {
  visible?: boolean;
  onOpenProject?: () => void;
  onGeneralChat?: () => void;
  onInsertPrompt?: (prompt: string) => void;
  cwd: string;
  composer?: ReactNode;
  recents?: RecentProject[];
  /** Lets the heading's project name open the picker; omitted when hidden. */
  onSelectProject?: (path: string) => void;
};

export function EmptySession({
  cwd,
  visible = true,
  onOpenProject,
  onGeneralChat,
  onInsertPrompt,
  composer,
  recents,
  onSelectProject,
}: Props) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const suggestionsRef = useRef<HTMLButtonElement>(null);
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
      className="landing-pane @container relative flex h-full min-h-0 overflow-y-auto overscroll-none"
    >
      {visible && composerFrost ? <LandingWinterAtmosphere /> : null}
      {/* Both composer slots share an inset so the field stays put on send. */}
      {composer ? (
        <div
          data-chat-column
          className="pointer-events-none relative z-10 mx-auto flex w-full max-w-[min(56rem,var(--chat-column-max-width))] flex-1 flex-col overflow-clip pb-3 sm:pb-4"
        >
          <div className="landing-stage">
            <div className="empty-session-enter landing-welcome">
              <img
                className="landing-mark"
                src="/splash.png"
                alt=""
                draggable={false}
              />
              <h1
                data-testid="empty-landing-heading"
                className="chat-landing-title"
              >
                {project
                  ? "What should we work on?"
                  : "What would you like to build?"}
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
          {onInsertPrompt ? (
            <div className="landing-suggestions pointer-events-auto">
              <button
                ref={suggestionsRef}
                className="chat-landing-project"
                type="button"
                aria-haspopup="menu"
                aria-expanded={suggestionsOpen}
                onClick={() => setSuggestionsOpen((open) => !open)}
              >
                <Sparkles aria-hidden className="size-3.5" />
                Suggestions
                <ChevronDown aria-hidden className="size-3" />
              </button>
              {suggestionsOpen ? (
                <Popover
                  anchor={suggestionsRef}
                  side="top"
                  align="start"
                  width={260}
                  autoFocus
                  role="menu"
                  aria-label="Suggested prompts"
                  className="p-1"
                  onDismiss={(reason) => {
                    setSuggestionsOpen(false);
                    if (reason === "escape") suggestionsRef.current?.focus();
                  }}
                >
                  {(project ? projectActions : generalActions).map(
                    ({ icon: Icon, label, prompt }) => (
                      <button
                        type="button"
                        key={label}
                        role="menuitem"
                        className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-3 text-ui text-content hover:bg-selection focus-visible:bg-selection"
                        title={prompt}
                        onClick={() => {
                          setSuggestionsOpen(false);
                          onInsertPrompt(prompt);
                        }}
                      >
                        <Icon
                          aria-hidden
                          className="size-4 shrink-0 text-content-muted"
                          strokeWidth={1.75}
                        />
                        {label}
                      </button>
                    ),
                  )}
                </Popover>
              ) : null}
            </div>
          ) : null}

          {/* The docked composer keeps its own 6px frame, so the landing slot
              carries the same inset — the box must not resize on first send. */}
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
