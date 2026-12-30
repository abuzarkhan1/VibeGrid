import {CrewShortcutEditor} from "../../../teammates/ui/CrewShortcutEditor";
import { invoke } from "@tauri-apps/api/core";
import { ShortcutEditor } from "../ShortcutEditor";
import { withShortcutTransaction } from "../../model/shortcutTransaction";
import { saveKeybindingTransaction } from "../../model/saveKeybindingTransaction";
import { Search } from "../../../../shared/ui/icons";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { IS_MAC } from "../../../../platform/tauri/platform";
import {
  filterKeybindings,
  currentKeybindings,
  loadCanvasEnabled,
  loadNotesEnabled,
  loadKeybindingOverrides,
  loadQuickComposerEnabled,
  loadQuickComposerShortcut,
  loadScreenAskEnabled,
  loadScreenAskShortcut,
  normalizeScreenAskShortcut,
  validateKeybindingShortcut,
  saveQuickComposerEnabled,
  saveQuickComposerShortcut,
  saveScreenAskEnabled,
  saveScreenAskShortcut,
  SCREEN_ASK_COMMAND,
  SCREEN_ASK_DEFAULT_SHORTCUT,
  subscribeCanvasEnabled,
  subscribeNotesEnabled,
  subscribeKeybindings,
  type KeybindingOverride,
} from "../../model/settings";
import { setQuickComposerShortcut } from "../../../quick-composer/model/quickComposer";
import {
  isGlobalShortcut,
  QUICK_COMPOSER_DEFAULT_SHORTCUT,
  quickComposerShortcutLabel,
} from "../../../quick-composer/model/quickComposerShortcut";
import { CANVAS_INCLUDED } from "../../../canvas/model/canvasFeature";
import type { CanvasShortcutGroupView } from "../../../canvas/ui/CanvasShortcutSheet";
import { lazySurface } from "../../../../shared/ui/lazySurface";

const CanvasShortcutSheet = lazySurface<{
  groups: CanvasShortcutGroupView[];
}>(async () => {
  if (CANVAS_INCLUDED) {
    const module = await import("../../../canvas/ui/CanvasShortcutSheet");
    return { default: module.CanvasShortcutSheet };
  }
  return { default: () => null };
});

function QuickComposerShortcutEditor() {
  const [shortcut, setShortcut] = useState(loadQuickComposerShortcut);
  const [enabled, setEnabled] = useState(loadQuickComposerEnabled);
  const apply = (next: string) =>
    withShortcutTransaction(async () => {
      if (!isGlobalShortcut(next))
        throw new Error("Quick Composer needs ⌘ or Ctrl as a global hotkey");
      validateKeybindingShortcut("App: Quick Composer", next);
      if (loadQuickComposerEnabled())
        await setQuickComposerShortcut(true, next);
      saveQuickComposerShortcut(next);
      setShortcut(next);
    });
  const reset = () =>
    withShortcutTransaction(async () => {
      validateKeybindingShortcut(
        "App: Quick Composer",
        QUICK_COMPOSER_DEFAULT_SHORTCUT,
      );
      await setQuickComposerShortcut(true, QUICK_COMPOSER_DEFAULT_SHORTCUT);
      saveQuickComposerEnabled(true);
      saveQuickComposerShortcut(QUICK_COMPOSER_DEFAULT_SHORTCUT);
      setShortcut(QUICK_COMPOSER_DEFAULT_SHORTCUT);
      setEnabled(true);
    });
  return (
    <ShortcutEditor
      compact
      name="quick composer"
      display={enabled ? quickComposerShortcutLabel(shortcut) : null}
      resetVisible={
        enabled !== true || shortcut !== QUICK_COMPOSER_DEFAULT_SHORTCUT
      }
      onApply={apply}
      onDisable={() =>
        withShortcutTransaction(async () => {
          await setQuickComposerShortcut(false);
          saveQuickComposerEnabled(false);
          setEnabled(false);
        })
      }
      onReset={reset}
    />
  );
}

