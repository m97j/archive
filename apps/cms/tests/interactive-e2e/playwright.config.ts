import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));

const agentDrafts = process.env.ARCHIVE_E2E_AGENT_DRAFTS === "1";
const siteCms = process.env.ARCHIVE_E2E_SITE_CMS === "1";
const suite = siteCms ? "site-cms" : agentDrafts ? "agent-drafts" : "interactive";

export default defineConfig({
  testDir: ".",
  testMatch: suite + ".spec.ts",
  outputDir: fileURLToPath(new URL("../../../../test-results/" + suite, import.meta.url)),
  workers: 1,
  timeout: agentDrafts || siteCms ? 480_000 : 150_000,
  expect: { timeout: 20_000 },
  use: {
    ...devices["Desktop Chrome"],
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
    actionTimeout: agentDrafts || siteCms ? 45_000 : 20_000,
    baseURL: "http://127.0.0.1:3041",
    contextOptions: { reducedMotion: "reduce" },
    trace: agentDrafts || siteCms ? "off" : "retain-on-failure",
  },
  webServer: {
    command: "node apps/cms/tests/interactive-e2e/start.mjs",
    cwd: workspace,
    url: siteCms ? "http://127.0.0.1:3042/health" : "http://127.0.0.1:3041/en/admin/login",
    ...(siteCms ? { stdout: "pipe", stderr: "pipe" } : {}),
    reuseExistingServer: false,
    timeout: agentDrafts || siteCms ? 210_000 : 150_000,
  },
});
