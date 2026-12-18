// Style inspector for the Design Canvas editor. Edits the selected element
// layers (text layers resolve to their parent element) or the active frame's
// root style, with numeric scrubbing/arithmetic, mixed-value handling, a
// perceptual color picker, range-aware rich text fields and selection colors.

import { useMemo } from "react";
import { RefreshCw } from "../../../shared/ui/icons";
import {
  DEFAULT_FONT_CATALOG,
  fontStackFor,
  importedFontFamilies,
  isFontFamilyAvailable,
  primaryFontFamily,
} from "../model/canvasAssets";
import type { CanvasCodeFormat } from "../model/canvasCode";
import type {
  RichTextFormatKey,
  RichTextRangeState,
  RichTextStylePatch,
} from "../model/canvasRichText";
import type { CanvasSelection } from "../model/canvasSelection";
import type {
  CanvasFontCatalogEntry,
  CanvasPage,
  CanvasVariable,
  CanvasWork,
  DesignFrame,
} from "../model/types";
import {
  CANVAS_PAGE_ICON_OPTIONS,
  CanvasPageGlyph,
  isKnownPageIcon,
} from "../ui/canvasPageIcons";
import { FillSection } from "./FillSection";
import type { OverlayLayerRect } from "../ui/editor/CanvasOverlay";
import { CanvasVariablesSection } from "./CanvasVariablesSection";
import {
  CheckboxField,
  ColorField,
  InspectorRow,
  InspectorSection,
  MiniButton,
  NumericField,
  SelectField,
  TextField,
} from "./inspectorFields";
import {
  ALIGN_ITEMS_OPTIONS,
  BLEND_MODE_OPTIONS,
  DISPLAY_OPTIONS,
  FLEX_DIRECTION_OPTIONS,
  FLEX_WRAP_OPTIONS,
  FONT_WEIGHT_OPTIONS,
  JUSTIFY_CONTENT_OPTIONS,
  POSITION_OPTIONS,
  TEXT_ALIGN_OPTIONS,
  alignmentChanges,
  distributionChanges,
  type AlignEdge,
} from "./layoutActions";
import {
  aggregateValues,
  boxSideChanges,
  expandBoxShorthand,
  insetExpansion,
  parseCssNumber,
  parsePinNumber,
  pinGeometry,
  pinPatch,
  pinnedPositionPatch,
  type AggregatedValue,
  type BoxSide,
  type Pin,
  type PinAxis,
} from "./inspectorValues";
import {
  parseInlineStyle,
  rotationFromStyle,
  rotationStyleChanges,
  serializeInlineStyle,
} from "../model/canvasGestures";
import {
  collectSelectionColors,
  inspectorTargets,
  parentLayerId,
  targetHasText,
  type InspectorTarget,
} from "./inspectorTargets";
import { formatHex, parseColor } from "./inspectorColor";
import { layerLabel } from "../model/canvasSelection";

export interface CanvasInspectorRichText {
  /** True while an inline text edit session is active. */
  active: boolean;
  /** Formatting state of the selected range (null when the caret is collapsed). */
  range: RichTextRangeState | null;
  /** Applies style fields to the selected range (or the pending insertion format). */
  apply(styles: RichTextStylePatch): void;
  /** Toggles bold/italic/underline/strike on the selection. */
  toggle(format: RichTextFormatKey): void;
}

export interface CanvasInspectorProps {
  work: CanvasWork;
  frame: DesignFrame | null;
  selection: CanvasSelection;
  readOnly?: boolean;
  layerRects?: readonly OverlayLayerRect[];
  fontCatalog: readonly CanvasFontCatalogEntry[];
  richText?: CanvasInspectorRichText | null;
  onApplyStyles(
    changesByLayer: Map<string, Record<string, string | null>>,
    label: string,
  ): void;
  onApplyFrameStyles(
    changes: Record<string, string | null>,
    label: string,
  ): void;
  onAddFont?(): void;
  onOpenExport?(): void;
  onCopyPng?(): void;
  onCopyCode?(format: CanvasCodeFormat): void;
  canExport?: boolean;
  onSetVariables?(variables: CanvasVariable[]): void;
  /** Active page; drives the Page section shown when nothing is selected. */
  page?: CanvasPage | null;
  onSetPageColor?(color: string | null): void;
  onSetPageIcon?(icon: string | null): void;
}

const DECORATION_OPTIONS = [
  "none",
  "underline",
  "line-through",
  "overline",
  "underline line-through",
] as const;

const OUTLINE_STYLE_OPTIONS = [
  "none",
  "solid",
  "dashed",
  "dotted",
  "double",
] as const;

const SIZE_MODE_OPTIONS = ["fixed", "fit", "fill", "relative"] as const;

const PIN_X_OPTIONS = [
  { value: "start", label: "Left" },
  { value: "end", label: "Right" },
  { value: "stretch", label: "Left and right" },
  { value: "center", label: "Centre" },
] as const;

const PIN_Y_OPTIONS = [
  { value: "start", label: "Top" },
  { value: "end", label: "Bottom" },
  { value: "stretch", label: "Top and bottom" },
  { value: "center", label: "Centre" },
] as const;

const OVERFLOW_OPTIONS = [
  "visible",
  "hidden",
  "clip",
  "auto",
  "scroll",
] as const;

const CASE_OPTIONS = [
  { value: "none", label: "As typed", glyph: "–" },
  { value: "uppercase", label: "Uppercase", glyph: "AA" },
  { value: "lowercase", label: "Lowercase", glyph: "aa" },
  { value: "capitalize", label: "Title case", glyph: "Aa" },
] as const;

const TEXT_WRAP_OPTIONS = [
  { value: "none", label: "No wrapping" },
  { value: "normal", label: "Normal" },
  { value: "pretty", label: "Pretty" },
  { value: "balance", label: "Balanced" },
] as const;

const STROKE_PLACEMENT_OPTIONS = [
  { value: "above", label: "Over fill" },
  { value: "below", label: "Under fill" },
] as const;

/** Inline style properties with dedicated inspector controls. */
const HANDLED_STYLE_PROPERTIES = new Set([
  "position",
  "inset",
  "display",
  "left",
  "top",
  "right",
  "bottom",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "rotate",
  "transform",
  "overflow",
  "overflow-x",
  "overflow-y",
  "flex",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "flex-direction",
  "flex-wrap",
  "align-items",
  "justify-content",
  "gap",
  "row-gap",
  "column-gap",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "border-radius",
  "opacity",
  "mix-blend-mode",
  "background-blend-mode",
  "background-color",
  "background-image",
  "text-transform",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-wrap",
  "text-wrap-mode",
  "text-wrap-style",
  "white-space",
  "vertical-align",
  "text-overflow",
  "line-clamp",
  "-webkit-line-clamp",
  "-webkit-box-orient",
  "word-break",
  "color",
  "text-decoration-line",
  "text-decoration-color",
  "text-underline-offset",
  "outline-width",
  "outline-style",
  "outline-color",
  "outline-offset",
  "-webkit-text-stroke-width",
  "-webkit-text-stroke-color",
  "paint-order",
  "border-width",
  "border-style",
  "border-color",
  "box-shadow",
  "filter",
  "backdrop-filter",
]);

