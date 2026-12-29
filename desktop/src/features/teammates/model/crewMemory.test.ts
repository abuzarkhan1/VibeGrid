// @vitest-environment happy-dom
import { it, expect } from "vitest";
import { memoryKey, prepareMemory, updateMeta, readMeta } from "./crewMemory";
it("prioritizes pinned notes, skips expired facts and scopes metadata", () => {
  const note = "- First\n- Later\n- Expired";
  updateMeta(memoryKey("own", "Later"), { pinned: true });
  updateMeta(memoryKey("own", "Expired"), { expires: "2020-01-01" });
  expect(prepareMemory("own", note)).toBe("- Later\n- First");
  expect(prepareMemory("other", note)).toBe(note);
  expect(readMeta(memoryKey("own", "Later")).prepared).toBeGreaterThan(0);
});
