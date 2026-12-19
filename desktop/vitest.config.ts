import { defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    __VIBEGRID_CANVAS__: "true",
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
