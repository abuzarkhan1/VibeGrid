import { IS_WIN } from "../../platform/tauri/platform";

// EXTERNAL(Tauri): Tauri types drag-drop coordinates as PhysicalPosition, but only WebView2 on
// Windows reports physical pixels while macOS (NSDraggingInfo) and GTK report logical points.
export function dragPointToClient(
  x: number,
  y: number,
  isWin: boolean = IS_WIN,
  scale: number = window.devicePixelRatio || 1,
): { x: number; y: number } {
  if (!isWin || scale === 1) return { x, y };
  return { x: x / scale, y: y / scale };
}
