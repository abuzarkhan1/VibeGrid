import { invoke, isTauri } from "@tauri-apps/api/core";

export async function setKeepAwake(active: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke("keep_awake_set", { active });
}
