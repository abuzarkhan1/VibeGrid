import { useEffect, useMemo, useRef, useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { copyText } from "../../../platform/tauri/clipboard";

import { saveCrewAppearance } from "../model/crewAppearance";

export function visualAssets(html: string) {
  const json = html.match(
    /<script\s+type=["']application\/json["']\s*>([\s\S]*?)<\/script>/i,
  )?.[1];
  const image = html.match(
    /<img\s[^>]*?src=["'](data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+)["']/i,
  )?.[1];
  let data = "";
  if (json && json.length <= 500000) {
    try {
      data = JSON.stringify(JSON.parse(json), null, 2);
    } catch {
    }
  }
  return { data, image: image && image.length <= 1000000 ? image : null };
}

const STRICT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:;";

export type CrewVisualMessage =
  | { readonly type: "crew-visual:reply"; readonly text: string }
  | { readonly type: "crew-visual:height"; readonly height: number };

export function parseCrewVisualMessage(
  data: unknown,
): CrewVisualMessage | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  if (obj.type === "crew-visual:reply" && typeof obj.text === "string") {
    const text = obj.text.trim().slice(0, 600);
    if (!text) return null;
    return { type: "crew-visual:reply", text };
  }
  if (
    obj.type === "crew-visual:height" &&
    typeof obj.height === "number" &&
    Number.isFinite(obj.height)
  ) {
    return {
      type: "crew-visual:height",
      height: Math.max(120, Math.min(900, Math.round(obj.height))),
    };
  }
  return null;
}

function readHostThemeVars(): { fg: string; border: string; accent: string } {
  if (typeof window === "undefined" || typeof getComputedStyle !== "function") {
    return {
      fg: "#e8e8ed",
      border: "rgba(255,255,255,0.12)",
      accent: "#7c6cf6",
    };
  }
  const style = getComputedStyle(document.documentElement);
  return {
    fg: style.getPropertyValue("--color-content").trim() || "#e8e8ed",
    border:
      style.getPropertyValue("--color-stroke").trim() ||
      "rgba(255,255,255,0.12)",
    accent: style.getPropertyValue("--color-accent").trim() || "#7c6cf6",
  };
}

export function buildSandboxedVisualDocument(html: string): string {
  const theme = readHostThemeVars();
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${STRICT_CSP}" />
<style>
  :root {
    --foreground: ${theme.fg};
    --card: color-mix(in srgb, ${theme.fg} 6%, transparent);
    --accent: ${theme.accent};
    --border: ${theme.border};
    --chart-1: #7c6cf6; --chart-2: #10b981; --chart-3: #f59e0b; --chart-4: #3b82f6;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 12px;
    font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    color: var(--foreground); background: transparent;
  }
  button {
    cursor: pointer; border-radius: 8px; border: 1px solid var(--border);
    background: var(--card); color: var(--foreground); padding: 6px 10px;
  }
</style>
</head>
<body>
${html}
<script>
  window.crewReply = function(text) {
    parent.postMessage({ type: "crew-visual:reply", text: String(text || "") }, "*");
  };
  // Snapshot inside the sandbox so charts drawn after load are included.
  window.addEventListener("message", function(event) {
    if (event.source !== parent || event.data !== "crew-visual:snapshot") return;
    try {
      const copy = document.body.cloneNode(true);
      const canvases = document.querySelectorAll("canvas");
      copy.querySelectorAll("canvas").forEach((item,i)=>{
        const image=document.createElement("img");
        image.src=canvases[i].toDataURL("image/png");
        item.replaceWith(image);
      });
      document.head.querySelectorAll("style").forEach(s=>copy.prepend(s.cloneNode(true)));
      copy.querySelectorAll("script,iframe,object,embed,link,meta,base,video,audio,form,animate,set").forEach(el=>el.remove());
      [copy,...copy.querySelectorAll("*")].forEach(el=>{
        for(const a of [...el.attributes]){
          if(/^on/i.test(a.name)||/href|srcset|action/i.test(a.name)||(a.name==="src"&&!a.value.startsWith("data:image/")))el.removeAttribute(a.name);
        }
      });
      const w=Math.max(1,document.documentElement.clientWidth),h=Math.max(1,document.body.scrollHeight);
      const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'"><foreignObject width="100%" height="100%">'+new XMLSerializer().serializeToString(copy)+'</foreignObject></svg>';
      const image="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
      parent.postMessage({type:"crew-visual:snapshot",image:image.length<=1000000?image:null},"*");
    } catch {parent.postMessage({type:"crew-visual:snapshot",image:null},"*");}
  });
  function reportHeight() {
    parent.postMessage({ type: "crew-visual:height", height: document.body.scrollHeight + 16 }, "*");
  }
  window.addEventListener("load", reportHeight);
  setTimeout(reportHeight, 120);
</script>
</body>
</html>`;
}

export function extractVisualHtmlBlocks(text: string): readonly string[] {
  const out: string[] = [];
  const regex = /```visual-html\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const body = match[1]?.trim();
    if (body) out.push(body);
  }
  return out;
}

export function CrewVisualFrame({
  html,
  title = "Interactive visual",
  onInteractiveReply,
}: {
  readonly html: string;
  readonly title?: string;
  readonly onInteractiveReply?: ((text: string) => void) | undefined;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const expandedIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(240);
  const [expanded, setExpanded] = useState(false);

  const snapshotTimer = useRef<number | undefined>(undefined);
  const [backdropStatus, setBackdropStatus] = useState("");
  const assets = useMemo(() => visualAssets(html), [html]);
  const srcDoc = useMemo(() => buildSandboxedVisualDocument(html), [html]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const fromInline =
        iframeRef.current && event.source === iframeRef.current.contentWindow;
      const fromExpanded =
        expandedIframeRef.current &&
        event.source === expandedIframeRef.current.contentWindow;
      if (!fromInline && !fromExpanded) return;
      if (
        fromInline &&
        snapshotTimer.current !== undefined &&
        event.data?.type === "crew-visual:snapshot"
      ) {
        clearTimeout(snapshotTimer.current);
        snapshotTimer.current = undefined;
        const image = event.data.image;
        if (
          typeof image === "string" &&
          image.length <= 1000000 &&
          /^data:image\/svg\+xml;charset=utf-8,%3Csvg%20[a-z0-9%_.!~*'()-]+$/i.test(
            image,
          )
        ) {
          saveCrewAppearance({ backdropImageUrl: image });
          setBackdropStatus("Backdrop applied");
        } else setBackdropStatus("Snapshot unavailable or too large");
        return;
      }
      const parsed = parseCrewVisualMessage(event.data);
      if (!parsed) return;
      if (parsed.type === "crew-visual:height" && fromInline) {
        setHeight(parsed.height);
      } else if (parsed.type === "crew-visual:reply") {
        onInteractiveReply?.(parsed.text);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onInteractiveReply]);

  useEffect(
    () => () => {
      clearTimeout(snapshotTimer.current);
      snapshotTimer.current = undefined;
    },
    [html],
  );
  const frame = (
    <iframe
      ref={iframeRef}
      title={title}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      className="w-full rounded-lg border-0 bg-transparent"
      style={{ height: expanded ? 520 : height }}
    />
  );

  return (
    <div
      className="my-2 overflow-hidden rounded-xl border border-[var(--tm-border)] bg-content/[0.03]"
      data-crew-visual-frame
    >
      <div className="flex items-center justify-between border-b border-[var(--tm-border)] px-3 py-1.5 text-[11px] text-content-muted">
        <span className="font-medium text-content">{title}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-content/10 hover:text-content"
            onClick={() => void copyText(html).catch(() => {})}
          >
            Copy HTML
          </button>
          {assets.data && (
            <button
              type="button"
              onClick={() => void copyText(assets.data).catch(() => {})}
            >
              Copy data
            </button>
          )}
          {!assets.image && (
            <button
              type="button"
              onClick={() => {
                clearTimeout(snapshotTimer.current);
                setBackdropStatus("Capturing…");
                snapshotTimer.current = window.setTimeout(() => {
                  snapshotTimer.current = undefined;
                  setBackdropStatus("Snapshot unavailable");
                }, 3000);
                iframeRef.current?.contentWindow?.postMessage(
                  "crew-visual:snapshot",
                  "*",
                );
              }}
            >
              Use visual as backdrop
            </button>
          )}
          {backdropStatus && <small role="status">{backdropStatus}</small>}
          {assets.image && (
            <button
              type="button"
              onClick={() =>
                saveCrewAppearance({ backdropImageUrl: assets.image })
              }
            >
              Use image as backdrop
            </button>
          )}
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-content/10 hover:text-content"
            onClick={() => setExpanded(true)}
          >
            Expand
          </button>
        </div>
      </div>
      {frame}
      {expanded ? (
        <Modal
          title={title}
          size="lg"
          onClose={() => setExpanded(false)}
          className="tm tm-dialog"
        >
          <div className="p-3">
            <iframe
              ref={expandedIframeRef}
              title={`${title} (expanded)`}
              sandbox="allow-scripts"
              srcDoc={srcDoc}
              className="h-[520px] w-full rounded-lg border border-[var(--tm-border)] bg-transparent"
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
