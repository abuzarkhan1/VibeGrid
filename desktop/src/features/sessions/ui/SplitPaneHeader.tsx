import type { PointerEvent as ReactPointerEvent } from "react";
import { GripVertical, X } from "../../../shared/ui/icons";
import { basename } from "../../../platform/tauri/fs";
import { MOD } from "../../../platform/tauri/platform";
import { resolveModel } from "../model/models";
import {
  HARNESS_TITLE,
  RUNTIME_MODE_LABEL,
  unenforcedAccessNotice,
  type HarnessId,
  type RuntimeMode,
} from "../model/session";
import { HarnessIcon } from "./HarnessIcon";

type Props = {
  title: string;
  harness: HarnessId;
  model: string;
  runtimeMode: RuntimeMode;
  cwd: string;
  version?: string;
  focused: boolean;
  onClose: () => void;
  onPaneDragStart?: (event: ReactPointerEvent<HTMLElement>) => void;
};

export function SplitPaneHeader({
  title,
  harness,
  model,
  runtimeMode,
  cwd,
  version,
  focused,
  onClose,
  onPaneDragStart,
}: Props) {
  const modelName = resolveModel(harness, model).name;
  const modeLabel = unenforcedAccessNotice(harness)
    ? RUNTIME_MODE_LABEL["full-access"]
    : RUNTIME_MODE_LABEL[runtimeMode];
  const cwdName = basename(cwd);
  const versionLabel = version ? `v${version}` : undefined;
  const detail = [modelName, modeLabel, cwdName, versionLabel]
    .filter(Boolean)
    .join(" · ");
  const tooltip = [HARNESS_TITLE[harness], modelName, modeLabel, cwd, versionLabel]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      data-split-header=""
      className={`flex h-9 shrink-0 touch-none items-center gap-1.5 border-b border-stroke px-2 select-none ${
        onPaneDragStart ? "cursor-grab active:cursor-grabbing" : ""
      }`}
      onPointerDown={(event) => {
        if (event.button !== 0 || !onPaneDragStart) return;
        if ((event.target as HTMLElement | null)?.closest("[data-no-drag]")) {
          return;
        }
        onPaneDragStart(event);
      }}
    >
      {onPaneDragStart ? (
        <GripVertical
          className="size-3.5 shrink-0 text-content/35"
          strokeWidth={1.75}
        />
      ) : null}
      <span
        className={`size-2 shrink-0 rounded-full ${focused ? "bg-accent" : "bg-transparent"}`}
      />
      <HarnessIcon
        harness={harness}
        className="size-3.5 shrink-0 text-content/55"
      />
      <span
        className="flex min-w-0 flex-1 flex-col justify-center"
        title={tooltip}
      >
        <span
          className="truncate text-xs leading-4 text-content"
          title={title}
        >
          {title}
        </span>
        <span
          data-pane-meta=""
          className="truncate text-[10px] leading-3.5 text-content-muted"
        >
          {detail}
        </span>
      </span>
      <button
        type="button"
        title={`Close Pane (${MOD}W)`}
        aria-label="Close pane"
        data-no-drag
        className="grid size-5 shrink-0 place-items-center rounded text-content/50 hover:bg-content/10 hover:text-content"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <X className="size-3" strokeWidth={1.75} />
      </button>
    </div>
  );
}
