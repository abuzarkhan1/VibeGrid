import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { convertJsxToHtml } from "../../model/canvasJsxImport";
import { canvasFrameToCanvas } from "../../export/canvasExport";
import { canvasAssetUrl, canvasGetAsset } from "../../model/canvasApi";
import { CanvasFramePreview } from "../CanvasFramePreview";
import type { DesignFrame, DesignLayerTree } from "../../model/types";

export function CanvasCodeReview({
  frame,
  code,
  workId,
}: {
  frame: DesignFrame;
  code: string;
  workId: string;
}) {
  const [input, set] = useState(code);
  const [preview, show] = useState<DesignFrame>();
  const [note, tell] = useState("");
  const [busy, wait] = useState(false);
  async function compare() {
    wait(true);
    tell("");
    show(undefined);
    try {
      const { html, warnings } = convertJsxToHtml(input);
      const imported = await invoke<{
        layers: DesignLayerTree;
        dropped: string[];
      }>("canvas_preview_markup", { html });
      const candidate = { ...frame, layers: imported.layers };
      show(candidate);
      const render = async (f: DesignFrame) => {
        const { canvas } = await canvasFrameToCanvas(f, {
          maxSide: 900,
          resolveAsset: canvasAssetUrl,
          resolveAssetDataUrl: async (id) => {
            const data = await canvasGetAsset(workId, id);
            return "data:" + data.asset.mimeType + ";base64," + data.dataBase64;
          },
        });
        return canvas
          .getContext("2d")!
          .getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const [before, after] = await Promise.all([
        render(frame),
        render(candidate),
      ]);
      let changed = 0;
      for (let i = 0; i < before.length; i += 4) {
        for (let c = i; c < i + 4; c++)
          if (Math.abs(before[c] - after[c]) > 12) {
            changed++;
            break;
          }
      }
      const skipped = warnings.length + imported.dropped.length;
      tell(
        ((changed * 400) / before.length).toFixed(2) +
          "% of pixels differ" +
          (skipped ? " · " + skipped + " unsupported items" : ""),
      );
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <details>
      <summary className="cursor-pointer">Compare static JSX</summary>
      <textarea
        className="my-2 w-full"
        rows={5}
        aria-label="Component JSX"
        value={input}
        onChange={(e) => {
          set(e.target.value);
          show(undefined);
          tell("");
        }}
      />
      <button disabled={busy} onClick={() => void compare()}>
        {busy ? "Rendering…" : "Compare pixels"}
      </button>
      <span role="status" className="ml-3">
        {note}
      </span>
      {preview && (
        <div className="studio-columns mt-3" inert>
          {[frame, preview].map((item, i) => (
            <div key={i}>
              <h3>{i ? "Static implementation" : "Design"}</h3>
              <CanvasFramePreview
                workId={workId}
                frame={item}
                fitHeight={170}
              />
            </div>
          ))}
        </div>
      )}
    </details>
  );
}
