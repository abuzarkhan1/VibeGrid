import { invoke, isTauri } from "@tauri-apps/api/core";
import { parseTheme, type Theme } from "./theme";
export async function exportTheme(theme: Theme) {
  const content = JSON.stringify(parseTheme(JSON.stringify(theme)), null, 2);
  const slug = theme.name
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  const name = `${slug || "theme"}.vibegrid-theme.json`;
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({
      defaultPath: name,
      filters: [{ name: "VibeGrid theme", extensions: ["json"] }],
    });
    if (!path) return false;
    await invoke("write_text_file", { path, content, expectedContent: null });
  } else {
    const link = document.createElement("a");
    link.download = name;
    link.href = URL.createObjectURL(
      new Blob([content], { type: "application/json" }),
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return true;
}
