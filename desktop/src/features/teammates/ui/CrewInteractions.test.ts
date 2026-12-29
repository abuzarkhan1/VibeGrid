import { it, expect } from "vitest";
import { visualAssets } from "./CrewVisualFrame";
import { parseGuardrailSettingTarget } from "./SettingLinkCard";
it("extracts JSON and raster images without executing visual code", () => {
  expect(
    visualAssets(
      '<script type="application/json">[1]</script><img src="data:image/png;base64,AA==">',
    ),
  ).toEqual({ data: "[\n  1\n]", image: "data:image/png;base64,AA==" });
  expect(
    visualAssets(
      '<script>throw Error()</script><img src="data:image/svg+xml;base64,AA==">',
    ),
  ).toEqual({ data: "", image: null });
});
it("restricts explicit setting links to known rows", () => {
  expect(
    parseGuardrailSettingTarget("t", "[[setting:guardrails:can-run-shell]]")
      ?.target.rowId,
  ).toBe("can-run-shell");
  expect(
    parseGuardrailSettingTarget("t", "[[setting:watches:watches]]")?.target.tab,
  ).toBe("watches");
  expect(
    parseGuardrailSettingTarget(
      "t",
      "[[setting:guardrails:unknown]] shell commands",
    ),
  ).toBeNull();
});
