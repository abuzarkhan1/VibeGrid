import { useState, useEffect } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";

type Mode = "static" | "interactive" | "chart";

export function PreviewFrame({
  html,
  mode,
  title,
}: {
  html: string;
  mode: Mode;
  title: string;
}) {
  const [frame, setFrame] = useState<{ url?: string; error?: string }>({});
  useEffect(() => {
    let live = true;
    setFrame({});
    const timer = window.setTimeout(() => {
      void invoke<string>("prepare_file_preview", { html, mode }).then(
        (id) => {
          if (live) setFrame({ url: convertFileSrc(id, "vibegridartifact") });
        },
        (error) => {
          if (live) setFrame({ error: String(error) });
        },
      );
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [html, mode]);
  if (frame.error)
    return (
      <p role="alert" className="p-3 text-sm text-state-danger">
        {frame.error}
      </p>
    );
  if (!frame.url)
    return (
      <p role="status" className="p-3 text-sm">
        Preparing preview…
      </p>
    );
  return (
    <iframe
      key={frame.url}
      title={title}
      src={frame.url}
      sandbox={mode === "static" ? "" : "allow-scripts"}
      referrerPolicy="no-referrer"
      className="h-full w-full border-0 bg-white"
    />
  );
}

export function HtmlView({ html }: { html: string }) {
  const [trusted, setTrusted] = useState<string | null>(null);
  const enabled = trusted === html;
  return (
    <div className="flex h-full flex-col">
      <label className="flex items-center gap-2 px-3 py-2 text-xs text-content-muted">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setTrusted(e.target.checked ? html : null)}
        />
        Run inline scripts for this version
      </label>
      <div className="min-h-0 flex-1">
        <PreviewFrame
          key={String(enabled)}
          html={html}
          mode={enabled ? "interactive" : "static"}
          title="HTML preview"
        />
      </div>
    </div>
  );
}
