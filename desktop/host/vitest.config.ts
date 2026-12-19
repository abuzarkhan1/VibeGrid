import { defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    __VIBEGRID_CANVAS__: "false",
  },
  test: {
    environment: "node",
    include: ["host/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
