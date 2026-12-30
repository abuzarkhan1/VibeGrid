import { useEffect, useRef } from "react";
import {
  ambientMotionActive,
  subscribeAmbientMotion,
} from "../../../shared/lib/ambientMotion";
import { startConnectionSignals } from "./connectionSignals";
import { useQuietSignature } from "./effects";
import antigravity from "./agents/antigravity.png";
import claude from "./agents/claude.svg";
import codex from "./agents/codex.svg";
import copilot from "./agents/copilot.svg";
import gemini from "./agents/gemini.png";
import opencode from "./agents/opencode.svg";
const HORIZON_GLYPHS = " .:+*xX08S#";

function AsciiHorizonCanvas({ className }: { readonly className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let frame = 0;
    let timer = 0;
    let visible = false;
    let w = 0;
    let h = 0;
    let time = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = rect.width;
      h = rect.height;
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(time);
    };

    const draw = (t: number) => {
      if (w <= 0 || h <= 0) return;
      ctx.clearRect(0, 0, w, h);

      const cellX = 15;
      const cellY = 18;
      const cols = Math.ceil(w / cellX) + 1;
      const rows = Math.ceil((h * 0.62) / cellY);

      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let r = 0; r < rows; r += 1) {
        const ny = r / Math.max(1, rows);
        const fadeY = Math.sin(ny * Math.PI);
        for (let c = 0; c < cols; c += 1) {
          const nx = c / Math.max(1, cols);
          const wave =
            Math.sin(nx * 6.5 + t * 0.42 + Math.cos(ny * 4.2)) * 0.5 +
            Math.cos(nx * 11.2 - ny * 5.8 - t * 0.28) * 0.32 +
            Math.sin((nx + ny) * 8.4 + t * 0.2) * 0.18;
          const intensity =
            Math.max(0, Math.min(1, (wave + 0.72) * 0.56)) * fadeY;
          if (intensity < 0.14) continue;
          const glyphIndex = Math.min(
            HORIZON_GLYPHS.length - 1,
            Math.floor(intensity * HORIZON_GLYPHS.length),
          );
          const ch = HORIZON_GLYPHS[glyphIndex];
          if (!ch || ch === " ") continue;
          ctx.fillStyle = `rgba(38, 118, 198, ${(intensity * 0.23).toFixed(3)})`;
          ctx.fillText(ch, c * cellX + cellX * 0.5, r * cellY + cellY * 0.5);
        }
      }
    };

    const tick = () => {
      frame = 0;
      if (!visible || !ambientMotionActive()) return;
      time += 0.09;
      draw(time);
      timer = window.setTimeout(schedule, 115);
    };
    const schedule = () => {
      frame = requestAnimationFrame(tick);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const sync = () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      if (visible && ambientMotionActive()) schedule();
    };
    const io = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      sync();
    });
    io.observe(canvas);
    const unsubAmbient = subscribeAmbientMotion(sync);

    return () => {
      unsubAmbient();
      ro.disconnect();
      io.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <canvas
      data-ink-field="ascii"
      ref={canvasRef}
      className={className}
      aria-hidden="true"
    />
  );
}

const AGENT_ROUTES = [
  "M0 60H147Q180 60 180 93V121Q180 154 213 154H226Q260 154 260 188V340",
  "M0 190H62Q95 190 95 223V241Q95 274 128 274H227Q260 274 260 307",
];

function AgentBranches({ right = false }: { right?: boolean }) {
  const agents = right
    ? [codex, opencode, antigravity]
    : [claude, copilot, gemini];
  return (
    <div className={right ? "vg-site-right" : "vg-site-left"}>
      <svg
        viewBox="0 0 320 340"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        {AGENT_ROUTES.map((route) => (
          <g key={route}>
            <path d={route} />
            <path className="vg-connection-pulse" d={route} pathLength="100" />
          </g>
        ))}
        <path
          d="M95 242V142Q95 108 61 108H0M180 274V340"
          strokeDasharray="4 5"
        />
        {[
          [44, 60],
          [180, 118],
          [95, 235],
          [260, 220],
          [180, 274],
        ].map(([cx, cy]) => (
          <circle key={cy} cx={cx} cy={cy} r="5" fill="white" />
        ))}
      </svg>
      {agents.map((src) => (
        <span key={src}>
          <img src={src} alt="" width="32" height="32" />
        </span>
      ))}
    </div>
  );
}

export function WebsiteHorizon() {
  const quiet = useQuietSignature();
  const connections = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!quiet && connections.current)
      return startConnectionSignals(connections.current);
  }, [quiet]);
  return (
    <div className="vg-site-sky" aria-hidden="true">
      {!quiet && <AsciiHorizonCanvas className="vg-site-ascii" />}
      <div ref={connections} className="vg-site-connections">
        <AgentBranches />
        <AgentBranches right />
      </div>
    </div>
  );
}
