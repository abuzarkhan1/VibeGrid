import { useEffect, useRef, useState } from "react";
import { readTextFile, writeTextFile } from "../../../../platform/tauri/fs";
import {
  componentMarkup,
  stylePatch,
  linkedStyle,
  importMarkup,
  projectPatch,
} from "../../model/canvasProject";
import type { DesignFrame } from "../../model/types";
import { pushCanvasToast } from "./canvasToasts";

type Link = {
  path: string;
  kind: string;
  id: string;
  styleId?: string;
  prefix: string;
  suffix: string;
  source: string;
  frame: DesignFrame;
};
type Options = {
  scope: string;
  frames: DesignFrame[];
  disabled: boolean;
  apply: (label: string, frames: DesignFrame[]) => Promise<void>;
};
export function useCanvasSync(options: Options) {
  const current = useRef(options);
  current.current = options;
  const [binding, bind] = useState<Link>();
  const [error, fail] = useState("");
  const [status, tell] = useState("");
  const stop = () => {
    bind(undefined);
    fail("");
    tell("");
  };
  function start(
    frame: DesignFrame,
    path: string,
    kind: string,
    source: string,
    start: number,
    length: number,
    styleId?: string,
  ) {
    fail("");
    tell("Watching both sides");
    bind({
      frame,
      path,
      id: frame.id,
      styleId,
      kind,
      source,
      prefix: source.slice(0, start),
      suffix: source.slice(start + length),
    });
  }
  useEffect(() => {
    stop();
  }, [options.scope, options.disabled]);
  useEffect(() => {
    if (!binding || options.disabled) return;
    let alive = true,
      busy = false;
    const link = binding;
    function signatureOf(frame: DesignFrame) {
      if (!link.styleId) return JSON.stringify(frame.layers);
      const layer = frame.layers.nodes.find((n) => n.id === link.styleId);
      if (layer?.type !== "element") throw Error("Linked layer unavailable");
      return layer.attributes?.style ?? "";
    }
    let baseline = signatureOf(link.frame),
      disk = link.source;
    const tick = async () => {
      if (!alive || busy || current.current.disabled) return;
      busy = true;
      try {
        const frame = current.current.frames.find((f) => f.id === link.id);
        if (!frame || frame.locked || frame.hidden)
          throw Error("Linked screen unavailable");
        const text = await readTextFile(link.path);
        if (!alive || current.current.disabled) return;
        const signature = signatureOf(frame);
        const local = baseline !== signature;
        if (
          !text.startsWith(link.prefix) ||
          !text.endsWith(link.suffix) ||
          text.length <= link.prefix.length + link.suffix.length
        )
          throw Error("Source boundaries changed");
        const start = link.prefix.length,
          end = text.length - link.suffix.length;
        if (text !== disk) {
          if (local)
            throw Error(
              "Both sides changed. Review the source before reconnecting.",
            );
          const markup = text.slice(start, end);
          if (link.styleId) {
            const style = linkedStyle(markup, link.kind);
            if (current.current.frames.find((f) => f.id === link.id) !== frame)
              return;
            const nodes = frame.layers.nodes.map((n) =>
              n.id === link.styleId && n.type === "element"
                ? { ...n, attributes: { ...n.attributes, style } }
                : n,
            );
            await current.current.apply("Sync component style", [
              { ...frame, layers: { ...frame.layers, nodes } },
            ]);
            baseline = style;
            disk = text;
            tell("Source → Canvas");
            return;
          }
          if (
            /<script\b|\bon\w+\s*=|\bv-|\{[%#]|\s[:@]|<!--/i.test(markup) ||
            /<[A-Z]/.test(markup) ||
            (!["React", "Next.js"].includes(link.kind) && /[{}]/.test(markup))
          )
            throw Error("Dynamic markup needs manual review");
          const next = await importMarkup(
            markup,
            link.kind,
            frame.title,
            [],
            frame.width,
            frame.height,
          );
          if (next.warnings.length)
            throw Error("Unsupported markup needs manual review");
          if (
            !alive ||
            current.current.disabled ||
            current.current.frames.find((f) => f.id === link.id) !== frame
          )
            return;
          await current.current.apply("Sync source to Canvas", [
            { ...frame, layers: next.frame.layers },
          ]);
          baseline = JSON.stringify(next.frame.layers);
          disk = text;
          tell("Source → Canvas");
        } else if (local) {
          if (current.current.frames.find((f) => f.id === link.id) !== frame)
            return;
          const patch = link.styleId
            ? stylePatch(text, start, end, frame, link.kind, link.styleId)
            : projectPatch(text, start, end, componentMarkup(frame, link.kind));
          if (text !== patch.next)
            await writeTextFile(link.path, patch.next, text);
          disk = patch.next;
          baseline = signature;
          tell("Canvas → source");
        }
      } catch (e) {
        if (alive) {
          alive = false;
          fail(String(e));
          pushCanvasToast("Sync stopped · " + String(e), "error");
        }
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void tick(), 1200);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [binding, options.disabled]);
  return { start, stop, binding, error, status };
}
export type CanvasSync = ReturnType<typeof useCanvasSync>;
