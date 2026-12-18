// Page list icons: each stored page icon key drawn with one of the shared
// icons, its label, and the default glyph shown when a page has no icon or a
// key this build does not know.

import {
  Archive,
  ChartBreakoutSquare,
  CircleDashed,
  DashboardSquare,
  File,
  Gauge,
  ImagePlus,
  ListBullet,
  Palette,
  PanelTop,
  Pencil,
  PenLine,
  SmartPhone,
  Sparkles,
  SquarePlus,
  StickyNote,
} from "../../../shared/ui/icons";

export const CANVAS_PAGE_ICONS = [
  "pen",
  "bezier",
  "image",
  "table",
  "slides",
  "plan",
  "swatch",
  "bar-chart",
  "line-chart",
  "pie-chart",
  "phone",
  "dashboard",
  "components",
  "sparkle",
  "archive",
] as const;

export type CanvasPageIconKey = (typeof CANVAS_PAGE_ICONS)[number];

export const CANVAS_PAGE_ICON_LABELS: Record<CanvasPageIconKey, string> = {
  pen: "Pen",
  bezier: "Bezier",
  image: "Image",
  table: "Table",
  slides: "Slides",
  plan: "Plan",
  swatch: "Swatch",
  "bar-chart": "Bar chart",
  "line-chart": "Line chart",
  "pie-chart": "Pie chart",
  phone: "Phone",
  dashboard: "Dashboard",
  components: "Components",
  sparkle: "Sparkle",
  archive: "Archive",
};

const GLYPHS: Record<CanvasPageIconKey, typeof File> = {
  pen: Pencil,
  bezier: PenLine,
  image: ImagePlus,
  table: ListBullet,
  slides: PanelTop,
  plan: StickyNote,
  swatch: Palette,
  "bar-chart": ChartBreakoutSquare,
  "line-chart": Gauge,
  "pie-chart": CircleDashed,
  phone: SmartPhone,
  dashboard: DashboardSquare,
  components: SquarePlus,
  sparkle: Sparkles,
  archive: Archive,
};

export const CANVAS_PAGE_ICON_OPTIONS = CANVAS_PAGE_ICONS.map((icon) => ({
  icon,
  label: CANVAS_PAGE_ICON_LABELS[icon],
}));

export function isKnownPageIcon(
  icon: string | undefined,
): icon is CanvasPageIconKey {
  return (
    icon !== undefined &&
    Object.prototype.hasOwnProperty.call(GLYPHS, icon)
  );
}

/** A page's icon in page lists; falls back to the default page glyph. */
export function CanvasPageGlyph({
  icon,
  className,
}: {
  icon: string | undefined;
  className?: string;
}) {
  const Glyph = isKnownPageIcon(icon) ? GLYPHS[icon] : File;
  return (
    <Glyph
      className={className}
      strokeWidth={1.75}
      {...(isKnownPageIcon(icon) ? { "data-canvas-page-icon": icon } : {})}
    />
  );
}
