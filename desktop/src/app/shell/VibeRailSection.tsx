import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ImagePlus, MoreHorizontal, Plus, Trash2 } from "../../shared/ui/icons";
import { Popover, type PopoverAnchor } from "../../shared/ui/Popover";
import { Shimmer } from "../../shared/ui/Shimmer";
import { useAnimatedReorder } from "../../shared/hooks/useAnimatedReorder";
import { VibeStatusDot } from "../../features/vibes/ui/VibeStatusDot";
import { VibeIntroCard } from "../../features/vibes/ui/VibeIntro";
import { RailAction } from "./RailAction";
import { RAIL_ACTION_CLASS, RAIL_ROW_CLASS } from "./RailRow";
import { saveMonosEnabled } from "../../features/settings/model/settings";
import { ProjectBackgroundDialog } from "../../features/projects/ui/ProjectBackgroundDialog";
import { vibeBackgroundKey } from "../../features/vibes/model/vibeBackground";
import {
  ColorPicker,
} from "../../features/vibes/ui/vibePanelParts";
import {
  defaultVibeName,
  findVibe,
  listVibes,
  VIBE_STATUS_LABEL,
  vibeLook,
  vibeProjectsPhrase,
  vibesSnapshot,
  vibeWorksOn,
  reorderVibes,
  saveVibeName,
  subscribeVibes,
  updateVibe,
  type VibeState,
} from "../../features/vibes/model/vibe";

import { useTeammatesState } from "../../features/teammates/model/teammatesStore";

export type MonoRailProps = {
  activeId?: string;
  states: ReadonlyMap<string, VibeState>;
  unseenCounts?: ReadonlyMap<string, number>;
  onOpen: (monoId: string) => void;
  onCreate: (projects?: readonly string[]) => void;
  onDelete: (monoId: string) => void;
};

const IDLE: VibeState = { status: "idle" };

export function unreadBadge(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export function unreadLabel(count: number): string {
  return count === 1 ? "1 new reply" : `${count} new replies`;
}

export function MonoRailSection({
  activeId,
  states,
  unseenCounts,
  onOpen,
  onCreate,
  onDelete,
  project,
}: MonoRailProps & {
  project?: string;
}) {
  const snapshot = useSyncExternalStore(subscribeVibes, vibesSnapshot);
  const teammateState = useTeammatesState();
  const teammateIds = useMemo(
    () => new Set(teammateState.profiles.map((p) => p.id)),
    [teammateState.profiles],
  );
  const monos = useMemo(
    () =>
      listVibes().filter(
        (mono) => !teammateIds.has(mono.id) && (!project || vibeWorksOn(mono, project)),
      ),
    [snapshot, project, teammateIds],
  );
  const ids = monos.map((mono) => mono.id);
  const sortable = useAnimatedReorder(ids, reorderVibes, "y");
  const [menu, setMenu] = useState<{ id: string; anchor: PopoverAnchor }>();
  const [background, setBackground] = useState<string>();
  const backgroundMono = background ? findVibe(background) : undefined;

  if (monos.length === 0 && !project)
    return (
      <div className="mb-2 shrink-0" data-mono-rail>
        <VibeIntroCard
          onCreate={() => onCreate()}
          onHide={() => saveMonosEnabled(false)}
        />
      </div>
    );

  return (
    <div
      className={`shrink-0 ${project ? "px-2 pb-3" : "mb-2"}`}
      data-mono-rail
      data-mono-project={project}
    >
      <div
        className={
          project
            ? "flex h-7 items-center gap-1 px-2"
            : "flex items-center gap-1 px-3 pb-1 pt-1"
        }
      >
        <span
          className={`rail-section-title min-w-0 flex-1 truncate leading-5${
            project ? "" : " px-1"
          }`}
        >
          Vibes
        </span>
        {monos.length ? (
          <button
            type="button"
            title="New Vibe"
            aria-label="New Vibe"
            onClick={() => onCreate(project ? [project] : undefined)}
            className={`${RAIL_ACTION_CLASS}${
              project ? " -mr-0.5" : ""
            }`}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
      </div>
      <div className={`flex flex-col gap-px${project ? "" : " px-2"}`}>
        {monos.length === 0 ? (
          <RailAction
            label="New Vibe"
            icon={Plus}
            onClick={() => onCreate(project ? [project] : undefined)}
          />
        ) : null}
        {monos.map((mono) => {
          const look = vibeLook(mono);
          const state = states.get(mono.id) ?? IDLE;
          const selected = mono.id === activeId;
          const unseen = selected ? 0 : (unseenCounts?.get(mono.id) ?? 0);
          const projects = look.projects.length
            ? vibeProjectsPhrase(look.projects)
            : "No projects yet";
          const status =
            state.status === "idle"
              ? undefined
              : (state.activity ?? VIBE_STATUS_LABEL[state.status]);
          return (
            <div
              key={mono.id}
              ref={(el) => sortable.setItemRef(mono.id, el)}
              data-selected={selected || undefined}
              data-mono-status={state.status}
              className={`${RAIL_ROW_CLASS} reorder-item project-reorder-item cursor-default touch-none px-2`}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                if (
                  (event.target as HTMLElement | null)?.closest(
                    "[data-no-drag]",
                  )
                )
                  return;
                sortable.onItemPointerDown(mono.id, event);
              }}
              onClick={(event) => {
                if (
                  (event.target as HTMLElement | null)?.closest(
                    "[data-no-drag]",
                  )
                )
                  return;
                if (sortable.consumeClick()) return;
                onOpen(mono.id);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({
                  id: mono.id,
                  anchor: { x: event.clientX, y: event.clientY },
                });
              }}
            >
              <button
                type="button"
                title={[look.name, projects, status].filter(Boolean).join("\n")}
                aria-label={[
                  look.name,
                  status ?? "idle",
                  unseen ? unreadLabel(unseen) : undefined,
                  projects,
                ]
                  .filter(Boolean)
                  .join(", ")}
                aria-current={selected ? "true" : undefined}
                className="flex min-w-0 flex-1 cursor-default items-center gap-2 text-left focus-visible:outline-none"
              >
                <VibeStatusDot
                  status={state.status}
                  color={look.color}
                />
                {state.status === "working" ? (
                  <Shimmer
                    as="span"
                    duration={1.4}
                    className="min-w-0 flex-1 truncate text-ui font-medium leading-tight"
                  >
                    {look.name}
                  </Shimmer>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-ui font-medium leading-tight">
                    {look.name}
                  </span>
                )}
                <span className="rail-row-trailing rail-row-swap">
                {unseen ? (
                  <span
                    aria-hidden
                    data-mono-unread={unseen}
                    className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-accent px-1 text-[10px] font-medium tabular-nums leading-none text-accent-foreground"
                  >
                    {unreadBadge(unseen)}
                  </span>
                ) : null}
                </span>
              </button>
              <span className="rail-row-actions">
              <button
                type="button"
                data-no-drag
                title="Vibe options"
                aria-label={`${look.name} options`}
                aria-haspopup="menu"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  setMenu({ id: mono.id, anchor: event.currentTarget });
                }}
                className={RAIL_ACTION_CLASS}
              >
                <MoreHorizontal className="size-4" strokeWidth={1.75} />
              </button>
              </span>
            </div>
          );
        })}
      </div>
      {menu ? (
        <MonoMenu
          key={menu.id}
          monoId={menu.id}
          anchor={menu.anchor}
          onBackground={() => {
            setMenu(undefined);
            setBackground(menu.id);
          }}
          onDelete={() => {
            setMenu(undefined);
            onDelete(menu.id);
          }}
          onClose={() => setMenu(undefined)}
        />
      ) : null}
      {backgroundMono ? (
        <ProjectBackgroundDialog
          project={vibeBackgroundKey(backgroundMono.id)}
          name={vibeLook(backgroundMono).name}
          locked
          onClose={() => setBackground(undefined)}
        />
      ) : null}
    </div>
  );
}

