import type { ReactNode } from "react";
import claude from "../../../assets/providers/claude.svg";
import kimi from "../../../assets/providers/kimi.svg";
import commandcode from "../../../assets/providers/commandcode.svg";
import minimax from "../../../assets/providers/minimax.svg";
import alysis from "../../../assets/providers/alysis.svg";
import stepcode from "../../../assets/providers/stepcode.svg";
import codebuddy from "../../../assets/providers/codebuddy.svg";
import codex from "../../../assets/providers/codex.svg";
import cursor from "../../../assets/providers/cursor.svg";
import devin from "../../../assets/providers/devin.svg";
import fx from "../../../assets/providers/fx.svg";
import grok from "../../../assets/providers/grok.svg";
import hermes from "../../../assets/providers/hermes.svg";
import omp from "../../../assets/providers/omp.svg";
import opencode from "../../../assets/providers/opencode.svg";
import pi from "../../../assets/providers/pi.svg";
import antigravity from "../../../assets/providers/antigravity.svg";
import type { HarnessId } from "../model/session";

export const HARNESS_ICONS: Record<HarnessId, string> = {
  claude,
  codex,
  cursor,
  grok,
  opencode,
  pi,
  omp,
  fx,
  hermes,
  antigravity,
  devin,
  kimi,
  commandcode,
  minimax,
  alysis,
  stepcode,
  codebuddy,
};

export const MONOCHROME_HARNESSES = new Set<HarnessId>([
  "cursor",
  "grok",
  "opencode",
  "pi",
  "fx",
  "hermes",
  "devin",
  "alysis",
  "stepcode",
]);

function MonoIcon({
  className,
  children,
  viewBox = "-4 -4 37 37",
}: {
  className: string;
  children: ReactNode;
  viewBox?: string;
}) {
  return (
    <svg
      viewBox={viewBox}
      fill="currentColor"
      aria-hidden
      className={`block ${className}`}
    >
      {children}
    </svg>
  );
}

