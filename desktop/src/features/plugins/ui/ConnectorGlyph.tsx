// FILE: ConnectorGlyph.tsx
// Purpose: A connector's vendor mark in its brand color, framed in the catalog tile; near-black
//   marks follow the text color instead of vanishing on a dark tile.
// Layer: Plugins UI components
// Exports: ConnectorGlyph, CONNECTOR_TILE_CLASS_NAME

import type { CSSProperties } from "react";
import atlassian from "../../../assets/connectors/atlassian.svg";
import cloudflare from "../../../assets/connectors/cloudflare.svg";
import convex from "../../../assets/connectors/convex.svg";
import huggingface from "../../../assets/connectors/huggingface.svg";
import linear from "../../../assets/connectors/linear.svg";
import modelcontextprotocol from "../../../assets/connectors/modelcontextprotocol.svg";
import neon from "../../../assets/connectors/neon.svg";
import netlify from "../../../assets/connectors/netlify.svg";
import notion from "../../../assets/connectors/notion.svg";
import posthog from "../../../assets/connectors/posthog.svg";
import prisma from "../../../assets/connectors/prisma.svg";
import railway from "../../../assets/connectors/railway.svg";
import sentry from "../../../assets/connectors/sentry.svg";
import slack from "../../../assets/connectors/slack.svg";
import stripe from "../../../assets/connectors/stripe.svg";
import supabase from "../../../assets/connectors/supabase.svg";
import todoist from "../../../assets/connectors/todoist.svg";
import vercel from "../../../assets/connectors/vercel.svg";

type Artwork = { src: string; monochrome?: boolean };

/** Keyed by catalog preset id; vendors without a mark fall back to the MCP mark. */
const CONNECTOR_ARTWORK: Record<string, Artwork> = {
  atlassian: { src: atlassian },
  cloudflare: { src: cloudflare },
  convex: { src: convex },
  huggingface: { src: huggingface },
  linear: { src: linear },
  neon: { src: neon },
  netlify: { src: netlify },
  notion: { src: notion, monochrome: true },
  posthog: { src: posthog, monochrome: true },
  prisma: { src: prisma, monochrome: true },
  railway: { src: railway, monochrome: true },
  sentry: { src: sentry, monochrome: true },
  slack: { src: slack },
  stripe: { src: stripe },
  supabase: { src: supabase },
  todoist: { src: todoist },
  vercel: { src: vercel, monochrome: true },
};

const MCP_ARTWORK: Artwork = {
  src: modelcontextprotocol,
  monochrome: true,
};

export const CONNECTOR_TILE_CLASS_NAME =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-[14px] border border-content/10 bg-background-base text-content";

// Quoted: Vite inlines small SVGs as data URIs that contain spaces.
function maskStyle(src: string): CSSProperties {
  return {
    maskImage: `url("${src}")`,
    maskPosition: "center",
    maskRepeat: "no-repeat",
    maskSize: "contain",
    WebkitMaskImage: `url("${src}")`,
    WebkitMaskPosition: "center",
    WebkitMaskRepeat: "no-repeat",
    WebkitMaskSize: "contain",
  };
}

export function ConnectorGlyph(props: {
  preset: string | null | undefined;
  className?: string | undefined;
}) {
  const key = props.preset ? CONNECTOR_ARTWORK[props.preset] : undefined;
  const artwork = key ?? MCP_ARTWORK;
  const glyph = artwork.monochrome ? (
    <span
      aria-hidden="true"
      data-connector-glyph={key ? props.preset : "modelcontextprotocol"}
      className="block size-5 bg-current"
      style={maskStyle(artwork.src)}
    />
  ) : (
    <img
      aria-hidden="true"
      data-connector-glyph={props.preset}
      src={artwork.src}
      alt=""
      draggable={false}
      className="block size-5 object-contain"
    />
  );
  return (
    <span aria-hidden="true" className={`${CONNECTOR_TILE_CLASS_NAME} ${props.className ?? ""}`}>
      {glyph}
    </span>
  );
}
