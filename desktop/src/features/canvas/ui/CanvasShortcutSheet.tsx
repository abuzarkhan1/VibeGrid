import { formatShortcutKeys } from "../../../shared/ui/formatShortcutKeys";
import type { CanvasShortcutDef } from "../model/canvasShortcuts";

export type CanvasShortcutGroupView = {
  group: string;
  shortcuts: CanvasShortcutDef[];
};

export function CanvasShortcutSheet({
  groups,
}: {
  groups: CanvasShortcutGroupView[];
}) {
  return (
    <section
      data-canvas-shortcut-sheet
      aria-label="Design Canvas shortcuts"
      className="space-y-2"
    >
      <h3 className="text-ui-lg font-semibold text-content">Design Canvas</h3>
      <div className="settings-surface grid grid-cols-1 gap-3 overflow-hidden rounded-xl border border-stroke bg-content/[0.025] p-4 @min-[520px]/settings:grid-cols-2 @min-[780px]/settings:grid-cols-3">
        {groups.map((group) => (
          <div key={group.group} className="min-w-0 space-y-1.5">
            <div className="text-ui-xs font-medium text-content-muted">
              {group.group}
            </div>
            <ul className="space-y-1">
              {group.shortcuts.map((entry) => (
                <li
                  key={entry.action}
                  data-canvas-shortcut={entry.action}
                  className="flex min-w-0 items-center justify-between gap-2 text-ui-sm text-content/90"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">{entry.label}</span>
                  <kbd className="shrink-0 rounded-md border border-content/10 bg-content/5 px-1.5 py-0.5 font-mono text-ui-xs text-content-muted">
                    {formatShortcutKeys(entry.keys)}
                  </kbd>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
