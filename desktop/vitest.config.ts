import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Component suites lazily import large chunks; leave headroom on busy machines.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
