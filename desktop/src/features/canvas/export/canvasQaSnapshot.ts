// Automated design QA snapshot (browser side).
//
// Renders a frame off-screen and captures the measured layers the Rust
// `canvas::qa` module checks: layout boxes, the computed styles the checks
// read, text/accessibility metadata and whether an element clips its content.
// When axe-core is available it also runs over the frame DOM and returns its
// violations as `axe` entries.

import type { DesignFrame, DesignLayer } from "../model/types";
import {
  mountFrameOffscreen,
  waitForFrameReady,
} from "./canvasExport";
import type { CanvasAssetResolver } from "../ui/editor/canvasRenderer";

export const MAX_QA_LAYERS = 500;
export const MAX_QA_AXE_VIOLATIONS = 50;
export const MAX_QA_TEXT_CHARS = 400;

/** Computed styles the Rust QA checks read. */
export const QA_STYLE_PROPERTIES: readonly string[] = [
  "color",
  "background-color",
  "font-size",
  "font-weight",
  "opacity",
  "visibility",
  "display",
];

const INTERACTIVE_TAGS = new Set([
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
]);

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "option",
]);

export interface CanvasQaBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasQaLayer {
  id: string;
  tag: string;
  parent?: string;
  role?: string;
  text?: string;
  ariaLabel?: string;
  alt?: string;
  title?: string;
  focusable?: boolean;
  disabled?: boolean;
  tabIndex?: number;
  clipped?: boolean;
  rect: CanvasQaBox;
  styles: Record<string, string>;
}

export interface CanvasQaAxeViolation {
  rule: string;
  impact?: string;
  message?: string;
  layerId?: string;
}

export interface CanvasQaFrame {
  width: number;
  height: number;
  layers: CanvasQaLayer[];
  axe: CanvasQaAxeViolation[];
}

