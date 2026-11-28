import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { cms, publishCmsDraft, signIn, useLoopbackOnly } from "./helpers";

const api = "http://127.0.0.1:3042";
const grantPage = cms + "/en/admin/agent-access";
const scripts = new URL("../../../../scripts/agent-drafts/", import.meta.url);
const drafts = api + "/v1/agent/drafts";
const auth = (token: string) => ({ "X-Archive-User-Authorization": "Bearer " + token });
const newDocument = {
  requestId: randomUUID(),
  canonicalKey: "delegated-notes",
  locale: "en",
  slug: "delegated-notes",
  title: "Delegated notes",
  sourceMarkdown: "# Delegated notes\n\nFirst public revision.\n",
};

function clientEnvironment(token: string) {
  const platform = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(path|pathext|systemroot|windir|comspec|temp|tmp|userprofile|appdata|localappdata)$/i.test(
        key,
      ),
    ),
  );
  return {
    ...platform,
    NODE_ENV: "test" as const,
    ARCHIVE_AGENT_TARGET: "local",
    ARCHIVE_AGENT_LOCAL_ORIGIN: api,
    ARCHIVE_AGENT_GRANT_TOKEN: token,
  };
}

function cli(token: string, command: string, input: object) {
  return JSON.parse(
    execFileSync(process.execPath, [fileURLToPath(new URL("cli.mjs", scripts)), command], {
      env: clientEnvironment(token),
      input: JSON.stringify(input),
      encoding: "utf8",
      timeout: 30_000,
    }),
  );
}

async function withMcp(
  token: string,
  run: (call: (name: string, input: object) => Promise<{ receiptId?: string }>) => Promise<void>,
) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("mcp.mjs", scripts))], {
    env: clientEnvironment(token),
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lineReader = createInterface({ input: child.stdout });
  const lines = lineReader[Symbol.asyncIterator]();
  let id = 0;
  function send(message: object) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  }
  async function request(method: string, params: object) {
    send({ id: ++id, method, params });
    const line = await lines.next();
    if (line.done) throw new Error("MCP process exited");
    const response = JSON.parse(line.value);
    if (response.id !== id || response.error) throw new Error("MCP request failed");
    return response.result;
  }
  try {
    await request("initialize", {
      protocolVersion: "2025-11-25",
      clientInfo: { name: "archive-delegation-test", version: "1.0.0" },
      capabilities: {},
    });
    send({ method: "notifications/initialized" });
    await run(async (name, input) => {
      const response = await request("tools/call", { name, arguments: input });
      if (response.isError) throw new Error("MCP draft tool failed");
      return response.structuredContent;
    });
  } finally {
    lineReader.close();
    child.kill();
  }
}

async function issue(page: Page, label: string, scope: string, contentId?: string) {
  await page.goto(grantPage);
  await expect(page.getByRole("heading", { name: "Agent access" })).toBeVisible();
  await page.getByLabel("Task label").fill(label);
  await page.getByLabel("Task scope").selectOption(scope);
  if (contentId)
    await page.getByLabel("Target document").selectOption(contentId, { timeout: 30_000 });
  await page.getByLabel("Expires in minutes").fill("10");
  await page.getByRole("button", { name: "Issue token" }).click();
  const value = page.getByLabel("Task token", { exact: true });
  await expect(value).toBeVisible();
  const token = await value.inputValue();
  expect(/^arc_job_[A-Za-z0-9_-]{43}$/.test(token), "Valid task token format").toBe(true);
  await page.reload();
  await expect(value).toHaveCount(0);
  return token;
}

async function ownerHeader(request: APIRequestContext) {
  const response = await request.post("http://127.0.0.1:3043/auth/v1/token?grant_type=password", {
    data: { email: "owner@example.test", password: "fixture-password" },
  });
  expect(response.status()).toBe(200);
  return auth((await response.json()).access_token);
}

