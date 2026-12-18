import { defineConfig } from "@playwright/test";

// Config for the env-gated agent e2e (`tests/e2e`). The default
// `playwright.config.ts` only collects `tests/browser`, so this config is
// invoked through `npm run test:e2e` (with `VIBEGRID_CANVAS_E2E=1`).
export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:1436",
    viewport: { width: 1000, height: 800 },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 1436",
    url: "http://127.0.0.1:1436/tests/e2e/canvas-agent.html",
    reuseExistingServer: false,
  },
});
