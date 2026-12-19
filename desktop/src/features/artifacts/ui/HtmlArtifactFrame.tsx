import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { htmlArtifactUrl } from "../artifacts";

type FrameTheme = { scheme: "dark" | "light"; vars: Record<string, string> };

const THEME_COLORS: Record<string, string> = {
  "--background": "var(--color-background-base)",
  "--foreground": "var(--color-content)",
  "--muted":
    "color-mix(in srgb, var(--color-content) 55%, var(--color-background-base))",
  "--surface":
    "color-mix(in srgb, var(--color-content) 5%, var(--color-background-base))",
  "--border":
    "color-mix(in srgb, var(--color-content) 12%, var(--color-background-base))",
  "--accent": "var(--color-accent)",
  "--link": "var(--link-color)",
  "--positive": "var(--color-diff-add)",
  "--negative": "var(--color-diff-del)",
};
const CHART_COLORS = [
  "var(--color-accent)",
  "color-mix(in srgb, var(--color-accent) 68%, var(--color-content-muted))",
  "color-mix(in srgb, var(--color-accent) 42%, var(--color-content-muted))",
  "var(--color-state-done)",
  "var(--color-warn-fg)",
  "var(--color-state-danger)",
];

function readTheme(): FrameTheme {
  const root = document.documentElement;
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.appendChild(probe);
  const resolve = (value: string) => {
    probe.style.color = value;
    return getComputedStyle(probe).color;
  };
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(THEME_COLORS))
    vars[name] = resolve(value);
  CHART_COLORS.forEach((value, index) => {
    vars[`--chart-${index + 1}`] = resolve(value);
  });
  probe.remove();
  const style = getComputedStyle(root);
  vars["--font-sans"] = style.getPropertyValue("--font-sans").trim();
  vars["--font-mono"] = style.getPropertyValue("--font-mono").trim();
  vars["--radius"] = "10px";
  return {
    scheme: root.classList.contains("theme-light") ? "light" : "dark",
    vars,
  };
}

function useFrameTheme(): FrameTheme {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readTheme()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}

const MIN_HEIGHT = 80;
const PLACEHOLDER_HEIGHT = 240;

export function HtmlArtifactFrame({
  id,
  title,
  version,
}: {
  id: string;
  title: string;
  version: number;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const theme = useFrameTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const [ready, setReady] = useState(false);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const postTheme = () =>
    frameRef.current?.contentWindow?.postMessage(
      { type: "vibegrid:theme", ...themeRef.current },
      "*",
    );
  useEffect(postTheme, [theme]);
  useEffect(() => {
    setReady(false);
    setContentHeight(null);
  }, [version]);
  useLayoutEffect(() => {
    const receive = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const data = event.data as { type?: unknown } | null;
      if (!data || typeof data !== "object") return;
      if (data.type === "vibegrid:ready") {
        postTheme();
        setReady(true);
      } else if (data.type === "vibegrid:height") {
        const height = (data as { height?: unknown }).height;
        if (typeof height === "number" && Number.isFinite(height))
          setContentHeight(Math.max(MIN_HEIGHT, Math.ceil(height)));
      } else if (data.type === "vibegrid:open-link") {
        const url = (data as { url?: unknown }).url;
        if (
          typeof url === "string" &&
          /^https?:\/\//i.test(url) &&
          document.activeElement === frame
        )
          void openUrl(url).catch(() => undefined);
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  const height = contentHeight ?? PLACEHOLDER_HEIGHT;
  return (
    <iframe
      ref={frameRef}
      data-html-artifact={id}
      src={`${htmlArtifactUrl(id)}?v=${version}`}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      onLoad={() => {
        postTheme();
        setReady(true);
      }}
      className="block w-full border-0 transition-opacity duration-150"
      style={{
        height,
        opacity: ready ? 1 : 0,
        colorScheme: ready ? theme.scheme : "light",
      }}
    />
  );
}