function parsePercentText(value: string): number | null {
  const match = /^\s*(-?(?:\d+\.?\d*|\.\d+))%\s*$/.exec(value);
  return match ? Number(match[1]) : null;
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

function textWrapOf(whiteSpace: AggregatedValue, textWrap: AggregatedValue): AggregatedValue {
  if (whiteSpace.kind === "mixed" || textWrap.kind === "mixed") {
    return { kind: "mixed" };
  }
  const wrap = textWrap.kind === "single" ? textWrap.value.trim().toLowerCase() : "";
  if (wrap === "nowrap") return { kind: "single", value: "none" };
  if (wrap === "pretty" || wrap === "balance") return { kind: "single", value: wrap };
  const space = whiteSpace.kind === "single" ? whiteSpace.value.trim().toLowerCase() : "";
  if (space === "nowrap" || space === "pre") return { kind: "single", value: "none" };
  return { kind: "single", value: "normal" };
}

function readTruncation(
  lineClamp: AggregatedValue,
  textOverflow: AggregatedValue,
): number | null {
  if (lineClamp.kind === "single") {
    const lines = Number(lineClamp.value.trim());
    if (Number.isInteger(lines) && lines > 0) return lines;
  }
  if (textOverflow.kind === "single" && textOverflow.value.trim() === "ellipsis") {
    return 1;
  }
  return null;
}

function truncationChanges(lines: number | null): Record<string, string | null> {
  if (lines === null) {
    return {
      display: null,
      "-webkit-box-orient": null,
      "-webkit-line-clamp": null,
      "line-clamp": null,
      "text-overflow": null,
      overflow: null,
    };
  }
  return {
    display: "-webkit-box",
    "-webkit-box-orient": "vertical",
    "-webkit-line-clamp": String(Math.max(1, Math.round(lines))),
    overflow: "hidden",
    "text-overflow": "ellipsis",
  };
}

const VERTICAL_ALIGN_OPTIONS = [
  "baseline",
  "top",
  "middle",
  "bottom",
  "text-top",
  "text-bottom",
] as const;

const BORDER_STYLE_OPTIONS = [
  "none",
  "solid",
  "dashed",
  "dotted",
  "double",
  "groove",
  "ridge",
  "inset",
  "outset",
] as const;

const SHADOW_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "Soft", value: "0 2px 6px rgba(0, 0, 0, 0.18)" },
  { label: "Medium", value: "0 6px 16px rgba(0, 0, 0, 0.24)" },
  { label: "Strong", value: "0 12px 32px rgba(0, 0, 0, 0.32)" },
];

const INNER_SHADOW_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "Soft", value: "inset 0 2px 6px rgba(0, 0, 0, 0.25)" },
  { label: "Strong", value: "inset 0 4px 14px rgba(0, 0, 0, 0.4)" },
];

const BOX_SIDES: ReadonlyArray<{ side: BoxSide; label: string }> = [
  { side: "top", label: "T" },
  { side: "right", label: "R" },
  { side: "bottom", label: "B" },
  { side: "left", label: "L" },
];

const ALIGN_BUTTONS: ReadonlyArray<{ edge: AlignEdge; label: string; glyph: string }> = [
  { edge: "left", label: "Align left", glyph: "L" },
  { edge: "hcenter", label: "Align horizontal centers", glyph: "C" },
  { edge: "right", label: "Align right", glyph: "R" },
  { edge: "top", label: "Align top", glyph: "T" },
  { edge: "vcenter", label: "Align vertical centers", glyph: "M" },
  { edge: "bottom", label: "Align bottom", glyph: "B" },
];

const FORMAT_BUTTONS: ReadonlyArray<{
  key: RichTextFormatKey;
  label: string;
  title: string;
  glyph: string;
}> = [
  { key: "bold", label: "Bold", title: "Bold (Mod+B)", glyph: "B" },
  { key: "italic", label: "Italic", title: "Italic (Mod+I)", glyph: "I" },
  { key: "underline", label: "Underline", title: "Underline (Mod+U)", glyph: "U" },
  { key: "strike", label: "Strikethrough", title: "Strikethrough (Mod+Shift+X)", glyph: "S" },
];

