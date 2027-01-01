import { Plus } from "../../../shared/ui/icons";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { isLocalProject } from "../../projects/model/recents";
import {
  isValidSkillName,
  slugSkillName,
  type Skill,
} from "../model/skills";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";

type Props = {
  skills: Skill[];
  query: string;
  active: number;
  creating: boolean;
  cwd: string;
  compact?: boolean;
  showCreate?: boolean;
  error?: string | null;
  busy?: boolean;
  onActive: (index: number) => void;
  onPick: (skill: Skill) => void;
  onStartCreate: () => void;
  onCancelCreate: () => void;
  onCreate: (name: string, scope: "project" | "user") => void;
};

export function SkillPicker({
  skills,
  query,
  active,
  creating,
  cwd,
  compact = false,
  showCreate = true,
  error,
  busy,
  onActive,
  onPick,
  onStartCreate,
  onCancelCreate,
  onCreate,
}: Props) {
  return (
    <div
      data-skill-picker
      className={
        compact
          ? "overflow-hidden"
          : "overflow-hidden rounded-lg border border-content/10 bg-surface"
      }
    >
      {creating ? (
        <CreateSkillForm
          query={query}
          cwd={cwd}
          error={error}
          busy={busy}
          onCancel={onCancelCreate}
          onCreate={onCreate}
        />
      ) : (
        <>
          <SkillList
            skills={skills}
            query={query}
            active={active}
            compact={compact}
            onActive={onActive}
            onPick={onPick}
          />
          {showCreate ? (
            <div className="flex items-center gap-3 border-t border-stroke p-1 pr-3 text-[11px] text-content-muted">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onStartCreate}
                className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-[12px] text-content/70 transition-colors hover:bg-content/8 hover:text-content"
              >
                <Plus className="size-3.5 shrink-0" strokeWidth={1.75} />
                New skill
              </button>
              <span aria-hidden className="composer-menu-keys">
                <kbd>↑</kbd>
                <kbd>↓</kbd> Move
              </span>
              <span aria-hidden className="composer-menu-keys">
                <kbd>↵</kbd> Use
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function SkillList({
  skills,
  query,
  active,
  compact,
  onActive,
  onPick,
}: {
  skills: Skill[];
  query: string;
  active: number;
  compact?: boolean;
  onActive: (index: number) => void;
  onPick: (skill: Skill) => void;
}) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const activeRef = useRef<HTMLButtonElement>(null);
  const pointer = useRef({ x: Number.NaN, y: Number.NaN, allow: false });
  const fromPointer = useRef(false);

  useEffect(() => {
    pointer.current.allow = false;
  }, [skills]);

  useEffect(() => {
    if (fromPointer.current) {
      fromPointer.current = false;
      return;
    }
    pointer.current.allow = false;
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onListMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.clientX === pointer.current.x && e.clientY === pointer.current.y) {
      return;
    }
    pointer.current = { x: e.clientX, y: e.clientY, allow: true };
  };

  const onRowEnter = (index: number) => {
    if (!pointer.current.allow) return;
    fromPointer.current = true;
    onActive(index);
  };

  if (skills.length === 0) {
    return (
      <p className="px-3 py-2.5 text-[12px] text-content/50">
        {query.trim() ? "No matching commands or skills" : "No commands yet"}
      </p>
    );
  }

  return (
    <div
      ref={lockOverscroll}
      role="listbox"
      aria-label="Commands and skills"
      onMouseMove={onListMouseMove}
      className={`${compact ? "max-h-48" : "max-h-[min(240px,40vh)]"} overflow-y-auto overscroll-none px-1 py-1`}
    >
      {skills.map((skill, index) => {
        const highlighted = index === active;
        const hint =
          skill.kind === "native"
            ? skill.inputHint ||
              skill.subcommands?.map((sub) => sub.usage || sub.name).join(" · ")
            : undefined;
        return (
          <button
            key={`${skill.kind}:${skill.source}:${skill.invocation}`}
            ref={highlighted ? activeRef : undefined}
            type="button"
            role="option"
            aria-selected={highlighted}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onRowEnter(index)}
            onClick={() => onPick(skill)}
            title={compact ? undefined : skill.description || undefined}
            className={`flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-content ${
              highlighted ? "bg-content/10" : ""
            }`}
          >
            <span className="max-w-[60%] shrink-0 truncate text-[13px] font-medium">
              /{skill.invocation}
            </span>
            {compact ? null : (
              <span className="min-w-0 flex-1 truncate text-[12px] text-content-muted">
                {hint ? <span className="mr-2 text-content-muted">{hint}</span> : null}
                {skill.description}
              </span>
            )}
            <span className="ml-auto max-w-[30%] shrink-0 truncate text-[11px] text-content-muted">
              {scopeLabel(skill)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function CreateSkillForm({
  query,
  cwd,
  monospace = true,
  error,
  busy,
  onCancel,
  onCreate,
}: {
  query: string;
  cwd: string;
  monospace?: boolean;
  error?: string | null;
  busy?: boolean;
  onCancel: () => void;
  onCreate: (name: string, scope: "project" | "user") => void;
}): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  const project = isLocalProject(cwd);
  const [name, setName] = useState(() => slugSkillName(query));
  const [scope, setScope] = useState<"project" | "user">(
    project ? "project" : "user",
  );

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const slug = slugSkillName(name);
  const valid = isValidSkillName(slug);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    onCreate(slug, project ? scope : "user");
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onCancel();
      }}
      className="px-2.5 py-2"
    >
      <input
        ref={input}
        value={name}
        spellCheck={false}
        placeholder="skill-name"
        aria-label="Skill name"
        disabled={busy}
        onChange={(e) => setName(e.target.value)}
        className={`mb-2 w-full rounded-md bg-content/10 px-2 py-1.5 text-[13px] text-content outline-none placeholder:text-content-muted ${monospace ? "font-mono" : "font-sans"}`}
      />
      <div className="mb-2 flex gap-1">
        <ScopeButton
          label="Project"
          hint=".agents/skills"
          monospace={monospace}
          selected={scope === "project"}
          disabled={!project || busy}
          onClick={() => setScope("project")}
        />
        <ScopeButton
          label="Personal"
          hint="~/.agents/skills"
          monospace={monospace}
          selected={scope === "user"}
          disabled={busy}
          onClick={() => setScope("user")}
        />
      </div>
      {error ? (
        <p className="mb-2 text-[12px] text-content/70">{error}</p>
      ) : !name.trim() || valid ? null : (
        <p className="mb-2 text-[12px] text-content-muted">
          Use lowercase letters, numbers, and hyphens.
        </p>
      )}
      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-md px-2 py-1 text-[12px] text-content-muted hover:bg-content/10 hover:text-content"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!valid || busy}
          className="rounded-md bg-content/20 px-2 py-1 text-[12px] text-content disabled:opacity-40"
        >
          {busy ? "Creating…" : "Create"}
        </button>
      </div>
    </form>
  );
}

function ScopeButton({
  label,
  hint,
  monospace,
  selected,
  disabled,
  onClick,
}: {
  label: string;
  hint: string;
  monospace: boolean;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex min-w-0 flex-1 flex-col rounded-md px-2 py-1.5 text-left ${
        selected
          ? "bg-selection-emphasis text-content"
          : "bg-selection text-content/70"
      } disabled:opacity-40`}
    >
      <span className="text-[12px]">{label}</span>
      <span
        className={`truncate text-[10px] text-content-muted ${monospace ? "font-mono" : "font-sans"}`}
      >
        {hint}
      </span>
    </button>
  );
}

function scopeLabel(skill: Skill): string {
  if (skill.kind === "native") {
    return skill.origin ? `${skill.source} · ${skill.origin}` : skill.source;
  }
  if (skill.kind === "builtin") return "VibeGrid";
  if (skill.scope === "user") return "Personal";
  if (skill.source !== "agents" && skill.source !== "vibegrid") return skill.source;
  return "Project";
}
