import { useEffect, useMemo, useState } from "react";
import { File, Sparkles } from "../../../shared/ui/icons";
import { loadProjectFiles, peekProjectFiles, rankProjectFiles } from "../../files/model/fileIndex";
import type { ProjectFile } from "../../../platform/tauri/fs";
import type { HarnessId } from "../../sessions/model/session";
import { useComposerSkills } from "../../sessions/ui/useComposerSkills";
import { Mascot } from "../kit/Mascot";
import type { PinnedSkill, TeammateProfile } from "../model/types";
import {
  CREW_SLASH_COMMANDS,
  type ComposerTrigger,
  type CrewSlashCommand,
} from "../model/crewComposerTokens";

export type CrewAutocompleteItem =
  | {
      readonly key: string;
      readonly kind: "teammate";
      readonly profile: TeammateProfile;
      readonly insertText: string;
    }
  | {
      readonly key: string;
      readonly kind: "file";
      readonly file: ProjectFile;
      readonly insertText: string;
    }
  | {
      readonly key: string;
      readonly kind: "skill";
      readonly name: string;
      readonly description: string;
      readonly insertText: string;
    }
  | {
      readonly key: string;
      readonly kind: "command";
      readonly command: CrewSlashCommand;
      readonly insertText: string;
    };

export function useCrewAutocompleteItems(input: {
  readonly trigger: ComposerTrigger | null;
  readonly profiles: readonly TeammateProfile[];
  readonly pinnedSkills: readonly PinnedSkill[];
  readonly harness: HarnessId;
  readonly cwd: string;
  readonly sessionId: string;
}): readonly CrewAutocompleteItem[] {
  const [files, setFiles] = useState<ProjectFile[]>(() =>
    input.cwd ? (peekProjectFiles(input.cwd) ?? []) : [],
  );

  useEffect(() => {
    if (!input.cwd || input.trigger?.kind !== "@") return;
    const cached = peekProjectFiles(input.cwd);
    if (cached) {
      setFiles(cached);
      return;
    }
    let cancelled = false;
    void loadProjectFiles(input.cwd)
      .then((list) => {
        if (!cancelled) setFiles(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [input.cwd, input.trigger?.kind]);

  const skillCatalog = useComposerSkills({
    harness: input.harness,
    executionCwd: input.cwd,
    sessionId: input.sessionId,
    pickerOpen: input.trigger?.kind === "/",
  });

  return useMemo<readonly CrewAutocompleteItem[]>(() => {
    if (!input.trigger) return [];
    const needle = input.trigger.query.trim().toLowerCase();

    if (input.trigger.kind === "@") {
      const mates: CrewAutocompleteItem[] = input.profiles
        .filter(
          (p) =>
            !needle ||
            p.name.toLowerCase().includes(needle) ||
            p.role.toLowerCase().includes(needle),
        )
        .slice(0, 6)
        .map((profile) => ({
          key: `mate:${profile.id}`,
          kind: "teammate",
          profile,
          insertText: `@${profile.name} `,
        }));

      const ranked =
        files.length > 0
          ? rankProjectFiles(files, needle, []).slice(0, 6)
          : [];
      const fileItems: CrewAutocompleteItem[] = ranked.map((file) => ({
        key: `file:${file.path}`,
        kind: "file",
        file,
        insertText: `@${file.relative} `,
      }));

      return [...mates, ...fileItems];
    }

    const commands: CrewAutocompleteItem[] = CREW_SLASH_COMMANDS.filter(
      (cmd) =>
        !needle ||
        cmd.command.slice(1).includes(needle) ||
        cmd.label.toLowerCase().includes(needle),
    ).map((command) => ({
      key: `cmd:${command.id}`,
      kind: "command",
      command,
      insertText: command.template ?? `${command.command} `,
    }));

    const seenSkills = new Set<string>();
    const skills: CrewAutocompleteItem[] = [];
    for (const pinned of input.pinnedSkills) {
      const slug = pinned.name.toLowerCase();
      if (needle && !slug.includes(needle)) continue;
      seenSkills.add(slug);
      skills.push({
        key: `pinned-skill:${pinned.path}`,
        kind: "skill",
        name: pinned.name,
        description: "Pinned teammate skill",
        insertText: `/${pinned.name} `,
      });
    }
    for (const skill of skillCatalog.skills) {
      const slug = skill.name.toLowerCase();
      if (seenSkills.has(slug)) continue;
      if (needle && !slug.includes(needle) && !(skill.description ?? "").toLowerCase().includes(needle)) {
        continue;
      }
      seenSkills.add(slug);
      skills.push({
        key: `skill:${skill.name}`,
        kind: "skill",
        name: skill.name,
        description: skill.description || "Project skill",
        insertText: `/${skill.name} `,
      });
      if (skills.length >= 8) break;
    }

    return [...commands, ...skills];
  }, [input.trigger, input.profiles, input.pinnedSkills, files, skillCatalog.skills]);
}

export function CrewComposerOverlay({
  items,
  activeIndex,
  onHover,
  onPick,
}: {
  readonly items: readonly CrewAutocompleteItem[];
  readonly activeIndex: number;
  readonly onHover: (index: number) => void;
  readonly onPick: (item: CrewAutocompleteItem) => void;
}) {
  if (items.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label="Crew autocomplete suggestions"
      className="tm absolute inset-x-0 bottom-full z-30 mb-1.5 max-h-64 overflow-y-auto rounded-2xl border border-[var(--tm-border)] bg-[var(--tm-popover-bg)] p-1.5 shadow-[var(--shadow-float)] backdrop-blur-xl"
    >
      {items.map((item, index) => {
        const selected = index === activeIndex;
        return (
          <button
            key={item.key}
            type="button"
            role="option"
            aria-selected={selected}
            onMouseEnter={() => onHover(index)}
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(item);
            }}
            className={`tm-menu__item ${selected ? "bg-content/10 text-content" : ""}`}
          >
            {item.kind === "teammate" ? (
              <>
                <Mascot
                  shape={item.profile.mascot.shape}
                  color={item.profile.mascot.color}
                  size={20}
                  still
                  main={item.profile.kind === "main"}
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  @{item.profile.name}
                </span>
                <span className="max-w-44 truncate text-[11px] text-content-muted">
                  {item.profile.role}
                </span>
              </>
            ) : item.kind === "file" ? (
              <>
                <File className="size-3.5 shrink-0 text-content-muted" />
                <span className="min-w-0 flex-1 truncate">{item.file.name}</span>
                <span className="max-w-52 truncate text-[11px] text-content-muted">
                  {item.file.relative}
                </span>
              </>
            ) : item.kind === "command" ? (
              <>
                <Sparkles className="size-3.5 shrink-0 text-[var(--tm-accent-text)]" />
                <span className="font-mono text-[12px] font-medium">
                  {item.command.command}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-content-muted">
                  {item.command.description}
                </span>
              </>
            ) : (
              <>
                <Sparkles className="size-3.5 shrink-0 text-content-muted" />
                <span className="font-mono text-[12px] font-medium">/{item.name}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-content-muted">
                  {item.description}
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
