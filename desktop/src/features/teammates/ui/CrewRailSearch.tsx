import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Modal } from "../../../shared/ui/Modal";
import { Search } from "../../../shared/ui/icons";
import type { CrewChannelRecord } from "../model/crewChannels";
import { BUILTIN_PLAYBOOKS, loadCustomPlaybooks } from "../model/playbooks";
import { openTeammateUi } from "../model/teammateUiBus";
import type { TeammateTask } from "../model/types";
import type { TeammateListEntry } from "../model/unread.logic";
import { CREW_HQ_ID, CREW_WARROOM_ID } from "../model/crewIds";

type Result = {
  title: string;
  type: string;
  details?: string;
  open: () => void;
};

export function CrewRailSearch({
  entries,
  channels,
  tasks,
  onClose,
  onProfile,
  workspaceSearch,
}: {
  entries: readonly TeammateListEntry[];
  channels: readonly CrewChannelRecord[];
  tasks: readonly TeammateTask[];
  onClose: () => void;
  onProfile: (id: string) => void;
  workspaceSearch: (() => void) | undefined;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [playbooks] = useState(() => [
    ...BUILTIN_PLAYBOOKS,
    ...loadCustomPlaybooks(),
  ]);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo(() => {
    const available = new Set(entries.map((e) => e.profile.id));
    const options: Result[] = [
      ...entries.map(({ profile, preview }) => ({
        title: profile.name,
        type: "Teammate",
        details: `${profile.role} ${preview}`,
        open: () => onProfile(profile.id),
      })),
      {
        title: "Mission Control",
        type: "View",
        open: () => openTeammateUi(CREW_HQ_ID),
      },
      {
        title: "Tasks",
        type: "View",
        open: () => openTeammateUi("crew:tasks"),
      },
      {
        title: "#crew War Room",
        type: "Channel",
        open: () => openTeammateUi(CREW_WARROOM_ID),
      },
      ...channels
        .filter((c) => c.channelId !== "crew" && !c.archivedAt)
        .map((c) => ({
          title: "#" + c.name,
          type: "Channel",
          open: () => openTeammateUi("channel:" + c.channelId),
        })),
      ...playbooks.map((p) => ({
        title: p.name,
        type: "Playbook",
        details: p.description,
        open: () => openTeammateUi("crew:playbooks", p.id),
      })),
      ...tasks
        .filter((task) => available.has(task.teammateId))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((task) => ({
          title: task.title,
          type: "Task",
          details: task.targetProjectCwd,
          open: () => openTeammateUi(task.teammateId, task.taskId),
        })),
    ];
    const term = query.toLowerCase().trim();
    const matches = options.filter((item) =>
      `${item.title} ${item.type} ${item.details ?? ""}`
        .toLowerCase()
        .includes(term),
    );
    return matches.sort(
      (a, b) =>
        Number(b.title.toLowerCase().startsWith(term)) -
        Number(a.title.toLowerCase().startsWith(term)),
    );
  }, [entries, channels, tasks, onProfile, playbooks, query]);
  const selected = Math.max(0, Math.min(index, results.length - 1));
  const choose = (result: Result) => {
    onClose();
    result.open();
  };
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    document
      .getElementById(`${listId}-${selected}`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [listId, selected, query]);

  return (
    <Modal title="Search Crew" onClose={onClose} minimalHeader fitViewport>
      <div className="tm crew-rail-search">
        <label className="flex items-center gap-3 py-4 pl-5 pr-14">
          <Search className="size-4 text-content-muted" />
          <input
            ref={input}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            autoFocus
            aria-label="Search Crew"
            placeholder="Find a teammate, task, channel or playbook"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={
              results.length ? `${listId}-${selected}` : undefined
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !results.length) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setIndex(
                  (selected +
                    (e.key === "ArrowDown" ? 1 : -1) +
                    results.length) %
                    results.length,
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(results[selected]!);
              }
            }}
          />
        </label>
        <div
          role="listbox"
          aria-label="Crew results"
          id={listId}
          className="max-h-[48vh] overflow-auto border-t border-border p-2"
        >
          {results.map((item, i) => (
            <div
              role="option"
              key={i}
              id={`${listId}-${i}`}
              aria-selected={selected === i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(item)}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-[13px] hover:bg-content/5 aria-selected:bg-content/10"
            >
              <span className="truncate">{item.title}</span>
              <span className="text-xs text-content-muted">{item.type}</span>
            </div>
          ))}
        </div>
        {!results.length && (
          <p role="status" className="px-5 pb-4 text-sm text-content-muted">
            No matches in Crew.
          </p>
        )}
        {workspaceSearch && (
          <button
            type="button"
            className="tm-menu__item"
            onClick={() => {
              onClose();
              workspaceSearch();
            }}
          >
            Search entire workspace…
          </button>
        )}
      </div>
    </Modal>
  );
}
