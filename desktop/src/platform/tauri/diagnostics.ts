import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

/** A folder for the bundle, or null when the picker was dismissed. */
export async function pickExportFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Export diagnostics",
  });
  return typeof selected === "string" && selected ? selected : null;
}

export function exportDiagnostics(
  folder: string,
  state: Record<string, string>,
): Promise<string> {
  return invoke<string>("diagnostics_export", { folder, state });
}

/** Best-effort: a dropped record must never disturb the flow reporting it. */
export function recordDiagnostic(code: string, message: string): void {
  void invoke("diagnostics_record", { code, message }).catch(() => {});
}
