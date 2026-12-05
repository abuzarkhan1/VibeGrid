import { invoke, isTauri } from "@tauri-apps/api/core";

/** Holds the operating system out of idle sleep while `active` is true. */
export async function setKeepAwake(active: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke("keep_awake_set", { active });
}
