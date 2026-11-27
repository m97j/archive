import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  cms,
  interactivePublishButton,
  publishCmsDraft,
  signIn,
  submitSignIn,
  useLoopbackOnly,
  web,
} from "./helpers";

const api = "http://127.0.0.1:3042";
const tokenIssuer = "http://127.0.0.1:3043/auth/v1/token?grant_type=password";
const draftApi = api + "/v1/agent/drafts";
const cli = fileURLToPath(new URL("../../../../scripts/agent-drafts/cli.mjs", import.meta.url));

interface Receipt {
  receiptId: string;
  kind: "document" | "interactive";
  key: string;
  revisionId: string;
  revisionNumber: number;
  status: "PENDING" | "READY" | "FAILED";
  contentId?: string;
  locale?: string;
}

async function authHeaders(request: APIRequestContext, email: string) {
  const response = await request.post(tokenIssuer, {
    data: { email, password: "fixture-password" },
  });
  expect(response.status()).toBe(200);
  const session = (await response.json()) as { access_token: string };
  return { "X-Archive-User-Authorization": "Bearer " + session.access_token };
}

async function expectUnavailablePage(
  request: APIRequestContext,
  path: string,
  privateText: readonly string[],
) {
  const response = await request.get(web + path);
  // App Router keeps 200 if it streams the shell before rendering the not-found UI.
  expect([200, 404]).toContain(response.status());
  const html = await response.text();
  for (const text of privateText)
    expect(html.includes(text), "Public HTML contains draft text").toBe(false);
  if (response.status() === 200) {
    expect(html.includes("noindex"), "Streamed not-found view is excluded from indexing").toBe(
      true,
    );
    expect(
      /404 \/ Marchivej|This page could not be found|NEXT_HTTP_ERROR_FALLBACK/.test(html),
      "Public 200 contains a streamed not-found state",
    ).toBe(true);
  }
}

test.beforeAll(async ({ request }) => {
  // Warm the dev-only compilation without requesting a real artifact.
  for (const [path, status] of [
    ["/en/fixture-warmup", 404],
    ["/en/labs/fixture-warmup", 404],
    ["/api/interactive", 400],
  ] as const) {
    expect((await request.get(web + path, { timeout: 120_000 })).status()).toBe(status);
  }
});