export function CanvasInspector({
  work,
  frame,
  selection,
  readOnly = false,
  layerRects,
  fontCatalog,
  richText,
  onApplyStyles,
  onApplyFrameStyles,
  onAddFont,
  onOpenExport,
  onCopyPng,
  onCopyCode,
  canExport = false,
  onSetVariables,
  page,
  onSetPageColor,
  onSetPageIcon,
}: CanvasInspectorProps) {
  const targets = useMemo(
    () => inspectorTargets(frame, selection),
    [frame, selection],
  );
  const frameMode = targets.length > 0 && targets[0].kind === "frame";
  const layerMode = targets.length > 0 && !frameMode;
  const targetLayers = useMemo(
    () => targets.flatMap((target) => (target.layer ? [target.layer] : [])),
    [targets],
  );

  const read = (property: string): AggregatedValue =>
    aggregateValues(targets.map((target) => target.style[property]));

  const commit = (
    changes: Record<string, string | null>,
    label: string,
  ): void => {
    if (readOnly || targets.length === 0) return;
    if (frameMode) {
      onApplyFrameStyles(changes, label);
      return;
    }
    const map = new Map<string, Record<string, string | null>>();
    for (const target of targets) map.set(target.id, changes);
    onApplyStyles(map, label);
  };

  const setProp = (
    property: string,
    value: string | null,
    label = "Edit style",
  ): void => {
    commit({ [property]: value }, label);
  };

  // Rotation is stored either as a `rotate` declaration or inside `transform`;
  // read and write whichever the layer already uses.
  const rotationValue: AggregatedValue = aggregateValues(
    targets.map(
      (target) => `${rotationFromStyle(serializeInlineStyle(target.style))}deg`,
    ),
  );

  const setRotation = (value: string | null): void => {
    if (readOnly || targets.length === 0) return;
    const degrees = value === null ? 0 : parseCssNumber(value)?.value ?? null;
    if (degrees === null || !Number.isFinite(degrees)) return;
    const map = new Map<string, Record<string, string | null>>();
    for (const target of targets) {
      map.set(
        target.id,
        rotationStyleChanges(serializeInlineStyle(target.style), degrees),
      );
    }
    if (frameMode) onApplyFrameStyles(map.get(targets[0].id)!, "Rotate");
    else onApplyStyles(map, "Rotate layer");
  };

  const setBoxSide = (
    property: "padding" | "margin",
    side: BoxSide,
    value: string | null,
  ): void => {    if (readOnly || targets.length === 0) return;
    const map = new Map<string, Record<string, string | null>>();
    for (const target of targets) {
      map.set(target.id, boxSideChanges(target.style, property, side, value));
    }
    if (frameMode) onApplyFrameStyles(map.get(targets[0].id)!, `Edit ${property}`);
    else onApplyStyles(map, `Edit ${property}`);
  };

  const boxValue = (
    property: "padding" | "margin",
    side: BoxSide,
  ): AggregatedValue =>
    aggregateValues(
      targets.map(
        (target) =>
          target.style[`${property}-${side}`] ??
          expandBoxShorthand(target.style[property])[side],
      ),
    );

  // Constraints of absolutely positioned layers: the container is the nearest
  // positioned ancestor (or the frame root) and the measured rects come from
  // the editor overlay. Pins are read and written per target so mixed
  // selections keep each layer where it is.
  const layerRectList = layerRects ?? [];
  const rectForLayer = (layerId: string) =>
    frame
      ? layerRectList.find(
          (entry) => entry.frameId === frame.id && entry.layerId === layerId,
        )
      : undefined;

  const pinGeometryFor = (target: InspectorTarget, axis: PinAxis) => {
    const frameSize = frame ? (axis === "x" ? frame.width : frame.height) : 0;
    let container = frameSize;
    let offset = 0;
    const layer = target.layer;
    if (frame && layer) {
      let currentId = parentLayerId(frame, layer.id);
      const seen = new Set<string>();
      while (currentId && !seen.has(currentId)) {
        seen.add(currentId);
        const parent = frame.layers.nodes.find((node) => node.id === currentId);
        if (!parent || parent.type !== "element") break;
        const parentStyle = parseInlineStyle(parent.attributes?.style);
        const position = (parentStyle.position ?? "").trim().toLowerCase();
        const positioned =
          position === "absolute" ||
          position === "relative" ||
          position === "sticky" ||
          position === "fixed";
        if (positioned) {
          const sizeValue = parsePinNumber(
            parentStyle[axis === "x" ? "width" : "height"],
            frameSize,
          );
          if (sizeValue !== null) container = sizeValue;
          const offsetValue = parsePinNumber(
            parentStyle[axis === "x" ? "left" : "top"],
            frameSize,
          );
          if (offsetValue !== null) offset += offsetValue;
          break;
        }
        currentId = parentLayerId(frame, currentId);
      }
    }
    const rect = layer ? rectForLayer(layer.id) : undefined;
    const measured = rect
      ? {
          start:
            axis === "x"
              ? rect.rect.x - (frame?.x ?? 0) - offset
              : rect.rect.y - (frame?.y ?? 0) - offset,
          size: axis === "x" ? rect.rect.width : rect.rect.height,
        }
      : undefined;
    return {
      ...pinGeometry({ axis, style: target.style, container, measured }),
      measuredStart: measured?.start,
    };
  };

  const isAbsoluteTarget = (target: InspectorTarget): boolean => {
    const position = (target.style.position ?? "").trim().toLowerCase();
    return position === "absolute" || position === "fixed";
  };
  const absoluteStates = targets.map(isAbsoluteTarget);
  const absoluteMode =
    layerMode && absoluteStates.length > 0 && absoluteStates.every(Boolean);
  const absoluteMixed = absoluteStates.some(Boolean) && !absoluteMode;

  const pinValue = (axis: PinAxis): AggregatedValue =>
    aggregateValues(targets.map((target) => pinGeometryFor(target, axis).pin));

  const positionValue = (axis: PinAxis): AggregatedValue =>
    absoluteMode
      ? aggregateValues(
          targets.map((target) => {
            const geometry = pinGeometryFor(target, axis);
            return `${Math.round(geometry.start * 100) / 100}px`;
          }),
        )
      : read(axis === "x" ? "left" : "top");

  const setPin = (axis: PinAxis, value: string | null): void => {
    if (readOnly || !value || targets.length === 0) return;
    const pin = value as Pin;
    const map = new Map<string, Record<string, string | null>>();
    for (const target of targets) {
      const geometry = pinGeometryFor(target, axis);
      map.set(target.id, {
        ...insetExpansion(target.style),
        ...pinPatch({
          axis,
          pin,
          current: geometry.pin,
          start: geometry.start,
          end: geometry.end,
          size: geometry.size,
          container: geometry.container,
        }),
      });
    }
    onApplyStyles(map, "Edit constraint");
  };

  const setPosition = (axis: PinAxis, value: string | null): void => {
    if (readOnly || targets.length === 0) return;
    const startProp = axis === "x" ? "left" : "top";
    if (!absoluteMode) {
      setProp(startProp, value, "Edit position");
      return;
    }
    const parsed = value === null ? null : parseCssNumber(value);
    const map = new Map<string, Record<string, string | null>>();
    for (const target of targets) {
      const base = insetExpansion(target.style);
      if (value === null) {
        map.set(target.id, { ...base, [startProp]: null });
        continue;
      }
      if (parsed && (parsed.unit === "" || parsed.unit === "px")) {
        const geometry = pinGeometryFor(target, axis);
        map.set(target.id, {
          ...base,
          ...pinnedPositionPatch({
            axis,
            pin: geometry.pin,
            start: geometry.start,
            end: geometry.end,
            container: geometry.container,
            next: parsed.value,
          }),
        });
      } else {
        map.set(target.id, { ...base, [startProp]: value });
      }
    }
    onApplyStyles(map, "Edit position");
  };

  const setAbsolute = (checked: boolean): void => {
    if (readOnly || targets.length === 0) return;
    const map = new Map<string, Record<string, string | null>>();
    for (const target of targets) {
      if (checked) {
        const rect = target.layer ? rectForLayer(target.layer.id) : undefined;
        const measuredX = pinGeometryFor(target, "x").measuredStart;
        const measuredY = pinGeometryFor(target, "y").measuredStart;
        const left =
          rect && measuredX !== undefined
            ? measuredX
            : parseCssNumber(target.style.left)?.value ?? 0;
        const top =
          rect && measuredY !== undefined
            ? measuredY
            : parseCssNumber(target.style.top)?.value ?? 0;
        map.set(target.id, {
          position: "absolute",
          left: `${Math.round(left)}px`,
          top: `${Math.round(top)}px`,
        });
      } else {
        map.set(target.id, {
          position: null,
          inset: null,
          left: null,
          top: null,
          right: null,
          bottom: null,
        });
      }
    }
    onApplyStyles(map, "Edit position");
  };

  const clipStates = targets.map((target) =>
    [target.style.overflow, target.style["overflow-x"], target.style["overflow-y"]].some(
      (value) => {
        const normalized = (value ?? "").trim().toLowerCase();
        return normalized === "hidden" || normalized === "clip";
      },
    ),
  );
  const clipChecked = clipStates.length > 0 && clipStates.every(Boolean);
  const clipMixed = clipStates.some(Boolean) && !clipChecked;
  const setClip = (checked: boolean): void => {
    if (readOnly || targets.length === 0) return;
    commit(
      checked
        ? { "overflow-x": null, "overflow-y": null, overflow: "hidden" }
        : { overflow: null, "overflow-x": null, "overflow-y": null },
      "Edit clipping",
    );
  };

  const readShadow = (inset: boolean): AggregatedValue =>
    aggregateValues(
      targets.map((target) => {
        const value = target.style["box-shadow"];
        if (!value) return "";
        const isInset = value.toLowerCase().includes("inset");
        return isInset === inset ? value : "";
      }),
    );

  // Rich text range-aware fields.
  const rt = richText?.active ? richText : null;
  const range = rt?.range ?? null;
  const rangeEditing = Boolean(rt && range);
  const baseColor = read("color");
  const baseFontSize = read("font-size");
  const baseFontFamily = read("font-family");
  const rangeFieldValue = (
    field: "color" | "fontSize" | "fontFamily",
    base: AggregatedValue,
  ): AggregatedValue => {
    if (!range) return base;
    const value = range[field];
    if (value === "mixed") return { kind: "mixed" };
    if (value == null) return base;
    return { kind: "single", value };
  };
  const textColorValue = rangeEditing ? rangeFieldValue("color", baseColor) : baseColor;
  const fontSizeValue = rangeEditing ? rangeFieldValue("fontSize", baseFontSize) : baseFontSize;
  const fontFamilyValue = rangeEditing
    ? rangeFieldValue("fontFamily", baseFontFamily)
    : baseFontFamily;
  const fontFamilyPrimary = fontFamilyValue.kind === "single"
    ? primaryFontFamily(fontFamilyValue.value)
    : "";

  const applyTextColor = (css: string | null) => {
    if (rangeEditing && rt) {
      rt.apply({ color: css ?? "" });
      return;
    }
    setProp("color", css, "Edit text color");
  };
  const applyFontSize = (value: string | null) => {
    if (rangeEditing && rt) {
      rt.apply({ fontSize: value ?? "" });
      return;
    }
    setProp("font-size", value, "Edit font size");
  };
  const importedFamilies = importedFontFamilies(work);
  const applyFontFamily = (family: string | null) => {
    if (family) {
      const entry = catalog.find(
        (item) => item.family.toLowerCase() === family.toLowerCase(),
      );
      // Non-bundled catalog families are only usable after a local WOFF2
      // import; fonts stay offline.
      if (entry && !isFontFamilyAvailable(entry, importedFamilies)) return;
    }
    if (rangeEditing && rt) {
      rt.apply({ fontFamily: family ? fontStackFor(family) : "" });
      return;
    }
    setProp("font-family", family ? fontStackFor(family) : null, "Edit font family");
  };

  const hasText =
    frame !== null &&
    targetLayers.some((layer) => targetHasText(frame, layer));
  const showText = layerMode && (hasText || Boolean(rt));

  const catalog = fontCatalog.length > 0 ? fontCatalog : DEFAULT_FONT_CATALOG;
  const customFontFamilies = importedFontFamilies(work);
  const fontOptions: Array<{ value: string; label: string; disabled?: boolean }> = catalog.map(
    (entry) => {
      const available = isFontFamilyAvailable(entry, customFontFamilies);
      return {
        value: entry.family,
        label:
          entry.category === "custom"
            ? `${entry.family} · custom`
            : entry.bundled
              ? entry.family
              : available
                ? `${entry.family} · imported`
                : `${entry.family} · import WOFF2`,
        disabled: !available,
      };
    },
  );
  if (fontFamilyPrimary && !fontOptions.some((option) => option.value === fontFamilyPrimary)) {
    fontOptions.push({ value: fontFamilyPrimary, label: fontFamilyPrimary });
  }
  const primaryFontEntry = fontFamilyPrimary
    ? catalog.find(
        (entry) =>
          entry.family.toLowerCase() === fontFamilyPrimary.toLowerCase(),
      )
    : undefined;
  const fontNeedsImport = Boolean(
    primaryFontEntry &&
      primaryFontEntry.category !== "custom" &&
      !primaryFontEntry.bundled &&
      !customFontFamilies.has(primaryFontEntry.family.toLowerCase()),
  );

  // Alignment entries measured by the editor in world coordinates.
  const alignEntries = useMemo(() => {
    if (!frame || !layerMode) return [];
    const ids = new Set(targetLayers.map((layer) => layer.id));
    return (layerRects ?? [])
      .filter((entry) => entry.frameId === frame.id && ids.has(entry.layerId))
      .map((entry) => ({
        id: entry.layerId,
        rect: {
          x: entry.rect.x - frame.x,
          y: entry.rect.y - frame.y,
          width: entry.rect.width,
          height: entry.rect.height,
        },
      }));
  }, [frame, layerMode, targetLayers, layerRects]);

  const applyAlign = (edge: AlignEdge) => {
    if (!frame || readOnly || alignEntries.length < 2) return;
    const changes = alignmentChanges(alignEntries, {
      width: frame.width,
      height: frame.height,
    }, edge);
    const map = new Map<string, Record<string, string | null>>();
    for (const [id, value] of Object.entries(changes)) {
      map.set(id, { ...value });
    }
    if (map.size > 0) onApplyStyles(map, "Align layers");
  };

  const applyDistribute = (axis: "horizontal" | "vertical") => {
    if (readOnly || alignEntries.length < 3) return;
    const changes = distributionChanges(alignEntries, axis);
    const map = new Map<string, Record<string, string | null>>();
    for (const [id, value] of Object.entries(changes)) {
      map.set(id, { ...value });
    }
    if (map.size > 0) onApplyStyles(map, "Distribute layers");
  };

  const selectionColors = useMemo(() => collectSelectionColors(targets), [targets]);

  const applySelectionColor = (source: string, next: string) => {
    if (readOnly || targets.length === 0) return;
    const map = new Map<string, Record<string, string | null>>();
    for (const target of targets) {
      const changes: Record<string, string | null> = {};
      for (const [property, value] of Object.entries(target.style)) {
        const parsed = parseColor(value);
        if (parsed && formatHex(parsed, true) === source) changes[property] = next;
      }
      if (Object.keys(changes).length > 0) map.set(target.id, changes);
    }
    if (map.size === 0) return;
    if (frameMode) onApplyFrameStyles(map.get(targets[0].id)!, "Change selection color");
    else onApplyStyles(map, "Change selection color");
  };

  const sizeMode = (value: AggregatedValue): AggregatedValue => {
    if (value.kind !== "single") return value;
    const normalized = value.value.trim().toLowerCase();
    if (
      normalized === "fit-content" ||
      normalized === "max-content" ||
      normalized === "min-content"
    ) {
      return { kind: "single", value: "fit" };
    }
    const percent = parsePercentText(normalized);
    if (percent !== null) {
      return { kind: "single", value: percent === 100 ? "fill" : "relative" };
    }
    return { kind: "single", value: "fixed" };
  };
  const setSizeMode = (
    property: "width" | "height",
    mode: string | null,
  ): void => {
    if (mode === "relative") {
      const current = read(property);
      let percent =
        current.kind === "single" ? parsePercentText(current.value) : null;
      if (percent === null) {
        const rect =
          frame && layerMode
            ? (layerRects ?? []).find(
                (entry) =>
                  entry.frameId === frame.id &&
                  entry.layerId === targetLayers[0]?.id,
              )
            : undefined;
        const parentSize = frame
          ? property === "width"
            ? frame.width
            : frame.height
          : 0;
        const size = rect
          ? property === "width"
            ? rect.rect.width
            : rect.rect.height
          : 0;
        percent =
          parentSize > 0 && size > 0
            ? Math.round((size / parentSize) * 1000) / 10
            : 100;
      }
      setProp(property, `${percent}%`, `Edit ${property} mode`);
      return;
    }
    if (mode === "fit") setProp(property, "fit-content", `Edit ${property} mode`);
    else if (mode === "fill") setProp(property, "100%", `Edit ${property} mode`);
    else setProp(property, null, `Edit ${property} mode`);
  };

  const rotateBy = (step: number): void => {
    if (readOnly || targets.length === 0) return;
    const map = new Map<string, Record<string, string | null>>();
    for (const target of targets) {
      const css = serializeInlineStyle(target.style);
      const next = normalizeDegrees(rotationFromStyle(css) + step);
      map.set(target.id, rotationStyleChanges(css, next));
    }
    if (frameMode) onApplyFrameStyles(map.get(targets[0].id)!, "Rotate");
    else onApplyStyles(map, "Rotate layer");
  };

  const textTransformValue = read("text-transform");
  const activeCase =
    textTransformValue.kind === "single"
      ? CASE_OPTIONS.find(
          (entry) => entry.value === textTransformValue.value.trim(),
        )?.value ?? "none"
      : textTransformValue.kind === "empty"
        ? "none"
        : null;
  const textWrapValue = textWrapOf(read("white-space"), read("text-wrap"));
  const wordBreakValue = read("word-break");
  const lineClampValue = read("-webkit-line-clamp");
  const textOverflowValue = read("text-overflow");
  const truncationMixed =
    lineClampValue.kind === "mixed" || textOverflowValue.kind === "mixed";
  const truncatedLines = readTruncation(lineClampValue, textOverflowValue);
  const truncationNumber: AggregatedValue =
    lineClampValue.kind === "mixed"
      ? { kind: "mixed" }
      : truncatedLines === null
        ? { kind: "empty" }
        : { kind: "single", value: String(truncatedLines) };
  const paintOrderValue = read("paint-order");
  const strokePlacement: AggregatedValue =
    paintOrderValue.kind === "mixed"
      ? { kind: "mixed" }
      : paintOrderValue.kind === "single" &&
          paintOrderValue.value.trim().toLowerCase().startsWith("stroke")
        ? { kind: "single", value: "below" }
        : { kind: "single", value: "above" };
  const strokeWidthValue = read("-webkit-text-stroke-width");
  const strokeWidthEmpty =
    strokeWidthValue.kind === "empty" ||
    (strokeWidthValue.kind === "single" &&
      (parseCssNumber(strokeWidthValue.value)?.value ?? 0) === 0);
  const otherStyleRows = useMemo(() => {
    const rows = new Map<string, Set<string>>();
    for (const target of targets) {
      for (const [property, value] of Object.entries(target.style)) {
        if (HANDLED_STYLE_PROPERTIES.has(property)) continue;
        const values = rows.get(property) ?? new Set<string>();
        values.add(value);
        rows.set(property, values);
      }
    }
    return [...rows.entries()].map(([property, values]) => ({
      property,
      value: values.size === 1 ? [...values][0] : "–",
      values: [...values],
    }));
  }, [targets]);

  const displayValue = read("display");
  const isFlex =
    displayValue.kind === "single" && displayValue.value.includes("flex");
  const flexDirectionValue = read("flex-direction");
  const flexWrapValue = read("flex-wrap");
  const wrapActive =
    flexWrapValue.kind === "single" &&
    flexWrapValue.value.trim().startsWith("wrap");
  const lineGapProperty =
    flexDirectionValue.kind === "single" &&
    flexDirectionValue.value.trim().startsWith("column")
      ? "column-gap"
      : "row-gap";
  const summary =
    targets.length === 0
      ? "No selection"
      : frameMode
        ? frame?.title || "Frame"
        : targetLayers.length === 1
          ? layerLabel(targetLayers[0])
          : `${targetLayers.length} layers`;

  const formatPressed = (key: RichTextFormatKey): boolean => {
    if (!range) return false;
    return range[key] === true;
  };
  const formatMixed = (key: RichTextFormatKey): boolean =>
    range?.[key] === "mixed";

  return (
    <aside
      data-canvas-inspector
      aria-label="Inspector"
      className="flex h-full w-64 shrink-0 flex-col border-l border-stroke bg-surface"
    >
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-stroke px-3">
        <span className="shrink-0 text-[12px] font-medium text-content">Inspector</span>
        <span
          data-inspector-summary
          className="min-w-0 flex-1 truncate text-right text-[11px] text-content-muted"
        >
          {summary}
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {targets.length === 0 ? (
          <p
            data-inspector-empty
            className="px-3 py-4 text-[12px] text-content-muted"
          >
            Select a layer or frame to edit its styles.
          </p>
        ) : null}

        {targets.length === 0 && page ? (
          <InspectorSection title="Page" testId="page">
            <InspectorRow label="Title">
              <span
                data-inspector-page-title
                className="min-w-0 flex-1 truncate text-[12px] text-content"
              >
                {page.title || "Untitled page"}
              </span>
            </InspectorRow>
            <ColorField
              label="Page color"
              value={
                page.color
                  ? { kind: "single", value: page.color }
                  : { kind: "empty" }
              }
              disabled={readOnly || !onSetPageColor}
              onCommit={(value) => onSetPageColor?.(value)}
            />
            {page.color ? (
              <button
                type="button"
                data-inspector-page-color-reset
                disabled={readOnly || !onSetPageColor}
                onClick={() => onSetPageColor?.(null)}
                className="self-start rounded-md border border-stroke px-2 py-1 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-50"
              >
                Reset page color
              </button>
            ) : null}
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-content-muted">Icon</span>
              <div
                data-inspector-page-icons
                role="group"
                aria-label="Page icon"
                className="grid grid-cols-6 gap-1"
              >
                {CANVAS_PAGE_ICON_OPTIONS.map((entry) => {
                  const active =
                    isKnownPageIcon(page.icon) && page.icon === entry.icon;
                  return (
                    <button
                      key={entry.icon}
                      type="button"
                      title={entry.label}
                      aria-label={entry.label}
                      aria-pressed={active}
                      data-inspector-page-icon={entry.icon}
                      disabled={readOnly || !onSetPageIcon}
                      onClick={() => onSetPageIcon?.(entry.icon)}
                      className={`flex h-7 items-center justify-center rounded-md border text-content ${
                        active
                          ? "border-accent bg-accent/10"
                          : "border-stroke hover:bg-content/10"
                      } disabled:opacity-50`}
                    >
                      <CanvasPageGlyph icon={entry.icon} className="h-3.5 w-3.5" />
                    </button>
                  );
                })}
              </div>
              {page.icon ? (
                <button
                  type="button"
                  data-inspector-page-icon-reset
                  disabled={readOnly || !onSetPageIcon}
                  onClick={() => onSetPageIcon?.(null)}
                  className="self-start rounded-md border border-stroke px-2 py-1 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-50"
                >
                  Default icon
                </button>
              ) : null}
            </div>
          </InspectorSection>
        ) : null}

        {layerMode ? (
          <InspectorSection title="Layout" testId="layout">
            <SelectField
              label="Position"
              value={read("position")}
              options={POSITION_OPTIONS}
              disabled={readOnly}
              onCommit={(value) => setProp("position", value, "Edit position")}
            />
            <SelectField
              label="Display"
              value={displayValue}
              options={DISPLAY_OPTIONS}
              disabled={readOnly}
              onCommit={(value) => setProp("display", value, "Edit display")}
            />
            <div className="grid grid-cols-2 gap-1.5">
              <NumericField
                label="X"
                property="left"
                value={positionValue("x")}
                disabled={readOnly}
                unit="px"
                ariaLabel="X position"
                onCommit={(value) => setPosition("x", value)}
              />
              <NumericField
                label="Y"
                property="top"
                value={positionValue("y")}
                disabled={readOnly}
                unit="px"
                ariaLabel="Y position"
                onCommit={(value) => setPosition("y", value)}
              />
              <NumericField
                label="W"
                property="width"
                value={read("width")}
                disabled={readOnly}
                unit="px"
                ariaLabel="Width"
                onCommit={(value) => setProp("width", value, "Edit width")}
              />
              <NumericField
                label="H"
                property="height"
                value={read("height")}
                disabled={readOnly}
                unit="px"
                ariaLabel="Height"
                onCommit={(value) => setProp("height", value, "Edit height")}
              />
            </div>
            {absoluteMode ? (
              <div className="grid grid-cols-2 gap-1.5" data-inspector-pins>
                <SelectField
                  value={pinValue("x")}
                  options={PIN_X_OPTIONS}
                  disabled={readOnly}
                  ariaLabel="Horizontal constraint"
                  onCommit={(value) => setPin("x", value)}
                />
                <SelectField
                  value={pinValue("y")}
                  options={PIN_Y_OPTIONS}
                  disabled={readOnly}
                  ariaLabel="Vertical constraint"
                  onCommit={(value) => setPin("y", value)}
                />
              </div>
            ) : null}
            <div className="flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                <NumericField
                  label="Rotate"
                  property="rotate"
                  value={rotationValue}
                  disabled={readOnly}
                  unit="deg"
                  precision={2}
                  ariaLabel="Rotation"
                  onCommit={setRotation}
                />
              </div>
              <MiniButton
                label="Rotate 90°"
                title="Rotate 90° clockwise (Alt for counterclockwise)"
                testId="rotate-90"
                disabled={readOnly}
                onClick={(event) => rotateBy(event.altKey ? -90 : 90)}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              </MiniButton>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <SelectField
                label="Width"
                value={sizeMode(read("width"))}
                options={SIZE_MODE_OPTIONS}
                disabled={readOnly}
                ariaLabel="Width mode"
                onCommit={(value) => setSizeMode("width", value)}
              />
              <SelectField
                label="Height"
                value={sizeMode(read("height"))}
                options={SIZE_MODE_OPTIONS}
                disabled={readOnly}
                ariaLabel="Height mode"
                onCommit={(value) => setSizeMode("height", value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <NumericField
                label="Min W"
                property="min-width"
                value={read("min-width")}
                disabled={readOnly}
                unit="px"
                ariaLabel="Minimum width"
                onCommit={(value) => setProp("min-width", value, "Edit minimum width")}
              />
              <NumericField
                label="Max W"
                property="max-width"
                value={read("max-width")}
                disabled={readOnly}
                unit="px"
                ariaLabel="Maximum width"
                onCommit={(value) => setProp("max-width", value, "Edit maximum width")}
              />
              <NumericField
                label="Min H"
                property="min-height"
                value={read("min-height")}
                disabled={readOnly}
                unit="px"
                ariaLabel="Minimum height"
                onCommit={(value) => setProp("min-height", value, "Edit minimum height")}
              />
              <NumericField
                label="Max H"
                property="max-height"
                value={read("max-height")}
                disabled={readOnly}
                unit="px"
                ariaLabel="Maximum height"
                onCommit={(value) => setProp("max-height", value, "Edit maximum height")}
              />
            </div>
            <SelectField
              label="Overflow"
              value={read("overflow")}
              options={OVERFLOW_OPTIONS}
              disabled={readOnly}
              ariaLabel="Overflow"
              onCommit={(value) => setProp("overflow", value, "Edit overflow")}
            />

            {alignEntries.length >= 2 ? (
              <div
                data-inspector-align
                className="flex items-center gap-1"
                role="group"
                aria-label="Align and distribute"
              >
                {ALIGN_BUTTONS.map((entry) => (
                  <MiniButton
                    key={entry.edge}
                    label={entry.label}
                    testId={`align-${entry.edge}`}
                    disabled={readOnly}
                    onClick={() => applyAlign(entry.edge)}
                  >
                    {entry.glyph}
                  </MiniButton>
                ))}
                <span className="mx-0.5 h-4 w-px bg-stroke" aria-hidden />
                <MiniButton
                  label="Distribute horizontally"
                  testId="distribute-horizontal"
                  disabled={readOnly || alignEntries.length < 3}
                  onClick={() => applyDistribute("horizontal")}
                >
                  H
                </MiniButton>
                <MiniButton
                  label="Distribute vertically"
                  testId="distribute-vertical"
                  disabled={readOnly || alignEntries.length < 3}
                  onClick={() => applyDistribute("vertical")}
                >
                  V
                </MiniButton>
              </div>
            ) : null}

            {isFlex ? (
              <>
                <SelectField
                  label="Direction"
                  value={read("flex-direction")}
                  options={FLEX_DIRECTION_OPTIONS}
                  disabled={readOnly}
                  ariaLabel="Flex direction"
                  onCommit={(value) => setProp("flex-direction", value, "Edit flex direction")}
                />
                <SelectField
                  label="Wrap"
                  value={read("flex-wrap")}
                  options={FLEX_WRAP_OPTIONS}
                  disabled={readOnly}
                  ariaLabel="Flex wrap"
                  onCommit={(value) => setProp("flex-wrap", value, "Edit flex wrap")}
                />
                <SelectField
                  label="Align"
                  value={read("align-items")}
                  options={ALIGN_ITEMS_OPTIONS}
                  disabled={readOnly}
                  ariaLabel="Align items"
                  onCommit={(value) => setProp("align-items", value, "Edit align items")}
                />
                <SelectField
                  label="Justify"
                  value={read("justify-content")}
                  options={JUSTIFY_CONTENT_OPTIONS}
                  disabled={readOnly}
                  ariaLabel="Justify content"
                  onCommit={(value) => setProp("justify-content", value, "Edit justify content")}
                />
                <NumericField
                  label="Gap"
                  property="gap"
                  value={read("gap")}
                  disabled={readOnly}
                  unit="px"
                  onCommit={(value) => setProp("gap", value, "Edit gap")}
                />
                {wrapActive ? (
                  <NumericField
                    label="Line gap"
                    property={lineGapProperty}
                    value={read(lineGapProperty)}
                    disabled={readOnly}
                    unit="px"
                    ariaLabel="Line gap"
                    onCommit={(value) =>
                      setProp(lineGapProperty, value, "Edit line gap")
                    }
                  />
                ) : null}
              </>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] text-content-muted">Padding</span>
              <div className="grid grid-cols-4 gap-1">
                {BOX_SIDES.map((entry) => (
                  <NumericField
                    key={`padding-${entry.side}`}
                    label={entry.label}
                    property={`padding-${entry.side}`}
                    value={boxValue("padding", entry.side)}
                    disabled={readOnly}
                    unit="px"
                    ariaLabel={`Padding ${entry.side}`}
                    onCommit={(value) => setBoxSide("padding", entry.side, value)}
                  />
                ))}
              </div>
              <span className="text-[11px] text-content-muted">Margin</span>
              <div className="grid grid-cols-4 gap-1">
                {BOX_SIDES.map((entry) => (
                  <NumericField
                    key={`margin-${entry.side}`}
                    label={entry.label}
                    property={`margin-${entry.side}`}
                    value={boxValue("margin", entry.side)}
                    disabled={readOnly}
                    unit="px"
                    ariaLabel={`Margin ${entry.side}`}
                    onCommit={(value) => setBoxSide("margin", entry.side, value)}
                  />
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-0.5 pt-0.5">
              <CheckboxField
                label="Absolute position"
                checked={absoluteMode}
                indeterminate={absoluteMixed}
                disabled={readOnly}
                testId="absolute-position"
                onChange={setAbsolute}
              />
              <CheckboxField
                label="Clip content"
                checked={clipChecked}
                indeterminate={clipMixed}
                disabled={readOnly}
                testId="clip-content"
                onChange={setClip}
              />
            </div>
          </InspectorSection>
        ) : null}

        <InspectorSection title="Radius" testId="radius">
          <NumericField
            label="Radius"
            property="border-radius"
            value={read("border-radius")}
            disabled={readOnly}
            unit="px"
            ariaLabel="Border radius"
            onCommit={(value) => setProp("border-radius", value, "Edit radius")}
          />
        </InspectorSection>

        <InspectorSection title="Blending" testId="blending">
          <NumericField
            label="Opacity"
            property="opacity"
            value={read("opacity")}
            disabled={readOnly}
            precision={2}
            ariaLabel="Opacity"
            onCommit={(value) => setProp("opacity", value, "Edit opacity")}
          />
          <SelectField
            label="Blend"
            value={read("mix-blend-mode")}
            options={BLEND_MODE_OPTIONS}
            disabled={readOnly}
            ariaLabel="Blend mode"
            onCommit={(value) => setProp("mix-blend-mode", value, "Edit blend mode")}
          />
          <SelectField
            label="Fill blend"
            value={read("background-blend-mode")}
            options={BLEND_MODE_OPTIONS}
            disabled={readOnly}
            ariaLabel="Fill blend mode"
            onCommit={(value) =>
              setProp("background-blend-mode", value, "Edit fill blend mode")
            }
          />
        </InspectorSection>

        <InspectorSection title="Fill" testId="fill">
          <FillSection
            color={read("background-color")}
            backgroundImage={read("background-image")}
            disabled={readOnly}
            onCommitColor={(value) => setProp("background-color", value, "Edit fill")}
            onCommitImage={(value) =>
              setProp("background-image", value, "Edit background image")
            }
          />
        </InspectorSection>

        {showText ? (
          <InspectorSection
            title="Text"
            testId="text"
            action={
              rt ? (
                <div
                  data-canvas-text-format
                  className="flex items-center gap-1"
                  role="group"
                  aria-label="Text formatting"
                  onMouseDown={(event) => event.preventDefault()}
                >
                  {FORMAT_BUTTONS.map((entry) => (
                    <MiniButton
                      key={entry.key}
                      label={entry.label}
                      title={entry.title}
                      testId={`format-${entry.key}`}
                      pressed={formatPressed(entry.key)}
                      disabled={readOnly}
                      onClick={() => rt.toggle(entry.key)}
                    >
                      <span
                        data-format-mixed={formatMixed(entry.key) ? "" : undefined}
                        className={
                          entry.key === "bold"
                            ? "font-bold"
                            : entry.key === "italic"
                              ? "italic"
                              : entry.key === "underline"
                                ? "underline"
                                : "line-through"
                        }
                      >
                        {entry.glyph}
                      </span>
                    </MiniButton>
                  ))}
                </div>
              ) : undefined
            }
          >
            {rangeEditing ? (
              <p
                data-inspector-range-hint
                className="rounded-md bg-accent/10 px-2 py-1 text-[11px] text-accent"
              >
                Formatting the selected text range
              </p>
            ) : null}
            <div className="flex items-end gap-1.5">
              <SelectField
                label="Font"
                value={
                  fontFamilyPrimary
                    ? { kind: "single", value: fontFamilyPrimary }
                    : fontFamilyValue.kind === "mixed"
                      ? { kind: "mixed" }
                      : { kind: "empty" }
                }
                options={fontOptions}
                disabled={readOnly}
                ariaLabel="Font family"
                onCommit={applyFontFamily}
              />
              {onAddFont ? (
                <button
                  type="button"
                  data-inspector-button="add-font"
                  title="Add a WOFF2 font file"
                  disabled={readOnly}
                  onClick={onAddFont}
                  className="h-7 shrink-0 rounded-md border border-stroke px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
                >
                  Add font
                </button>
              ) : null}
            </div>
            {fontNeedsImport ? (
              <p
                data-inspector-font-hint
                className="text-[11px] text-content-muted"
              >
                {primaryFontEntry?.family} is not bundled — use Add font to
                import a local WOFF2 file before applying it.
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-1.5">
              <NumericField
                label="Size"
                property="font-size"
                value={fontSizeValue}
                disabled={readOnly}
                unit="px"
                ariaLabel="Font size"
                onCommit={applyFontSize}
              />
              <SelectField
                value={read("font-weight")}
                options={FONT_WEIGHT_OPTIONS.map(String)}
                disabled={readOnly}
                ariaLabel="Font weight"
                onCommit={(value) => setProp("font-weight", value, "Edit font weight")}
              />
              <NumericField
                label="LH"
                property="line-height"
                value={read("line-height")}
                disabled={readOnly}
                ariaLabel="Line height"
                onCommit={(value) => setProp("line-height", value, "Edit line height")}
              />
              <NumericField
                label="LS"
                property="letter-spacing"
                value={read("letter-spacing")}
                disabled={readOnly}
                unit="px"
                ariaLabel="Letter spacing"
                onCommit={(value) => setProp("letter-spacing", value, "Edit letter spacing")}
              />
            </div>
            <SelectField
              label="Align"
              value={read("text-align")}
              options={TEXT_ALIGN_OPTIONS}
              disabled={readOnly}
              ariaLabel="Text align"
              onCommit={(value) => setProp("text-align", value, "Edit text align")}
            />
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-content-muted">Letter case</span>
              <div
                data-inspector-case
                role="group"
                aria-label="Letter case"
                className="grid grid-cols-4 gap-1"
              >
                {CASE_OPTIONS.map((entry) => (
                  <MiniButton
                    key={entry.value}
                    label={entry.label}
                    title={entry.label}
                    testId={`case-${entry.value}`}
                    pressed={activeCase === entry.value}
                    disabled={readOnly}
                    onClick={() =>
                      setProp(
                        "text-transform",
                        entry.value === "none" ? null : entry.value,
                        "Edit letter case",
                      )
                    }
                  >
                    <span className="text-[10px] font-semibold">{entry.glyph}</span>
                  </MiniButton>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <SelectField
                label="Wrap"
                value={textWrapValue}
                options={TEXT_WRAP_OPTIONS}
                disabled={readOnly}
                ariaLabel="Text wrap"
                onCommit={(value) => {
                  const wrap =
                    value === "none" || value === "pretty" || value === "balance"
                      ? value
                      : "normal";
                  const whiteSpace = read("white-space");
                  const declaredWhiteSpace =
                    whiteSpace.kind === "single" ? whiteSpace.value : undefined;
                  commit(
                    {
                      "text-wrap-mode": null,
                      "text-wrap-style": null,
                      "text-wrap":
                        wrap === "none" ? "nowrap" : wrap === "normal" ? null : wrap,
                      ...(wrap !== "none" &&
                      declaredWhiteSpace?.trim() === "nowrap"
                        ? { "white-space": null }
                        : {}),
                    },
                    "Edit text wrap",
                  );
                }}
              />
              <SelectField
                label="Vertical"
                value={read("vertical-align")}
                options={VERTICAL_ALIGN_OPTIONS}
                disabled={readOnly}
                ariaLabel="Vertical align"
                onCommit={(value) =>
                  setProp("vertical-align", value, "Edit vertical align")
                }
              />
            </div>
            <CheckboxField
              label="Keep words whole"
              testId="keep-words"
              checked={
                wordBreakValue.kind === "single" &&
                wordBreakValue.value.trim() === "keep-all"
              }
              indeterminate={wordBreakValue.kind === "mixed"}
              disabled={readOnly}
              onChange={(checked) =>
                setProp(
                  "word-break",
                  checked ? "keep-all" : null,
                  "Edit word break",
                )
              }
            />
            <CheckboxField
              label="Truncate with an ellipsis"
              testId="text-truncate"
              checked={truncatedLines !== null && !truncationMixed}
              indeterminate={truncationMixed}
              disabled={readOnly}
              onChange={(checked) =>
                commit(
                  truncationChanges(checked ? 1 : null),
                  checked ? "Truncate text" : "Disable truncate",
                )
              }
            />
            <NumericField
              label="Lines"
              property="-webkit-line-clamp"
              value={truncationNumber}
              disabled={readOnly || truncatedLines === null}
              ariaLabel="Max lines"
              onCommit={(value) => {
                const parsed =
                  value === null ? null : parseCssNumber(value)?.value ?? null;
                if (parsed === null || !Number.isFinite(parsed)) return;
                commit(truncationChanges(parsed), "Edit max lines");
              }}
            />
            <ColorField
              label="Color"
              value={textColorValue}
              disabled={readOnly}
              onCommit={applyTextColor}
            />
          </InspectorSection>
        ) : null}

        <InspectorSection title="Underline" testId="underline">
          <SelectField
            label="Line"
            value={read("text-decoration-line")}
            options={DECORATION_OPTIONS}
            disabled={readOnly}
            ariaLabel="Text decoration line"
            onCommit={(value) =>
              setProp("text-decoration-line", value, "Edit text decoration")
            }
          />
          <ColorField
            label="Color"
            value={read("text-decoration-color")}
            disabled={readOnly}
            onCommit={(value) =>
              setProp("text-decoration-color", value, "Edit decoration color")
            }
          />
          <NumericField
            label="Offset"
            property="text-underline-offset"
            value={read("text-underline-offset")}
            disabled={readOnly}
            unit="px"
            ariaLabel="Underline offset"
            onCommit={(value) =>
              setProp("text-underline-offset", value, "Edit underline offset")
            }
          />
        </InspectorSection>

        <InspectorSection title="Outline" testId="outline">
          <div className="grid grid-cols-2 gap-1.5">
            <NumericField
              label="Width"
              property="outline-width"
              value={read("outline-width")}
              disabled={readOnly}
              unit="px"
              ariaLabel="Outline width"
              onCommit={(value) => setProp("outline-width", value, "Edit outline width")}
            />
            <SelectField
              value={read("outline-style")}
              options={OUTLINE_STYLE_OPTIONS}
              disabled={readOnly}
              ariaLabel="Outline style"
              onCommit={(value) => setProp("outline-style", value, "Edit outline style")}
            />
          </div>
          <ColorField
            label="Color"
            value={read("outline-color")}
            disabled={readOnly}
            onCommit={(value) => setProp("outline-color", value, "Edit outline color")}
          />
          <NumericField
            label="Offset"
            property="outline-offset"
            value={read("outline-offset")}
            disabled={readOnly}
            unit="px"
            ariaLabel="Outline offset"
            onCommit={(value) => setProp("outline-offset", value, "Edit outline offset")}
          />
        </InspectorSection>

        <InspectorSection
          title="Text stroke"
          testId="text-stroke"
          dimmed={strokeWidthEmpty}
          disabled={readOnly}
          onAdd={() =>
            commit(
              {
                "-webkit-text-stroke": null,
                "-webkit-text-stroke-width": "1px",
                "-webkit-text-stroke-color": "#000000",
                "paint-order": null,
              },
              "Add text stroke",
            )
          }
        >
          <div className="grid grid-cols-2 gap-1.5">
            <NumericField
              label="Width"
              property="-webkit-text-stroke-width"
              value={read("-webkit-text-stroke-width")}
              disabled={readOnly}
              unit="px"
              ariaLabel="Text stroke width"
              onCommit={(value) =>
                setProp("-webkit-text-stroke-width", value, "Edit text stroke width")
              }
            />
            <ColorField
              label="Color"
              value={read("-webkit-text-stroke-color")}
              disabled={readOnly}
              showLabel={false}
              ariaLabel="Text stroke color"
              onCommit={(value) =>
                setProp("-webkit-text-stroke-color", value, "Edit text stroke color")
              }
            />
          </div>
          <SelectField
            label="Placement"
            value={strokePlacement}
            options={STROKE_PLACEMENT_OPTIONS}
            disabled={readOnly}
            ariaLabel="Text stroke placement"
            onCommit={(value) =>
              setProp(
                "paint-order",
                value === "below" ? "stroke fill" : null,
                "Edit text stroke placement",
              )
            }
          />
        </InspectorSection>

        <InspectorSection title="Border" testId="border">
          <div className="grid grid-cols-2 gap-1.5">
            <NumericField
              label="Width"
              property="border-width"
              value={read("border-width")}
              disabled={readOnly}
              unit="px"
              ariaLabel="Border width"
              onCommit={(value) => setProp("border-width", value, "Edit border width")}
            />
            <SelectField
              value={read("border-style")}
              options={BORDER_STYLE_OPTIONS}
              disabled={readOnly}
              ariaLabel="Border style"
              onCommit={(value) => setProp("border-style", value, "Edit border style")}
            />
          </div>
          <ColorField
            label="Color"
            value={read("border-color")}
            disabled={readOnly}
            onCommit={(value) => setProp("border-color", value, "Edit border color")}
          />
        </InspectorSection>

        <InspectorSection title="Shadow" testId="shadow">
          <div className="flex items-center gap-1">
            {SHADOW_PRESETS.map((preset) => (
              <MiniButton
                key={preset.label}
                label={`${preset.label} shadow`}
                testId={`shadow-${preset.label.toLowerCase()}`}
                disabled={readOnly}
                onClick={() => setProp("box-shadow", preset.value, "Apply shadow")}
              >
                {preset.label}
              </MiniButton>
            ))}
          </div>
          <TextField
            label="Shadow"
            property="box-shadow"
            value={readShadow(false)}
            placeholder="none"
            disabled={readOnly}
            mono
            onCommit={(value) => setProp("box-shadow", value, "Edit shadow")}
          />
        </InspectorSection>

        <InspectorSection title="Inner shadow" testId="inner-shadow">
          <div className="flex items-center gap-1">
            {INNER_SHADOW_PRESETS.map((preset) => (
              <MiniButton
                key={preset.label}
                label={`${preset.label} inner shadow`}
                testId={`inner-shadow-${preset.label.toLowerCase()}`}
                disabled={readOnly}
                onClick={() => setProp("box-shadow", preset.value, "Apply inner shadow")}
              >
                {preset.label}
              </MiniButton>
            ))}
          </div>
          <TextField
            label="Inset"
            property="box-shadow"
            value={readShadow(true)}
            placeholder="none"
            disabled={readOnly}
            mono
            onCommit={(value) => setProp("box-shadow", value, "Edit inner shadow")}
          />
        </InspectorSection>

        <InspectorSection title="Filters" testId="filters">
          <TextField
            label="Filter"
            property="filter"
            value={read("filter")}
            placeholder="none"
            disabled={readOnly}
            mono
            onCommit={(value) => setProp("filter", value, "Edit filter")}
          />
          <TextField
            label="Backdrop"
            property="backdrop-filter"
            value={read("backdrop-filter")}
            placeholder="none"
            disabled={readOnly}
            mono
            onCommit={(value) => setProp("backdrop-filter", value, "Edit backdrop filter")}
          />
        </InspectorSection>

        {otherStyleRows.length > 0 ? (
          <InspectorSection title="Other styles" testId="other-styles">
            <ul className="flex flex-col">
              {otherStyleRows.map((row) => (
                <li
                  key={row.property}
                  data-inspector-other-style={row.property}
                  className="group flex min-h-6 min-w-0 items-center gap-1 rounded-md px-1 hover:bg-content/5"
                >
                  <span
                    title={`${row.property}: ${row.values.join(" | ")}`}
                    className="min-w-0 flex-1 truncate font-mono text-[11px] text-content"
                  >
                    <span className="text-content-muted">{row.property}:</span>{" "}
                    {row.value}
                  </span>
                  {readOnly ? null : (
                    <button
                      type="button"
                      title={`Remove style ${row.property}`}
                      aria-label={`Remove style ${row.property}`}
                      data-inspector-button={`remove-style-${row.property}`}
                      onClick={() => setProp(row.property, null, "Remove style")}
                      className="rounded px-1 text-[11px] text-content-muted hover:bg-content/10 hover:text-content"
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </InspectorSection>
        ) : null}

        <InspectorSection title="Selection colors" testId="selection-colors">
          {selectionColors.length === 0 ? (
            <p className="text-[11px] text-content-muted">No colors in selection</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {selectionColors.map((entry) => (
                <div
                  key={entry.css}
                  data-selection-color={entry.css}
                  className="flex min-w-0 items-center gap-1.5"
                >
                  <ColorField
                    label={entry.css}
                    value={{ kind: "single", value: entry.css }}
                    disabled={readOnly}
                    showLabel={false}
                    ariaLabel={`Edit selection color ${entry.css}`}
                    onCommit={(value) => {
                      if (value) applySelectionColor(entry.css, value);
                    }}
                  />
                  <span
                    title={entry.properties.join(", ")}
                    className="w-20 shrink-0 truncate text-right text-[10px] text-content-muted"
                  >
                    {entry.properties.join(", ")}
                  </span>
                </div>
              ))}
            </div>
          )}
        </InspectorSection>

        <InspectorSection title="Export" testId="export">
          <div className="grid grid-cols-2 gap-1.5">
            <InspectorActionButton
              label="Export…"
              testId="export-open"
              disabled={!canExport || !onOpenExport}
              onClick={() => onOpenExport?.()}
            />
            <InspectorActionButton
              label="Copy PNG"
              testId="export-copy-png"
              disabled={!canExport || !onCopyPng}
              onClick={() => onCopyPng?.()}
            />
            <InspectorActionButton
              label="Copy React"
              testId="export-copy-react"
              disabled={!canExport || !onCopyCode}
              onClick={() => onCopyCode?.("react_inline")}
            />
            <InspectorActionButton
              label="Copy Tailwind"
              testId="export-copy-tailwind"
              disabled={!canExport || !onCopyCode}
              onClick={() => onCopyCode?.("tailwind")}
            />
          </div>
        </InspectorSection>

        {layerMode && targets.length > 0 ? (
          <InspectorSection title="Context" testId="context">
            <InspectorRow label="Frame">
              <span className="min-w-0 flex-1 truncate text-[12px] text-content">
                {frame?.title || "Untitled frame"}
              </span>
            </InspectorRow>
            <InspectorRow label="Canvas">
              <span className="min-w-0 flex-1 truncate text-[12px] text-content">
                {work.title || "Untitled canvas"}
              </span>
            </InspectorRow>
          </InspectorSection>
        ) : null}

        <CanvasVariablesSection
          variables={work.variables ?? []}
          disabled={readOnly || !onSetVariables}
          onChange={(variables) => onSetVariables?.(variables)}
        />
      </div>
    </aside>
  );
}

function InspectorActionButton({
  label,
  testId,
  disabled,
  onClick,
}: {
  label: string;
  testId: string;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      data-inspector-button={testId}
      disabled={disabled}
      onClick={onClick}
      className="h-7 rounded-md border border-stroke px-2 text-[11px] font-medium text-content hover:bg-content/10 disabled:opacity-40"
    >
      {label}
    </button>
  );
}
