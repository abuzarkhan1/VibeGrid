import { OverlayNav } from "../../../app/shell/TitleBar";
import { WindowControls } from "../../../app/shell/WindowControls";
import { IS_MAC } from "../../../platform/tauri/platform";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import { Plug } from "../../../shared/ui/icons";
import { ConnectorsPage } from "./ConnectorsPage";

export function PluginsView({
  besideRail,
  compactRail,
  onClose,
  onToggleSidebar,
}: {
  besideRail: boolean;
  compactRail: boolean;
  onClose: () => void;
  onToggleSidebar: () => void;
}) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();

  return (
    <div
      role="region"
      aria-label="Connectors"
      data-app-plugins
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      <div
        data-app-view-header
        className="flex h-9 shrink-0 select-none items-center border-b border-stroke"
        data-tauri-drag-region="deep"
      >
        {IS_MAC && compactRail ? <div className="w-4 shrink-0" /> : null}
        {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
        {besideRail ? null : (
          <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px]">
          <Plug className="size-3.5 shrink-0 text-content/45" strokeWidth={1.75} />
          <span className="truncate">Connectors</span>
        </div>
        {IS_MAC ? null : <WindowControls />}
      </div>
      <div
        ref={lockOverscroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-none"
      >
        <div className="mx-auto w-full max-w-5xl px-5 py-6 pb-16">
          <ConnectorsPage />
        </div>
      </div>
    </div>
  );
}
