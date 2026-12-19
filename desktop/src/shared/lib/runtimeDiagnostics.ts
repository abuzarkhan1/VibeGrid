type Mode = "development" | "production";

type Options = {
  mode?: Mode;
  document?: Document;
  publicMessage?: string;
  reload?: () => void;
};

// EXTERNAL(ResizeObserver): Browsers surface benign ResizeObserver loop notifications as window
// error events when a callback resizes an observed element and follow-up work defers to the
// next frame.
export function isResizeObserverLoopError(message: string): boolean {
  return /^(?:ResizeObserver loop completed with undelivered notifications\.|ResizeObserver loop limit exceeded)$/.test(
    message.trim(),
  );
}

function errorDetail(error: unknown): string {
  return error instanceof Error
    ? `${error.message}\n${error.stack ?? ""}`
    : String(error);
}

export function reportRuntimeError(
  kind: string,
  error: unknown,
  options: Options = {},
): void {
  const targetDocument = options.document ?? document;
  const mode =
    options.mode ?? (import.meta.env.DEV ? "development" : "production");
  targetDocument.getElementById("boot-splash")?.remove();

  if (mode === "development") {
    const host = targetDocument.getElementById("root") ?? targetDocument.body;
    let output = targetDocument.getElementById("vibegrid-boot-error");
    if (!output) {
      output = targetDocument.createElement("pre");
      output.id = "vibegrid-boot-error";
      output.style.cssText =
        "position:fixed;inset:auto 16px 16px 16px;max-height:70vh;overflow:auto;" +
        "z-index:2147483000;background:#1a1a1a;color:#ff6b6b;padding:12px;" +
        "font:11px/1.4 monospace;white-space:pre-wrap;border:1px solid #ff6b6b";
      host.appendChild(output);
    }
    output.textContent += `\n${kind}: ${errorDetail(error)}\n`;
    try {
      localStorage.setItem("vibegrid.bootError", output.textContent ?? "");
    } catch {}
    return;
  }

  if (targetDocument.getElementById("vibegrid-runtime-error")) return;
  const host = targetDocument.getElementById("root") ?? targetDocument.body;
  const panel = targetDocument.createElement("section");
  panel.id = "vibegrid-runtime-error";
  panel.setAttribute("role", "alert");
  panel.style.cssText =
    "position:fixed;inset:0;display:grid;place-items:center;padding:24px;" +
    "z-index:2147483000;background:var(--color-background-base,#111);" +
    "color:var(--color-content,#fafafa);font:13px/1.5 system-ui,sans-serif";

  const content = targetDocument.createElement("div");
  content.style.cssText = "max-width:420px";
  const heading = targetDocument.createElement("h1");
  heading.textContent = "VibeGrid stopped unexpectedly";
  heading.style.cssText = "margin:0 0 8px;font-size:18px;font-weight:600";
  const message = targetDocument.createElement("p");
  message.textContent = options.publicMessage ?? "Reload VibeGrid to continue.";
  message.style.cssText = "margin:0 0 16px";
  const reload = targetDocument.createElement("button");
  reload.type = "button";
  reload.textContent = "Reload";
  reload.style.cssText =
    "min-height:32px;padding:0 14px;border:1px solid var(--color-stroke,#555);" +
    "border-radius:8px;background:var(--color-surface,#222);" +
    "color:inherit;font:inherit;cursor:pointer";
  reload.addEventListener("click", () => {
    if (options.reload) options.reload();
    else location.reload();
  });
  content.append(heading, message, reload);
  panel.append(content);
  host.append(panel);
}