function MonoMenu({
  monoId,
  anchor,
  onBackground,
  onDelete,
  onClose,
}: {
  monoId: string;
  anchor: PopoverAnchor;
  onBackground: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  useSyncExternalStore(subscribeVibes, vibesSnapshot);
  const mono = findVibe(monoId);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(mono?.name ?? "");

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  if (!mono) return null;
  const look = vibeLook(mono);
  const commitName = () => {
    const next = name.trim().slice(0, 40);
    if (next !== (findVibe(monoId)?.name ?? "")) saveVibeName(monoId, next);
  };

  return (
    <Popover
      anchor={anchor}
      side="right"
      align="start"
      gap={0}
      width={280}
      constrainHeight={false}
      onDismiss={() => {
        commitName();
        onClose();
      }}
      role="menu"
      aria-label="Vibe options"
      onContextMenu={(event) => event.preventDefault()}
      className="p-2"
    >
      <input
        ref={input}
        value={name}
        placeholder={defaultVibeName(mono.color)}
        maxLength={40}
        aria-label="Vibe name"
        onChange={(event) => setName(event.target.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commitName();
          onClose();
        }}
        className="mb-2 w-full rounded-lg border border-content/10 bg-content/5 px-2.5 py-1.5 text-[13px] text-content outline-none ring-accent/40 placeholder:text-content-muted focus:ring-1"
      />
      <div className="mb-2 flex flex-col gap-2">
        <ColorPicker
          inline
          current={look.color}
          onPick={(color) => updateVibe(monoId, (mono) => ({ ...mono, color }))}
        />
      </div>
      <div role="separator" className="my-1 h-px bg-content/10" />
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          commitName();
          onBackground();
        }}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-content/85 hover:bg-content/8"
      >
        <ImagePlus className="size-3.5 shrink-0" strokeWidth={1.75} />
        Background image
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={onDelete}
        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-state-danger hover:bg-content/8"
      >
        <Trash2 className="size-3.5 shrink-0" strokeWidth={1.75} />
        Delete Vibe…
      </button>
    </Popover>
  );
}
