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
  loadKeybindingOverrides,
  loadQuickComposerEnabled,
  loadQuickComposerShortcut,
  validateKeybindingShortcut,
  saveQuickComposerEnabled,
  saveQuickComposerShortcut,
  subscribeCanvasEnabled,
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
      name={command === "App: Toggle Mono" ? "App: Toggle Vibe" : command}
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
  const rows = useMemo(
    () => filterKeybindings(currentKeybindings(), query),
    [query, overrides],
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
        ? (next) => invoke("keybindings_set_overrides", { overrides: next })
        : undefined,
    );

  return (
    <section aria-label="Keyboard shortcuts" className="space-y-4">
      <div className="flex justify-end">
        <label className="flex h-9 w-full items-center gap-2 rounded-lg border border-content/10 bg-content/[0.03] px-3 text-content-muted focus-within:border-content/30 sm:w-64">
          <Search className="size-4 shrink-0" strokeWidth={1.75} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search shortcuts"
            aria-label="Filter keybindings"
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
          />
        </label>
      </div>
      {rows.length === 0 && canvasGroups.length === 0 ? (
        <p className="py-8 text-center text-[12px] text-content-muted">
          No matching shortcuts
        </p>
      ) : (
        <>
          {rows.length > 0 ? (
            <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-content/10 bg-content/[0.025] @min-[520px]/settings:grid-cols-2 @min-[880px]/settings:grid-cols-4">
              {rows.map((row) => {
                const override = overrides[row.command];
                const disabled = override?.disabled === true;
                return (
                  <div
                    key={row.command}
                    className="flex min-w-0 flex-col gap-3 border-b border-r border-content/8 p-4 transition-colors hover:bg-content/[0.04]"
                  >
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <span
                        className={`min-w-0 text-[12px] font-medium ${disabled ? "text-content-muted" : "text-content/90"}`}
                        title={
                          row.command === "App: Toggle Mono"
                            ? "App: Toggle Vibe"
                            : row.command
                        }
                      >
                        {row.command === "App: Toggle Mono"
                          ? "App: Toggle Vibe"
                          : row.command}
                      </span>
                      {row.fixed ? (
                        <span className="inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-md border border-content/10 bg-content/5 px-1.5 font-mono text-[11px] text-content/60">
                          {row.keys}
                        </span>
                      ) : row.command === "App: Quick Composer" ? (
                        <QuickComposerShortcutEditor />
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
                      className="-mt-2 truncate text-[11px] text-content-muted"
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
          ) : null}
          {canvasGroups.length > 0 ? (
            <CanvasShortcutSheet groups={canvasGroups} />
          ) : null}
        </>
      )}
    </section>
  );
}