test("scoped writer drafts reach the real worker and CMS while public and admin writes remain isolated", async ({
  page,
  context,
  request,
}) => {
  await useLoopbackOnly(context);
  const writer = await authHeaders(request, "writer-a@example.test");
  const unrelatedWriter = await authHeaders(request, "writer-b@example.test");
  const owner = await authHeaders(request, "owner@example.test");
  const claimedWriter = await authHeaders(request, "claimed-writer@example.test");
  const dualRole = await authHeaders(request, "dual-role@example.test");

  const interactive = {
    requestId: randomUUID(),
    key: "writer-draft-lab",
    title: "Writer draft lab",
    html:
      '<!doctype html><link rel="stylesheet" href="./lab.css">' +
      '<output id="result">pending</output><button id="advance">Advance</button>' +
      '<script type="module" src="./main.js"></script>',
    files: {
      "main.js":
        'const output = document.querySelector("#result"); output.textContent = "prepared draft"; ' +
        'document.querySelector("#advance").onclick = () => { output.textContent = "advanced draft"; };',
      "lab.css": "#result { color: rgb(31, 47, 71); }",
    },
    presets: { overview: { count: 5 } },
  };
  expect((await request.post(draftApi + "/interactives", { data: interactive })).status()).toBe(
    401,
  );
  for (const headers of [owner, claimedWriter, dualRole]) {
    expect(
      (await request.post(draftApi + "/interactives", { headers, data: interactive })).status(),
    ).toBe(403);
  }
  const interactiveResponse = await request.post(draftApi + "/interactives", {
    headers: writer,
    data: interactive,
  });
  expect(interactiveResponse.status()).toBe(201);
  const interactiveReceipt = (await interactiveResponse.json()) as Receipt;
  expect(interactiveReceipt).toMatchObject({
    kind: "interactive",
    key: interactive.key,
    revisionNumber: 1,
  });

  const document = {
    requestId: randomUUID(),
    canonicalKey: "writer-draft-notes",
    locale: "en",
    slug: "writer-draft-notes",
    title: "Writer draft notes",
    sourceMarkdown:
      "# Writer draft notes\n\nAn independently submitted private draft.\n\n" +
      '::interactive{id="writer-draft-lab" revision="1" preset="overview"}',
  };
  const documentResponse = await request.post(draftApi + "/documents", {
    headers: writer,
    data: document,
  });
  expect(documentResponse.status()).toBe(201);
  const documentReceipt = (await documentResponse.json()) as Receipt;
  expect(documentReceipt).toMatchObject({
    kind: "document",
    key: document.canonicalKey,
    locale: "en",
    revisionNumber: 1,
  });
  expect(documentReceipt.contentId).toBeTruthy();

  const retry = await request.post(draftApi + "/documents", {
    headers: writer,
    data: document,
  });
  expect(retry.status()).toBe(201);
  expect(await retry.json()).toMatchObject({
    receiptId: documentReceipt.receiptId,
    revisionId: documentReceipt.revisionId,
  });
  const conflictingRetry = await request.post(draftApi + "/documents", {
    headers: writer,
    data: { ...document, title: "Different submitted text" },
  });
  expect(conflictingRetry.status()).toBe(409);

  for (const receipt of [documentReceipt, interactiveReceipt]) {
    const receiptUrl = draftApi + "/" + receipt.receiptId;
    expect((await request.get(receiptUrl, { headers: unrelatedWriter })).status()).toBe(404);
    await expect
      .poll(async () => {
        const response = await request.get(receiptUrl, { headers: writer });
        expect(response.status()).toBe(200);
        const statusData = (await response.json()) as Receipt;
        expect(statusData).not.toHaveProperty("sourceMarkdown");
        expect(statusData).not.toHaveProperty("html");
        return statusData.status;
      })
      .toBe("READY");
  }

  const cliStatus = JSON.parse(
    execFileSync(process.execPath, [cli, "status", documentReceipt.receiptId], {
      encoding: "utf8",
      timeout: 10_000,
      env: {
        SystemRoot: process.env.SystemRoot,
        NODE_ENV: "test",
        ARCHIVE_AGENT_TARGET: "local",
        ARCHIVE_AGENT_LOCAL_ORIGIN: api,
        ARCHIVE_AGENT_LOCAL_DRAFT_JWT: writer["X-Archive-User-Authorization"].slice(
          "Bearer ".length,
        ),
      },
    }),
  ) as Receipt;
  expect(cliStatus).toMatchObject({ receiptId: documentReceipt.receiptId, status: "READY" });

  const interactivePublish =
    api + "/v1/admin/interactives/" + interactive.key + "/revisions/1/publish";
  for (const headers of [writer, dualRole]) {
    expect(
      (await request.post(interactivePublish, { headers, data: { standalone: true } })).status(),
    ).toBe(403);
  }
  const documentPublish = api + "/v1/publications";
  expect(
    (
      await request.post(documentPublish, {
        headers: writer,
        data: {
          contentId: documentReceipt.contentId,
          localizedRevisionId: randomUUID(),
          artifactId: randomUUID(),
          locale: "en",
          path: "/en/" + document.slug,
        },
      })
    ).status(),
  ).toBe(403);

  for (const email of ["writer-a@example.test", "dual-role@example.test"]) {
    await submitSignIn(page, email);
    await expect(
      page.getByRole("alert").filter({ hasText: "The email or password was not accepted." }),
    ).toBeVisible();
    await page.goto(cms + "/en/admin", { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(cms + "/en/admin/login");
  }
  await signIn(page);
  await page.goto(cms + "/en/admin/new?contentId=" + documentReceipt.contentId, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByRole("textbox", { name: "Markdown source editor" })).toContainText(
    "An independently submitted private draft.",
  );
  await expect(page.getByRole("textbox", { name: "Markdown source editor" })).toContainText(
    '::interactive{id="writer-draft-lab" revision="1" preset="overview"}',
  );

  await page.goto(cms + "/en/admin/interactives?key=" + interactive.key + "&revision=1", {
    waitUntil: "domcontentloaded",
  });
  const result = page.frameLocator('iframe[title="Interactive preview"]').locator("#result");
  await expect(result).toHaveText("prepared draft");
  await expect(result).toHaveCSS("color", "rgb(31, 47, 71)");

  const documentPath = "/en/" + document.slug;
  const publicDocument =
    api +
    "/v1/public/resolve?" +
    new URLSearchParams({ locale: "en", path: documentPath }).toString();
  const standaloneApi =
    api +
    "/v1/public/interactive/standalone?" +
    new URLSearchParams({ key: interactive.key }).toString();
  expect((await request.get(publicDocument)).status()).toBe(404);
  expect((await request.get(standaloneApi)).status()).toBe(404);
  await expectUnavailablePage(request, documentPath, [
    document.title,
    "An independently submitted private draft.",
  ]);
  await expectUnavailablePage(request, "/en/labs/" + interactive.key, [
    interactive.title,
    "prepared draft",
  ]);

  // The CMS owner can release both existing drafts without resubmitting their source.
  await page.waitForLoadState("load");
  await (await interactivePublishButton(page)).click();
  await expect(page.getByRole("status").filter({ hasText: "Published" })).toBeVisible();
  const url = await publishCmsDraft(page, document.canonicalKey, document.slug, true);
  const publishedText = "An independently submitted private draft.";
  await expect
    .poll(async () => (await (await request.get(url)).text()).includes(publishedText))
    .toBe(true);
  // Browser hydration and fetching the artifact are separate from mounting and executing it.
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) => {
        const resource = new URL(candidate.url());
        return (
          resource.origin === web &&
          resource.pathname === "/api/interactive" &&
          resource.searchParams.get("path") === documentPath &&
          resource.searchParams.get("key") === interactive.key &&
          resource.searchParams.get("revision") === "1" &&
          resource.searchParams.get("preset") === "overview"
        );
      },
      { timeout: 60_000 },
    ),
    page.goto(url, { waitUntil: "domcontentloaded" }),
  ]);
  expect(response.status(), "Public interactive artifact response").toBe(200);
  await expect(page.getByText(publishedText, { exact: true })).toBeVisible();
  const iframe = page.locator('iframe[title="Writer draft lab"]');
  await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
  await iframe.scrollIntoViewIfNeeded();
  const frame = page.frameLocator('iframe[title="Writer draft lab"]');
  const embed = frame.locator("#result");
  await expect(embed).toHaveText("prepared draft");
  await expect(embed).toHaveCSS("color", "rgb(31, 47, 71)");
  await frame.getByRole("button", { name: "Advance" }).click();
  await expect(embed).toHaveText("advanced draft");
  expect((await request.get(standaloneApi)).status()).toBe(404);
  await expectUnavailablePage(request, "/en/labs/" + interactive.key, [
    interactive.title,
    "prepared draft",
  ]);
});
