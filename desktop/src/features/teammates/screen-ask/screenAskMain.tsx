import { followSignatureUtilityStyle } from "../../settings/model/workspaceStyle";
import { followSignature } from "../../themes/signature/secondary";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "../../../styles/index.css";
import type { TeammateProfile } from "../model/types";
import {
  ScreenMarkupCanvas,
  type ScreenCropRect,
  type ScreenMark,
} from "./ScreenMarkupCanvas";

async function renderCroppedMarkedPng(
  imageBase64: string,
  crop: ScreenCropRect | null,
  marks: readonly ScreenMark[],
): Promise<string> {
  const img = new Image();
  const src = `data:image/png;base64,${imageBase64}`;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to load captured screen image"));
    img.src = src;
  });
  const scaleX = img.naturalWidth / Math.max(1, window.innerWidth);
  const scaleY = img.naturalHeight / Math.max(1, window.innerHeight);
  const full = document.createElement("canvas");
  full.width = img.naturalWidth;
  full.height = img.naturalHeight;
  const ctx = full.getContext("2d");
  if (!ctx) return imageBase64;
  ctx.drawImage(img, 0, 0);
  for (const mark of marks) {
    if (mark.kind === "redact") {
      ctx.fillStyle = "#0b0b0d";
      ctx.fillRect(
        mark.rect.x * scaleX,
        mark.rect.y * scaleY,
        mark.rect.width * scaleX,
        mark.rect.height * scaleY,
      );
    } else if (mark.points.length >= 2) {
      ctx.strokeStyle = mark.color;
      ctx.lineWidth = 3 * Math.max(scaleX, scaleY);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(mark.points[0]!.x * scaleX, mark.points[0]!.y * scaleY);
      for (const pt of mark.points.slice(1)) {
        ctx.lineTo(pt.x * scaleX, pt.y * scaleY);
      }
      ctx.stroke();
    }
  }
  if (!crop || crop.width < 8 || crop.height < 8) {
    return full.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
  }
  const sx = Math.max(0, Math.round(crop.x * scaleX));
  const sy = Math.max(0, Math.round(crop.y * scaleY));
  const sw = Math.min(full.width - sx, Math.round(crop.width * scaleX));
  const sh = Math.min(full.height - sy, Math.round(crop.height * scaleY));
  const out = document.createElement("canvas");
  out.width = Math.max(1, sw);
  out.height = Math.max(1, sh);
  out.getContext("2d")?.drawImage(full, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
}

function ScreenAskBootstrap() {
  const [teammates, setTeammates] = useState<Array<{ id: string; name: string }>>([]);
  const [snapshotB64, setSnapshotB64] = useState<string | null>(null);

  const refreshCapture = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const [snap, crewSnap] = await Promise.all([
        invoke<{ imageBase64: string }>("screen_ask_snapshot").catch(() => null),
        invoke<{ profiles?: TeammateProfile[] }>("teammates_snapshot").catch(() => null),
      ]);
      if (snap?.imageBase64) setSnapshotB64(snap.imageBase64);
      const profiles = Array.isArray(crewSnap?.profiles) ? crewSnap.profiles : [];
      if (profiles.length > 0) {
        setTeammates(profiles.map((p) => ({ id: p.id, name: p.name })));
      }
    } catch {
    }
  }, []);

  useEffect(() => {
    void refreshCapture();
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void listen("crew_screen_ask_refresh", () => {
      void refreshCapture();
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [refreshCapture]);

  const dismiss = useCallback(() => {
    if (!isTauri()) return;
    void invoke("screen_ask_dismiss").catch(() => {
      void getCurrentWindow().hide().catch(() => {});
    });
  }, []);

  return (
    <ScreenMarkupCanvas
      teammates={teammates}
      backgroundSrc={snapshotB64 ? `data:image/png;base64,${snapshotB64}` : null}
      onSubmit={({ teammateId, prompt, crop, marks }) => {
        if (!isTauri()) return;
        void (async () => {
          const b64 = snapshotB64
            ? await renderCroppedMarkedPng(snapshotB64, crop, marks)
            : "";
          if (!b64) {
            dismiss();
            return;
          }
          await invoke("screen_ask_submit", {
            teammateId,
            prompt,
            croppedPngBase64: b64,
          }).catch(() => {});
        })();
      }}
      onCancel={dismiss}
    />
  );
}

followSignature();
followSignatureUtilityStyle();
const root = document.getElementById("root");
if (root) createRoot(root).render(<ScreenAskBootstrap />);
