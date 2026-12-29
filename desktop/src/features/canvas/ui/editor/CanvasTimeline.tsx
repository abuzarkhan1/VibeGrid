import { useEffect, useRef, useState } from "react";
import type { DesignFrame } from "../../model/types";
import type { MotionTrack, Pose } from "../../model/canvasStudio";
import { layerLabel } from "../../model/canvasSelection";
import { CanvasFramePreview } from "../CanvasFramePreview";
import { prefersReducedMotion } from "../../../../shared/lib/motion";

export function playTracks(
  root: ShadowRoot,
  tracks: MotionTrack[],
  time?: number,
) {
  if (time === undefined && prefersReducedMotion()) return [];
  const elements = new Map(
    Array.from(root.querySelectorAll<HTMLElement>("[data-vc-layer]"), (el) => [
      el.dataset.vcLayer,
      el,
    ]),
  );
  return tracks.flatMap((track) => {
    const el = elements.get(track.layer);
    if (!el || track.keys.length < 2) return [];
    const animation = el.animate(
      track.keys.map((k) => ({
        offset: k.offset,
        opacity: k.opacity,
        translate: k.x + "px " + k.y + "px",
        scale: String(k.scale),
        rotate: k.rotate + "deg",
      })),
      {
        delay: track.start,
        duration: track.duration,
        easing: track.easing,
        fill: "both",
      },
    );
    if (time !== undefined) {
      animation.pause();
      animation.currentTime = time;
    }
    return [animation];
  });
}
const rest: Pose = { offset: 1, x: 0, y: 0, rotate: 0, opacity: 1, scale: 1 };
const fields = ["x", "y", "rotate", "scale", "opacity"] as const;
export function CanvasTimeline({
  workId,
  frame,
  tracks,
  save,
}: {
  workId: string;
  frame: DesignFrame;
  tracks: MotionTrack[];
  save: (tracks: MotionTrack[]) => void;
}) {
  const animations = useRef<Animation[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const elements = frame.layers.nodes.filter((n) => n.type === "element");
  const [layer, select] = useState(elements[0]?.id ?? "");
  const [time, seek] = useState(0);
  const [playing, play] = useState(false);
  const [selected, pick] = useState(0);
  const track = tracks.find((t) => t.layer === layer);
  const pose = track?.keys[selected];
  const length = Math.max(600, ...tracks.map((t) => t.start + t.duration));
  const update = (patch: Partial<MotionTrack>) =>
    save(tracks.map((t) => (t === track ? { ...t, ...patch } : t)));
  const scrub = (value: number) => {
    play(false);
    seek(value);
  };
  useEffect(() => {
    const root = ref.current?.querySelector(
      "[data-canvas-frame-host]",
    )?.shadowRoot;
    if (!root) return;
    const list = playTracks(root, tracks, 0);
    animations.current = list;
    return () => list.forEach((a) => a.cancel());
  }, [tracks, frame]);
  useEffect(() => {
    for (const anim of animations.current) anim.currentTime = time;
  }, [time, tracks, frame]);
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const origin = performance.now();
    const run = (now: number) => {
      seek(Math.min(length, now - origin));
      if (now - origin < length) id = requestAnimationFrame(run);
      else play(false);
    };
    id = requestAnimationFrame(run);
    return () => cancelAnimationFrame(id);
  }, [playing, length]);
  return (
    <div className="vg-timeline">
      <div ref={ref}>
        <CanvasFramePreview workId={workId} frame={frame} fitHeight={168} />
      </div>
      <div className="vg-row">
        <button onClick={() => play(!playing)} disabled={!tracks.length}>
          {playing ? "Pause" : "Play timeline"}
        </button>
        <input
          type="range"
          aria-label="Timeline position"
          min={0}
          max={length}
          step={1}
          value={time}
          onChange={(e) => scrub(+e.target.value)}
          className="min-w-0 flex-1"
        />
        <output>
          {Math.round(time)} / {length} ms
        </output>
      </div>
      {tracks.map((t) => (
        <div className="vg-lane" key={t.layer}>
          <button
            aria-pressed={layer === t.layer}
            onClick={() => {
              select(t.layer);
              pick(0);
              scrub(t.start);
            }}
          >
            {elements.find((n) => n.id === t.layer)?.attributes?.[
              "data-name"
            ] || t.layer}
          </button>
          <div
            style={{
              position: "relative",
              height: 28,
              background: "var(--wash)",
              borderRadius: 6,
            }}
          >
            <div
              style={{
                position: "absolute",
                height: "100%",
                background: "var(--canvas-accent)",
                opacity: 0.32,
                borderRadius: 6,
                left: (t.start / length) * 100 + "%",
                width: (t.duration / length) * 100 + "%",
              }}
            />
            {t.keys.map((key, i) => (
              <button
                key={i}
                aria-label={"Keyframe " + (i + 1) + " for " + t.layer}
                style={{
                  position: "absolute",
                  left:
                    ((t.start + t.duration * key.offset) / length) * 100 + "%",
                  transform: "translateX(-50%)",
                  minHeight: 24,
                  padding: "0 3px",
                }}
                onClick={() => {
                  select(t.layer);
                  pick(i);
                  scrub(t.start + t.duration * key.offset);
                }}
              >
                ◆
              </button>
            ))}
            <i
              className="pointer-events-none absolute inset-y-0 w-px bg-content"
              style={{ left: (time / length) * 100 + "%" }}
            />
          </div>
        </div>
      ))}
      <div className="vg-row">
        <select
          aria-label="Animated layer"
          value={layer}
          onChange={(e) => {
            select(e.target.value);
            pick(0);
          }}
        >
          {elements.map((n) => (
            <option key={n.id} value={n.id}>
              {layerLabel(n)}
            </option>
          ))}
        </select>
        {!track ? (
          <button
            disabled={!layer}
            onClick={() => {
              save([
                ...tracks,
                {
                  layer,
                  start: 0,
                  duration: 400,
                  easing: "ease-out",
                  keys: [{ ...rest, y: 20, opacity: 0, offset: 0 }, rest],
                },
              ]);
              scrub(0);
            }}
          >
            Add track
          </button>
        ) : (
          <>
            <button
              disabled={
                time <= track.start ||
                time >= track.start + track.duration ||
                track.keys.some(
                  (k) =>
                    Math.abs(time - track.start - k.offset * track.duration) <
                    1,
                )
              }
              onClick={() => {
                const offset = (time - track.start) / track.duration;
                const i = track.keys.findIndex((k) => k.offset > offset);
                if (i < 1) return;
                const a = track.keys[i - 1],
                  b = track.keys[i];
                const value = { ...a, offset };
                for (const field of fields)
                  value[field] =
                    a[field] +
                    ((b[field] - a[field]) * (offset - a.offset)) /
                      (b.offset - a.offset);
                const keys = [...track.keys];
                keys.splice(i, 0, value);
                update({ keys });
                pick(i);
              }}
            >
              Add keyframe
            </button>
            <button
              disabled={selected === 0 || selected === track.keys.length - 1}
              onClick={() => {
                update({ keys: track.keys.filter((_, i) => i !== selected) });
                pick(0);
              }}
            >
              Remove keyframe
            </button>
            <button
              onClick={() => {
                save(tracks.filter((t) => t !== track));
                pick(0);
              }}
            >
              Remove track
            </button>
          </>
        )}
      </div>
      {track && pose && (
        <div className="vg-inspector">
          {(["start", "duration"] as const).map((k) => (
            <label key={k}>
              {k} (ms)
              <input
                type="number"
                min={k === "start" ? 0 : 1}
                max={30000}
                value={track[k]}
                onChange={(e) => {
                  const value = Math.min(
                    30000,
                    Math.max(k === "start" ? 0 : 1, +e.target.value),
                  );
                  update({ [k]: value });
                  scrub(
                    (k === "start" ? value : track.start) +
                      pose.offset * (k === "duration" ? value : track.duration),
                  );
                }}
              />
            </label>
          ))}
          <label>
            Easing
            <select
              value={track.easing}
              onChange={(e) =>
                update({ easing: e.target.value as MotionTrack["easing"] })
              }
            >
              {["ease-in", "ease-out", "ease-in-out", "linear"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {fields.map((k) => (
            <label key={k}>
              {k}
              <input
                type="number"
                step={k === "opacity" || k === "scale" ? 0.05 : 1}
                value={+pose[k].toFixed(3)}
                onChange={(e) => {
                  const v = +e.target.value;
                  update({
                    keys: track.keys.map((key, i) =>
                      i === selected
                        ? {
                            ...key,
                            [k]:
                              k === "opacity"
                                ? Math.min(1, Math.max(0, v))
                                : k === "scale"
                                  ? Math.max(0.01, v)
                                  : v,
                          }
                        : key,
                    ),
                  });
                  scrub(track.start + pose.offset * track.duration);
                }}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
