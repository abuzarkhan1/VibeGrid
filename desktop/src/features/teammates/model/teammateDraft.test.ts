import { describe, it, expect } from "vitest";
import { creationTemplates, parseDraft } from "./teammateDraft";

describe("teammate design", () => {
  it("offers unique engineering, product and operations templates", () => {
    const names = creationTemplates.map((item) => item.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "Frontend",
        "Product Manager",
        "Release Manager",
      ]),
    );
    expect(new Set(names).size).toBe(names.length);
  });

  it("discards unrecognized settings and accepts only known skills", () => {
    const raw = JSON.stringify({
      name: " Frontend ",
      role: "UI owner",
      instructions: "Use React",
      autonomy: "auto",
      scope: "all",
      engine: "unknown",
      template: "Frontend",
      skills: ["React", "other"],
    });
    const result = parseDraft(raw, [
      { name: "React", path: "/repo/skills/react" },
    ]);
    expect(result.name).toBe("Frontend");
    expect(result.skills).toEqual([
      { name: "React", path: "/repo/skills/react" },
    ]);
    expect(result).not.toHaveProperty("scope");
    expect(result).not.toHaveProperty("engine");
    expect(result).not.toHaveProperty("autonomy");
  });

  it("rejects malformed recommendations", () => {
    for (const raw of [
      "null",
      "not JSON",
      '{"role": "hello"}',
      '{"name":"a","role":false,"instructions":"ok"}',
    ]) {
      expect(() => parseDraft(raw, [])).toThrow();
    }
  });
});
