import "../styles/teammates.css";
import type { MascotShape, TeammateMascot } from "../model/types";
import { MASCOT_COLORS, SPECIALIST_MASCOT_SHAPES } from "../model/templates";
import { Mascot } from "../kit/Mascot";
import { STRAYS_FORMS } from "../kit/mascotAvatars";

const SHAPE_LABELS: Record<string, string> = {
  circle: "Circle",
  square: "Square",
  pill: "Pill",
  triangle: "Triangle",
  hexagon: "Hexagon",
  gem: "Gem",
  clover: "Clover",
  star: "Star",
  drop: "Drop",
  heart: "Heart",
};

const COLOR_LABELS: Record<string, string> = {
  "#1a80fa": "Blue",
  "#ff6b0d": "Orange",
  "#2fb36b": "Green",
  "#8b5cf6": "Purple",
  "#e5484d": "Red",
  "#14a3a3": "Teal",
  "#d9a400": "Yellow",
  "#8e8e93": "Gray",
};

export function MascotPicker({
  value,
  onChange,
}: {
  readonly value: TeammateMascot;
  readonly onChange: (next: TeammateMascot) => void;
}) {
  const shape: MascotShape = value.shape === "vibegrid" ? "circle" : value.shape;
  const colorHex = value.color.toLowerCase();
  const colorLabel = COLOR_LABELS[colorHex] ?? "Custom";
  return (
    <div className="tm tm-picker">
      <div className="tm-picker__head">
        <span className="tm-field-label">Appearance</span>
        <span className="tm-field-hint">{colorLabel} · {STRAYS_FORMS[shape].name}</span>
      </div>
      <div className="tm-picker__shapes" role="group" aria-label="Mascot shape">
        {SPECIALIST_MASCOT_SHAPES.map((item) => (
          <button
            key={item}
            type="button"
            className="tm-picker__shape"
            aria-pressed={shape === item}
            aria-label={`${SHAPE_LABELS[item] ?? item} shape`}
            title={`${STRAYS_FORMS[item].name} · ${STRAYS_FORMS[item].role} — ${STRAYS_FORMS[item].tag}`}
            onClick={() => onChange({ shape: item, color: value.color })}
          >
            <Mascot shape={item} color={value.color} size={30} still />
          </button>
        ))}
      </div>
      <div className="tm-picker__colors" role="group" aria-label="Mascot color">
        {MASCOT_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className="tm-picker__color"
            style={{ background: color }}
            aria-pressed={colorHex === color.toLowerCase()}
            aria-label={`${COLOR_LABELS[color.toLowerCase()] ?? "Mascot"} color`}
            title={COLOR_LABELS[color.toLowerCase()] ?? color}
            onClick={() => onChange({ shape, color })}
          />
        ))}
      </div>
    </div>
  );
}