function ScreenAskShortcutEditor() {
  const [shortcut, setShortcut] = useState(loadScreenAskShortcut);
  const [enabled, setEnabled] = useState(loadScreenAskEnabled);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    let cancelled = false;
    void invoke<string | null>("screen_ask_get_shortcut")
      .then((raw) => {
        if (cancelled || raw === undefined) return;
        if (raw === null) {
          saveScreenAskEnabled(false);
          setEnabled(false);
          return;
        }
        const normalized = normalizeScreenAskShortcut(raw);
        if (normalized) {
          saveScreenAskEnabled(true);
          try {
            saveScreenAskShortcut(normalized);
          } catch {
          }
          setEnabled(true);
          setShortcut(normalized);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const apply = (next: string) =>
    withShortcutTransaction(async () => {
      const canonical = validateKeybindingShortcut(SCREEN_ASK_COMMAND, next);
      await invoke("screen_ask_set_shortcut", { shortcut: canonical });
      saveScreenAskEnabled(true);
      saveScreenAskShortcut(canonical);
      setEnabled(true);
      setShortcut(canonical);
    });

  const reset = () =>
    withShortcutTransaction(async () => {
      validateKeybindingShortcut(
        SCREEN_ASK_COMMAND,
        SCREEN_ASK_DEFAULT_SHORTCUT,
      );
      await invoke("screen_ask_set_shortcut", {
        shortcut: SCREEN_ASK_DEFAULT_SHORTCUT,
      });
      saveScreenAskEnabled(true);
      saveScreenAskShortcut(SCREEN_ASK_DEFAULT_SHORTCUT);
      setShortcut(SCREEN_ASK_DEFAULT_SHORTCUT);
      setEnabled(true);
    });

  return (
    <ShortcutEditor
      compact
      name="ask about screen"
      display={enabled ? quickComposerShortcutLabel(shortcut) : null}
      resetVisible={enabled !== true || shortcut !== SCREEN_ASK_DEFAULT_SHORTCUT}
      onApply={apply}
      onDisable={() =>
        withShortcutTransaction(async () => {
          await invoke("screen_ask_set_shortcut", { shortcut: null });
          saveScreenAskEnabled(false);
          setEnabled(false);
        })
      }
      onReset={reset}
    />
  );
}

function commandName(command: string) {
  if (command === "App: Inbox") return "App: PRs";
  if (command === "App: Toggle Mono") return "App: Toggle Vibe";
  return command;
}

function KeybindingShortcutEditor({
  command,
  display,
  modified,
  onSave,
}: {
  command: string;
  display: string | null;
  modified: boolean;
  onSave: (
    command: string,
    override: KeybindingOverride,
  ) => void | Promise<void>;
}) {
  return (
    <ShortcutEditor
      compact
      name={commandName(command)}
      display={display}
      resetVisible={modified}
      onApply={(shortcut) => onSave(command, { shortcut })}
      onDisable={() => onSave(command, { disabled: true })}
      onReset={() => onSave(command, {})}
    />
  );
}

export function KeybindingsPage() {
  const [query, setQuery] = useState("");
  const [overrides, setOverrides] = useState(loadKeybindingOverrides);
  useEffect(
    () => subscribeKeybindings(() => setOverrides(loadKeybindingOverrides())),
    [],
  );
  const notesEnabled = useSyncExternalStore(subscribeNotesEnabled, loadNotesEnabled, () => true);
  const rows = useMemo(
    () => filterKeybindings(currentKeybindings(), query)
      .filter(row => notesEnabled || row.command !== "App: Notes"),
    [query, overrides, notesEnabled],
  );
  const canvasEnabled = useSyncExternalStore(
    subscribeCanvasEnabled,
    loadCanvasEnabled,
    () => true,
  );
  const [canvasShortcutGroups, setCanvasShortcutGroups] = useState<
    CanvasShortcutGroupView[]
  >([]);
  useEffect(() => {
    if (!CANVAS_INCLUDED) return undefined;
    if (!canvasEnabled) {
      setCanvasShortcutGroups([]);
      return undefined;
    }
    let active = true;
    void import("../../../canvas/model/canvasShortcuts")
      .then((module) => {
        if (active) setCanvasShortcutGroups(module.canvasShortcutGroups());
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [canvasEnabled]);
  const canvasGroups = useMemo(() => {
    if (!canvasEnabled) return [];
    const needle = query.trim().toLowerCase();
    return canvasShortcutGroups
      .map((group) => ({
        group: group.group,
        shortcuts: needle
          ? group.shortcuts.filter((entry) =>
              `${entry.label} ${entry.keys} ${entry.group}`
                .toLowerCase()
                .includes(needle),
            )
          : group.shortcuts,
      }))
      .filter((group) => group.shortcuts.length > 0);
  }, [query, canvasEnabled, canvasShortcutGroups]);

  const save = (command: string, override: KeybindingOverride) =>
    saveKeybindingTransaction(
      command,
      override,
      IS_MAC
        ? (next) => invoke("keybindings_set_overrides", { overrides: next, notesEnabled: loadNotesEnabled() })
        : undefined,
    );

  return (
    <section aria-label="Keyboard shortcuts" className="space-y-4 pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-ui-sm text-content-muted">
          Click a shortcut to rebind it, or reset back to defaults.
        </p>
        <label className="flex h-8 w-full items-center gap-2 rounded-lg border border-stroke bg-content/[0.03] px-3 text-content-muted focus-within:border-content/30 @min-[640px]/settings:w-64">
          <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search shortcuts"
            aria-label="Filter keybindings"
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-ui-sm text-content outline-none placeholder:text-content-muted"
          />
        </label>
      </div>
      {rows.length === 0 && canvasGroups.length === 0 ? (
        <p className="py-8 text-center text-ui-sm text-content-muted">
          No matching shortcuts
        </p>
      ) : (
        <>
          {rows.length > 0 ? (
            <div className="settings-surface overflow-hidden rounded-xl border border-stroke bg-content/[0.025]">
              <div className="-mr-px -mb-px grid grid-cols-1 @min-[520px]/settings:grid-cols-2 @min-[780px]/settings:grid-cols-3">
                {rows.map((row) => {
                  const override = overrides[row.command];
                  const disabled = override?.disabled === true;
                  return (
                    <div
                      key={row.command}
                      className="flex min-w-0 flex-col gap-2.5 border-r border-b border-stroke p-4 transition-colors hover:bg-content/[0.04]"
                    >
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                        <span
                          className={`min-w-0 flex-[1_1_7rem] text-ui font-medium ${disabled ? "text-content-muted" : "text-content"}`}
                          title={commandName(row.command)}
                        >
                          {commandName(row.command)}
                        </span>
                        {row.fixed ? (
                          <span className="inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-md border border-stroke bg-content/5 px-1.5 font-mono text-ui-xs text-content-muted">
                            {row.keys}
                          </span>
                        ) : row.command === "App: Quick Composer" ? (
                          <QuickComposerShortcutEditor />
                        ) : row.command === SCREEN_ASK_COMMAND ? (
                          <ScreenAskShortcutEditor />
                        ) : (
                          <KeybindingShortcutEditor
                            command={row.command}
                            display={disabled ? null : row.keys}
                            modified={Boolean(override)}
                            onSave={save}
                          />
                        )}
                      </div>
                      <div
                        className="-mt-1 truncate text-ui-xs text-content-muted"
                        title={
                          row.when === "Project with a mono"
                            ? "Project with a Vibe"
                            : row.when
                        }
                      >
                        {row.when === "Project with a mono"
                          ? "Project with a Vibe"
                          : row.when}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
          {canvasGroups.length > 0 ? (
            <CanvasShortcutSheet groups={canvasGroups} />
          ) : null}
        </>
      )}
    <CrewShortcutEditor query={query}/>
    </section>
  );
}
