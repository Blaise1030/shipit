// UI end-to-end tests: Playwright drives `shipit-factory start` from the factory's e2e harness
// (fake gh and claude, isolated HOME) and the built UI in dist/. Run `npm run build` first.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  timeout: 90_000,
  reporter: "list",
  use: { trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