test("admin delegates limited drafts to CLI and MCP, publishes, and revokes access", async ({
  page,
  context,
  request,
}) => {
  await useLoopbackOnly(context);
  await expect
    .poll(
      async () => {
        try {
          return (await request.get(cms + "/en/admin/login", { timeout: 10_000 })).status();
        } catch {
          return 0;
        }
      },
      { timeout: 180_000 },
    )
    .toBe(200);
  await signIn(page);
  const owner = await ownerHeader(request);
  const creationToken = await issue(page, "Create editorial draft", "CREATE_DOCUMENT");
  const created = cli(creationToken, "create-document", newDocument);
  expect(created).toMatchObject({ revisionNumber: 1, kind: "document" });
  const contentId = created.contentId as string;
  expect(contentId).toBeTruthy();
  const publishedPath = "/en/" + newDocument.slug;
  const publicApi =
    api + "/v1/public/resolve?" + new URLSearchParams({ locale: "en", path: publishedPath });
  expect((await request.get(publicApi)).status()).toBe(404);
  await publishCmsDraft(page, newDocument.canonicalKey, newDocument.slug, true);
  const original = await request.get(publicApi);
  expect(original.status()).toBe(200);
  expect(await original.text()).toContain("First public revision.");

  const scopedToken = await issue(page, "Revise editorial draft", "REVISE_DOCUMENT", contentId);
  const targetQuery = drafts + "/documents/" + contentId + "?locale=en";
  const secondDocument = await request.post(api + "/v1/contents", {
    headers: owner,
    data: { kind: "DOC", canonicalKey: "untargeted-document", visibility: "PRIVATE" },
  });
  expect(secondDocument.status()).toBe(201);
  const otherId = (await secondDocument.json()).id;
  expect([403, 404]).toContain(
    (
      await request.get(drafts + "/documents/" + otherId + "?locale=en", {
        headers: auth(scopedToken),
      })
    ).status(),
  );
  expect([401, 403]).toContain((await request.get(targetQuery, { headers: owner })).status());

  const revised = {
    requestId: randomUUID(),
    contentId,
    sourceRevisionId: created.revisionId,
    locale: newDocument.locale,
    slug: newDocument.slug,
    title: newDocument.title,
    sourceMarkdown: "# Delegated notes\n\nSecond private revision.\n",
  };
  const revisionEndpoint = drafts + "/revisions";
  expect(
    (
      await request.post(revisionEndpoint, { headers: auth(creationToken), data: revised })
    ).status(),
  ).toBe(403);
  expect([403, 404]).toContain(
    (
      await request.post(revisionEndpoint, {
        headers: auth(scopedToken),
        data: { ...revised, contentId: otherId },
      })
    ).status(),
  );
  expect(
    (
      await request.post(drafts + "/documents", { headers: auth(scopedToken), data: newDocument })
    ).status(),
  ).toBe(403);
  let receiptId = "";
  await withMcp(scopedToken, async (call) => {
    const source = await call("get_document_for_revision", { contentId, locale: "en" });
    expect(source).toMatchObject({
      revisionId: created.revisionId,
      sourceMarkdown: newDocument.sourceMarkdown,
    });
    const result = await call("revise_document_draft", revised);
    expect(result).toMatchObject({ contentId, revisionNumber: 2 });
    receiptId = result.receiptId ?? "";
  });
  expect(receiptId).toBeTruthy();
  await expect
    .poll(async () => {
      const response = await request.get(drafts + "/" + receiptId, { headers: auth(scopedToken) });
      if (response.status() !== 200) return "UNAVAILABLE";
      return (await response.json()).status;
    })
    .toBe("READY");
  expect(cli(scopedToken, "revise-document", revised).receiptId).toBe(receiptId);
  expect(
    (await request.get(drafts + "/" + receiptId, { headers: auth(creationToken) })).status(),
  ).toBe(404);

  const retained = await request.get(api + "/v1/admin/contents/" + contentId + "/draft?locale=en", {
    headers: owner,
  });
  expect(retained.status()).toBe(200);
  expect(await retained.json()).toMatchObject({ sourceMarkdown: revised.sourceMarkdown });
  const stillPublished = await request.get(publicApi);
  expect(stillPublished.status()).toBe(200);
  const publicBody = await stillPublished.text();
  expect(publicBody).toContain("First public revision.");
  expect(publicBody).not.toContain("Second private revision.");
  for (const result of [
    await request.patch(api + "/v1/contents/" + contentId + "/access", {
      headers: auth(scopedToken),
      data: { visibility: "PRIVATE" },
    }),
    await request.post(api + "/v1/publications", {
      headers: auth(scopedToken),
      data: {
        contentId,
        localizedRevisionId: randomUUID(),
        artifactId: randomUUID(),
        locale: "en",
        path: publishedPath,
      },
    }),
    await request.post(api + "/v1/admin/agent-grants", {
      headers: auth(scopedToken),
      data: { label: "Unauthorized grant", scope: "CREATE_DOCUMENT", expiresInMinutes: 10 },
    }),
  ]) {
    expect([401, 403]).toContain(result.status());
  }

  await page.goto(grantPage);
  const label = page.getByText("Revise editorial draft", { exact: true });
  const item = page
    .locator("li, tr, article")
    .filter({ has: label })
    .filter({
      has: page.getByRole("button", { name: "Revoke", exact: true }),
    });
  await item.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
  expect([401, 403]).toContain(
    (await request.get(drafts + "/" + receiptId, { headers: auth(scopedToken) })).status(),
  );
  expect([401, 403]).toContain(
    (await request.get(targetQuery, { headers: auth(scopedToken) })).status(),
  );
  expect((await request.get(publicApi)).status()).toBe(200);
});