export interface CaptureQaOptions {
  resolveAsset?: CanvasAssetResolver;
  timeoutMs?: number;
  /** Set to false to skip the optional axe-core pass. */
  includeAxe?: boolean;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function nonEmpty(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function clampText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value.length > MAX_QA_TEXT_CHARS
    ? value.slice(0, MAX_QA_TEXT_CHARS)
    : value;
}

function readStyles(
  view: Window,
  element: Element,
): Record<string, string> {
  const computed = view.getComputedStyle(element);
  const styles: Record<string, string> = {};
  for (const property of QA_STYLE_PROPERTIES) {
    styles[property] = computed.getPropertyValue(property);
  }
  return styles;
}

function isClippingOverflow(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return (
    lower === "hidden" ||
    lower === "clip" ||
    lower === "auto" ||
    lower === "scroll"
  );
}

function elementClipsContent(view: Window, element: Element): boolean {
  const computed = view.getComputedStyle(element);
  const overflow = computed.getPropertyValue("overflow");
  const overflowX = computed.getPropertyValue("overflow-x");
  const overflowY = computed.getPropertyValue("overflow-y");
  const clipsX = isClippingOverflow(overflowX) || isClippingOverflow(overflow);
  const clipsY = isClippingOverflow(overflowY) || isClippingOverflow(overflow);
  if (!clipsX && !clipsY) return false;
  const scrollWidth = Number((element as HTMLElement).scrollWidth);
  const clientWidth = Number((element as HTMLElement).clientWidth);
  const scrollHeight = Number((element as HTMLElement).scrollHeight);
  const clientHeight = Number((element as HTMLElement).clientHeight);
  const horizontal =
    clipsX && Number.isFinite(scrollWidth) && Number.isFinite(clientWidth)
      ? scrollWidth > clientWidth + 1
      : false;
  const vertical =
    clipsY && Number.isFinite(scrollHeight) && Number.isFinite(clientHeight)
      ? scrollHeight > clientHeight + 1
      : false;
  return horizontal || vertical;
}

function layerRect(
  element: Element,
  frameRect: DOMRect,
): CanvasQaBox {
  const rect = element.getBoundingClientRect();
  return {
    x: round2(rect.left - frameRect.left),
    y: round2(rect.top - frameRect.top),
    width: round2(rect.width),
    height: round2(rect.height),
  };
}

function layerIdFromAxeTarget(target: unknown): string | undefined {
  if (!Array.isArray(target)) return undefined;
  const joined = target.map((part) => String(part)).join(" ");
  const match = joined.match(/data-vc-layer=["']?([^"'\]]+)/);
  return match?.[1];
}

async function collectAxeViolations(
  host: HTMLElement,
  timeoutMs: number,
): Promise<CanvasQaAxeViolation[]> {
  try {
    const module = await import("axe-core");
    const axe = (module as { default?: typeof import("axe-core") }).default ??
      (module as unknown as typeof import("axe-core"));
    const run = axe.run(host, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      },
      // Contrast is computed deterministically by the Rust QA checks; skip
      // axe's own contrast rule to avoid duplicate issues.
      rules: {
        "color-contrast": { enabled: false },
        "color-contrast-enhanced": { enabled: false },
      },
      resultTypes: ["violations"],
    });
    const results = await Promise.race([
      run,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    if (!results) return [];
    const violations: CanvasQaAxeViolation[] = [];
    for (const violation of results.violations) {
      if (violations.length >= MAX_QA_AXE_VIOLATIONS) break;
      const firstNode = violation.nodes?.[0];
      const layerId = layerIdFromAxeTarget(firstNode?.target);
      violations.push({
        rule: violation.id,
        impact: violation.impact ?? undefined,
        message: nonEmpty(violation.help) ?? nonEmpty(violation.description) ?? "",
        ...(layerId ? { layerId } : {}),
      });
    }
    return violations;
  } catch {
    // axe-core is optional; the deterministic checks still run without it.
    return [];
  }
}

/**
 * Captures a QA snapshot of `frame`. Never throws for missing browser APIs:
 * returns an empty layer list when the frame cannot be mounted.
 */
export async function captureCanvasQaFrame(
  frame: DesignFrame,
  options: CaptureQaOptions = {},
): Promise<CanvasQaFrame> {
  const empty: CanvasQaFrame = {
    width: Math.max(0, frame.width),
    height: Math.max(0, frame.height),
    layers: [],
    axe: [],
  };
  const mounted = mountFrameOffscreen(frame, {
    resolveAsset: options.resolveAsset,
  });
  if (!mounted || !mounted.frameElement) {
    mounted?.cleanup();
    return empty;
  }
  try {
    await waitForFrameReady(mounted.host, options.timeoutMs ?? 2_000);
    const frameElement = mounted.frameElement;
    const view = frameElement.ownerDocument.defaultView;
    if (!view) return empty;
    const frameRect = frameElement.getBoundingClientRect();
    const parentOf = new Map<string, string>();
    for (const node of frame.layers.nodes) {
      if (node.type !== "element") continue;
      for (const childId of node.children ?? []) {
        parentOf.set(childId, node.id);
      }
    }
    const layers: CanvasQaLayer[] = [];
    for (const node of frame.layers.nodes) {
      if (layers.length >= MAX_QA_LAYERS) break;
      const layer = qaLayerForNode(node, {
        frame,
        frameRect,
        view,
        mounted,
        parentOf,
      });
      if (layer) layers.push(layer);
    }
    const axe =
      options.includeAxe === false
        ? []
        : await collectAxeViolations(mounted.host, 3_000);
    return {
      width: Math.max(0, frame.width),
      height: Math.max(0, frame.height),
      layers,
      axe,
    };
  } catch {
    return empty;
  } finally {
    mounted.cleanup();
  }
}

interface QaLayerContext {
  frame: DesignFrame;
  frameRect: DOMRect;
  view: Window;
  mounted: NonNullable<ReturnType<typeof mountFrameOffscreen>>;
  parentOf: Map<string, string>;
}

function qaLayerForNode(
  node: DesignLayer,
  context: QaLayerContext,
): CanvasQaLayer | null {
  const { frame, frameRect, view, mounted, parentOf } = context;
  const parent = parentOf.get(node.id);
  if (node.type === "text") {
    const parentElement = mounted.renderer.elementForLayer(node.id);
    if (!parentElement) return null;
    const parentRect = layerRect(parentElement, frameRect);
    const text = clampText(node.text.trim());
    if (!text) return null;
    // Text layers reuse the parent's computed styles for contrast checks. The
    // rect is clamped to the frame so overflow is reported once, on the
    // element layer that owns the box.
    const rect: CanvasQaBox = {
      x: 0,
      y: 0,
      width: Math.max(0, Math.min(parentRect.width, Math.max(0, frame.width))),
      height: Math.max(0, Math.min(parentRect.height, Math.max(0, frame.height))),
    };
    return {
      id: node.id,
      tag: "span",
      ...(parent ? { parent } : {}),
      text,
      rect,
      styles: readStyles(view, parentElement),
    };
  }
  const element = mounted.renderer.elementForLayer(node.id);
  if (!element) return null;
  const tag = node.tag.toLowerCase();
  const role = nonEmpty(element.getAttribute("role"))?.toLowerCase();
  const interactive = INTERACTIVE_TAGS.has(tag) ||
    (role !== undefined && INTERACTIVE_ROLES.has(role));
  // Read focus state from the layer's declared attributes: the renderer makes
  // form controls inert (disabled + tabindex -1) so the editing surface never
  // steals focus, which says nothing about the design being inspected.
  const declared = node.attributes ?? {};
  const declaredAttribute = (name: string): string | undefined => {
    const key = Object.keys(declared).find(
      (candidate) => candidate.toLowerCase() === name,
    );
    return key === undefined ? undefined : declared[key];
  };
  const disabledAttr =
    (declaredAttribute("disabled") !== undefined &&
      declaredAttribute("disabled") !== "false") ||
    declaredAttribute("aria-disabled")?.toLowerCase() === "true";
  const rawTabIndex = declaredAttribute("tabindex");
  const parsedTabIndex =
    rawTabIndex !== undefined ? Number.parseInt(rawTabIndex, 10) : NaN;
  const tabIndex = Number.isFinite(parsedTabIndex) ? parsedTabIndex : undefined;
  const inputType = (declaredAttribute("type") ?? "text").toLowerCase();
  const naturallyFocusable =
    tag === "button" ||
    tag === "select" ||
    tag === "textarea" ||
    tag === "summary" ||
    (tag === "input" && inputType !== "hidden") ||
    (tag === "a" && Boolean(declaredAttribute("href")));
  const focusable =
    !disabledAttr &&
    (tabIndex !== undefined ? tabIndex >= 0 : naturallyFocusable);
  const text = interactive
    ? clampText(nonEmpty(element.textContent) ?? undefined)
    : undefined;
  return {
    id: node.id,
    tag,
    ...(parent ? { parent } : {}),
    ...(role ? { role } : {}),
    ...(text ? { text } : {}),
    ...(nonEmpty(element.getAttribute("aria-label"))
      ? { ariaLabel: nonEmpty(element.getAttribute("aria-label")) }
      : {}),
    ...(nonEmpty(element.getAttribute("alt"))
      ? { alt: nonEmpty(element.getAttribute("alt")) }
      : {}),
    ...(nonEmpty(element.getAttribute("title"))
      ? { title: nonEmpty(element.getAttribute("title")) }
      : {}),
    ...(focusable ? { focusable: true } : {}),
    ...(disabledAttr ? { disabled: true } : {}),
    ...(tabIndex !== undefined ? { tabIndex } : {}),
    ...(elementClipsContent(view, element) ? { clipped: true } : {}),
    rect: layerRect(element, frameRect),
    styles: readStyles(view, element),
  };
}