export function HarnessIcon({
  harness,
  className = "size-3.5",
}: {
  harness: HarnessId;
  className?: string;
}) {
  if (harness === "cursor") {
    return (
      <MonoIcon className={className}>
        <path
          fillRule="evenodd"
          d="M26.5001 6.86227L15.0931 0.161574C14.913 0.055725 14.7086 0 14.5006 0C14.2926 0 14.0882 0.055725 13.908 0.161574L2.49755 6.86227C2.34639 6.95136 2.22087 7.07929 2.13356 7.23325C2.04624 7.38722 2.00018 7.56182 2 7.73958V21.257C2 21.6195 2.19 21.9542 2.49874 22.1355L13.9069 28.8386C14.0871 28.9443 14.2914 29 14.4994 29C14.7074 29 14.9118 28.9443 15.092 28.8386L26.5013 22.1355C26.6528 22.0465 26.7787 21.9184 26.8662 21.7642C26.9538 21.61 26.9999 21.4351 27 21.257V7.74079C26.9997 7.56291 26.9535 7.38823 26.8659 7.23426C26.7784 7.08028 26.6526 6.95242 26.5013 6.86348L26.5001 6.86227ZM25.784 8.28337L14.7702 27.6954C14.6953 27.826 14.4994 27.7728 14.4994 27.6217V14.9104C14.4992 14.7854 14.4667 14.6627 14.4053 14.5545C14.3438 14.4464 14.2554 14.3565 14.1491 14.2941L3.33116 7.93776C3.2041 7.86284 3.25635 7.66224 3.40479 7.66224H25.4325C25.746 7.66224 25.9408 8.00785 25.784 8.28337Z"
        />
      </MonoIcon>
    );
  }
  if (harness === "fx") {
    return (
      <MonoIcon className={className}>
        <path d="M13.3315 0C14.3158 0 15.4694 0.264398 16.1485 0.571621L16.5318 0.746645L15.5996 3.46883L15.1531 3.30498C14.6358 3.11319 14.0851 2.94189 13.4432 2.94189C12.7901 2.94189 12.3826 3.0834 12.0644 3.41111C11.7202 3.76674 11.4225 4.40167 11.162 5.54119L10.9592 6.48892H14.0348L17.5254 6.50754H17.5738L17.6017 6.54851L20.9527 11.4752L24.2814 6.50754H28.7711L23.3399 14.2887L29 22.2969H24.7633L24.7354 22.2597L13.9362 7.53721L13.6032 9.19807H10.388L7.34024 23.686C7.01277 25.2686 6.50295 26.5962 5.68241 27.5328C4.84326 28.4898 3.71384 29 2.25138 29C1.47735 29 0.83915 28.8808 0.310727 28.6946L0 28.5848V25.5423L0.1228 25.5833L0.612151 25.7472C1.10522 25.911 1.52015 26.0302 2.0281 26.0302C2.28673 26.0302 2.50443 25.9799 2.69607 25.8775C2.88772 25.7751 3.0589 25.6205 3.21519 25.4046C3.54639 24.9484 3.8106 24.2297 4.03015 23.213L6.98114 9.19807H4.3967L4.74836 7.34356L4.80046 7.32681L7.55049 6.41817L7.79796 5.33265C8.23893 3.39063 8.84364 2.03698 9.7628 1.17676C10.6987 0.299775 11.8877 0 13.3315 0ZM20.0484 18.4483L17.4584 22.39H12.7082L17.6315 15.2718L20.0484 18.4483Z" />
      </MonoIcon>
    );
  }
  if (harness === "hermes" || harness === "devin") {
    const mark = HARNESS_ICONS[harness];
    return (
      <span
        aria-hidden
        className={`inline-flex items-center justify-center ${className}`}
      >
        <span
          className={`block ${harness === "hermes" ? "size-[72%]" : "size-[88%]"} bg-current`}
          style={{
            // EXTERNAL(Vite): Vite inlines small SVG imports as unescaped data URIs that can
            // contain spaces, which break CSS `maskImage: url(...)` unless the URL is quoted.
            maskImage: `url("${mark}")`,
            maskPosition: "center",
            maskRepeat: "no-repeat",
            maskSize: "contain",
            WebkitMaskImage: `url("${mark}")`,
            WebkitMaskPosition: "center",
            WebkitMaskRepeat: "no-repeat",
            WebkitMaskSize: "contain",
          }}
        />
      </span>
    );
  }
  if (harness === "grok") {
    return (
      <MonoIcon className={className} viewBox="0 0 35 33">
        <path d="M13.2371 21.0407L24.3186 12.8506C24.8619 12.4491 25.6384 12.6057 25.8973 13.2294C27.2597 16.5185 26.651 20.4712 23.9403 23.1851C21.2297 25.8989 17.4581 26.4941 14.0108 25.1386L10.2449 26.8843C15.6463 30.5806 22.2053 29.6665 26.304 25.5601C29.5551 22.3051 30.562 17.8683 29.6205 13.8673L29.629 13.8758C28.2637 7.99809 29.9647 5.64871 33.449 0.844576C33.5314 0.730667 33.6139 0.616757 33.6964 0.5L29.1113 5.09055V5.07631L13.2343 21.0436" />
        <path d="M10.9503 23.0313C7.07343 19.3235 7.74185 13.5853 11.0498 10.2763C13.4959 7.82722 17.5036 6.82767 21.0021 8.2971L24.7595 6.55998C24.0826 6.07017 23.215 5.54334 22.2195 5.17313C17.7198 3.31926 12.3326 4.24192 8.67479 7.90126C5.15635 11.4239 4.0499 16.8403 5.94992 21.4622C7.36924 24.9165 5.04257 27.3598 2.69884 29.826C1.86829 30.7002 1.0349 31.5745 0.36364 32.5L10.9474 23.0341" />
      </MonoIcon>
    );
  }
  if (harness === "opencode") {
    return (
      <MonoIcon className={className}>
        <path
          fillRule="evenodd"
          d="M20.4 5.8H8.8V23.2H20.4V5.8ZM26.2 29H3V0H26.2V29Z"
        />
      </MonoIcon>
    );
  }
  if (harness === "stepcode") {
    return (
      <MonoIcon className={className} viewBox="-2 -2 28 28">
        <path
          fillRule="evenodd"
          d="M12 0C5.372 0 0 5.372 0 12s5.372 12 12 12 12-5.372 12-12S18.628 0 12 0zM8.762 19.614H4.376v-4.386h4.386v4.386zm5.423 0H9.798v-4.386h4.387v4.386zm0-5.42H9.798V9.81h4.387v4.386zm0-5.418H9.798V4.39h4.387v4.386zm5.422-.004h-4.386V4.386h4.386v4.386z"
        />
      </MonoIcon>
    );
  }
  if (harness === "alysis") {
    return (
      <MonoIcon className={className} viewBox="0 0 24 24">
        <path
          fillRule="evenodd"
          d="M10.97 1.02L11.46 1.95L11.51 2.15L12.08 3.28L12.17 3.38L12.33 3.79L12.64 4.26L13.87 6.62L13.96 6.97L13.97 7.23L13.92 7.54L13.79 7.84L13.62 8.10L13.59 8.13L13.54 8.10L11.90 5.03L11.57 4.82L11.18 4.81L10.87 4.96L10.72 5.13L10.63 5.33L10.60 5.59L12.28 8.77L12.26 8.81L12.10 8.82L11.79 8.78L11.49 8.67L11.23 8.53L10.97 8.31L10.75 8L9.57 5.79L9.16 4.87L9.03 4.77L1.02 20.97L0.25 22.56L0.24 22.67L1.28 22.70L6.87 22.69L8.67 18.74L14.62 18.73L14.94 18.77L16.81 22.87L16.92 22.95L23.54 22.84L23.46 22.62L23.26 22.31L20.48 16.67L20.36 16.53L9.63 16.51L9.73 16.21L10.45 14.62L10.51 14.56L14.10 14.55L14.13 14.51L13.62 13.49L13.62 13.38L12.36 11.03L12.24 10.72L12.20 10.36L12.24 10.05L12.39 9.64L12.56 9.39L12.64 9.44L13.37 10.87L14.32 12.56L14.56 12.73L14.92 12.78L15.28 12.63L15.52 12.36L15.58 12L15.51 11.74L14.29 9.54L13.88 8.77L13.90 8.71L14.26 8.71L14.72 8.85L15.08 9.08L15.31 9.33L16.42 11.38L17.41 13.44L17.87 14.15L18.03 14.51L18.10 14.55L18.56 14.55L19.33 14.55L19.38 14.51L12.77 1.06L12.67 1ZM12.07 6.56L12.29 6.62L12.47 6.82L14.36 10.38L14.46 10.62L14.45 10.72L14.38 10.87L14.26 10.98L14.05 11.03L13.77 10.87L11.78 7.13L11.73 6.92L11.79 6.73L11.91 6.62ZM9.28 8.82L9.69 8.79L10.10 8.85L10.41 8.96L10.80 9.23L11.08 9.54L11.24 9.85L11.35 10.26L11.35 10.72L11.23 11.11L10.21 13L10.01 13.28L9.85 13.44L9.49 13.66L9.18 13.76L8.77 13.79L8.70 13.74L8.85 13.44L10.34 10.72L10.38 10.46L10.33 10.26L10.11 9.95L9.90 9.82L9.54 9.78L9.23 9.88L9.08 10.02L7.38 13.11L7.23 12.92L7.12 12.67L7.04 12.36L7.03 12L7.13 11.59L8.29 9.44L8.72 9.05L8.97 8.91ZM8.68 11.59L8.87 11.54L9.08 11.61L9.21 11.79L9.21 12.05L7.46 15.38L7.49 15.42L7.74 15.36L7.97 15.18L8.34 14.46L8.46 14.34L8.67 14.72L8.79 15.23L8.75 15.69L8.63 16.05L8.36 16.48L7.85 16.90L7.49 17.04L7.23 17.09L6.56 17.05L5.50 19.08L5.28 19.22L5.03 19.19L4.85 18.97L4.85 18.72L5.88 16.72L5.52 16.26L5.33 15.74L5.32 15.18L5.47 14.67L5.79 14.21L6.15 13.91L6.56 13.73L6.92 13.66L7.08 13.68L7.08 13.74L6.76 14.36L6.69 14.62L6.69 15.03L6.72 15.09L6.77 15.06L8.41 11.95L8.60 11.64ZM4.91 16.92L5.23 16.89L5.39 16.92L3.83 19.90L3.75 20.15L3.78 20.46L3.93 20.72L4.21 20.92L4.62 20.97L4.97 20.81L5.15 20.56L6.64 17.64L6.72 17.61L6.93 17.95L7.04 18.31L7.06 18.72L7 19.08L5.87 21.33L5.79 21.41L2.10 21.36L2.07 21.28L2.23 20.92L2.59 20.21L2.74 20L2.79 19.79L3.92 17.59L4.13 17.33L4.41 17.12ZM17.81 17.13L18.21 17.09L18.67 17.15L19.13 17.37L19.44 17.64L19.55 17.79L19.92 18.62L20.39 19.44L21.44 21.65L18.36 21.77L17.89 21.74L17.67 21.44L16.60 19.44L16.49 19.18L16.45 18.82L16.55 18.26L16.66 18L16.86 17.69L17.08 17.48L17.33 17.31ZM18.26 18.08L18.23 18.15L18.68 18.92L18.78 19.18L18.74 19.38L18.67 19.47L18.41 19.59L18.26 19.57L18.13 19.49L17.54 18.45L17.47 18.51L17.43 18.72L17.46 18.97L18.60 21.08L18.92 21.29L19.18 21.32L19.38 21.28L19.75 21.03L19.87 20.72L19.86 20.46L18.71 18.31L18.51 18.14Z"
        />
      </MonoIcon>
    );
  }
  if (harness === "pi") {
    return (
      <MonoIcon className={className}>
        <path
          fillRule="evenodd"
          d="M1 1H22V14.4997H14.9998V21.2499H8.0002V28H1V1ZM8.0002 7.75014V14.4997H14.9998V7.75014H8.0002Z"
        />
        <path d="M22 15H28V28H22V15Z" />
      </MonoIcon>
    );
  }
  return (
    <img
      src={HARNESS_ICONS[harness]}
      alt=""
      draggable={false}
      className={`block object-contain ${className}`}
    />
  );
}
