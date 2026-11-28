import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));

const agentDrafts = process.env.ARCHIVE_E2E_AGENT_DRAFTS === "1";
const siteCms = process.env.ARCHIVE_E2E_SITE_CMS === "1";
const agentGrants = process.env.ARCHIVE_E2E_AGENT_GRANTS === "1";
const suite = agentGrants
  ? "agent-grants"
  : siteCms
    ? "site-cms"
    : agentDrafts
      ? "agent-drafts"
      : "interactive";

export default defineConfig({
  testDir: ".",
  testMatch: suite + ".spec.ts",
  outputDir: fileURLToPath(new URL("../../../../test-results/" + suite, import.meta.url)),
  workers: 1,
  timeout: agentGrants || agentDrafts || siteCms ? 480_000 : 150_000,
  expect: { timeout: 20_000 },
  use: {
    ...devices["Desktop Chrome"],
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
    actionTimeout: agentGrants || agentDrafts || siteCms ? 45_000 : 20_000,
    baseURL: "http://127.0.0.1:3041",
    contextOptions: { reducedMotion: "reduce" },
    trace: agentGrants || agentDrafts || siteCms ? "off" : "retain-on-failure",
  },
  webServer: {
    command: "node apps/cms/tests/interactive-e2e/start.mjs",
    cwd: workspace,
    url:
      siteCms || agentGrants
        ? "http://127.0.0.1:3042/health"
        : "http://127.0.0.1:3041/en/admin/login",
    ...(siteCms || agentGrants ? { stdout: "pipe", stderr: "pipe" } : {}),
    reuseExistingServer: false,
    timeout: agentGrants || agentDrafts || siteCms ? 210_000 : 150_000,
  },
});
