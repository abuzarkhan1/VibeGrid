import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyAccentColor } from "../../src/features/settings/model/appearance";
import { Toggle } from "../../src/features/settings/ui/settingsPrimitives";
import "../../src/styles/index.css";

// The real accent API and settings toggle on the real stylesheet, so the
// spec measures the paint each accent role actually gets.
function Fixture() {
  return (
    <div className="flex flex-col gap-4 text-content">
      <button
        data-primary
        type="button"
        className="primary-action w-fit rounded-md px-3 py-1.5 text-[12px]"
      >
        Send
      </button>
      <Toggle label="Sounds" on onChange={() => {}} />
      <a data-link href="#fixture" style={{ color: "var(--link-color)" }}>
        Link
      </a>
      <span data-mention className="w-fit text-mention">
        @file.ts
      </span>
      <div data-usage className="h-2 w-24 rounded-full bg-usage-accent" />
      <input
        data-slider
        type="range"
        aria-label="Surface opacity"
        className="surface-opacity-slider w-56"
        defaultValue={50}
      />
      <div className="flex gap-2">
        <button type="button" onClick={() => applyAccentColor("#4da3f5")}>
          Blue
        </button>
        <button type="button" onClick={() => applyAccentColor(null)}>
          Default
        </button>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Fixture />
  </StrictMode>,
);
