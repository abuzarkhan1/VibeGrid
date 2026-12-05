import { describe, expect, it } from "vitest";

import { findNearestTsConfig } from "./tsConfigLoader";

function reader(files: Record<string, string>) {
  return async (path: string) => files[path] ?? null;
}

describe("findNearestTsConfig", () => {
  it("prefers the config nearest the file over the workspace root", async () => {
    const read = reader({
      "/repo/tsconfig.json": '{"compilerOptions":{"strict":true}}',
      "/repo/packages/web/tsconfig.json": '{"compilerOptions":{"jsx":"react-jsx"}}',
    });

    const config = await findNearestTsConfig(
      read,
      "/repo/packages/web/src/app.tsx",
      "/repo",
    );

    expect(config?.path).toBe("/repo/packages/web/tsconfig.json");
    expect(config?.text).toContain("react-jsx");
  });

  it("falls back to jsconfig.json", async () => {
    const config = await findNearestTsConfig(
      reader({ "/repo/jsconfig.json": "{}" }),
      "/repo/src/app.js",
      "/repo",
    );

    expect(config?.path).toBe("/repo/jsconfig.json");
  });

  it("prefers tsconfig.json over jsconfig.json in the same directory", async () => {
    const config = await findNearestTsConfig(
      reader({ "/repo/tsconfig.json": "{}", "/repo/jsconfig.json": "{}" }),
      "/repo/src/app.ts",
      "/repo",
    );

    expect(config?.path).toBe("/repo/tsconfig.json");
  });

  it("does not escape the project root", async () => {
    const config = await findNearestTsConfig(
      reader({ "/elsewhere/tsconfig.json": "{}" }),
      "/repo/src/app.ts",
      "/repo",
    );

    expect(config).toBeNull();
  });

  it("treats an unreadable config as absent", async () => {
    const config = await findNearestTsConfig(
      async () => {
        throw new Error("permission denied");
      },
      "/repo/src/app.ts",
      "/repo",
    );

    expect(config).toBeNull();
  });
});
