import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AppIcon } from "../../features/settings/model/appIcon";

/** Best effort: a host that cannot repaint its icon keeps the saved choice. */
export async function applyAppIcon(icon: AppIcon): Promise<void> {
  if (!isTauri()) return;
  await invoke("app_icon_set", { icon }).catch(() => undefined);
}
