import { expect, test, type APIRequestContext } from "@playwright/test";
import { cms, signIn, useLoopbackOnly, web } from "./helpers";

const publicSite = "http://127.0.0.1:3042/v1/public/site-config";
const siteNotifications = "http://127.0.0.1:3043/fixture/site-notifications";
const privateSite = "http://127.0.0.1:3042/v1/admin/site-config/en";
const firstTitle = "Curiosity in practice.";
const secondTitle = "What remains to discover.";
const menuLabel = "Selected work";

async function publicRevision(request: APIRequestContext, locale = "en"): Promise<string | null> {
  const response = await request.get(publicSite + "/" + locale);
  expect(response.status()).toBe(200);
  const result = (await response.json()) as { revisionId: string | null };
  return result.revisionId;
}

async function notifiedLocales(request: APIRequestContext): Promise<string[]> {
  const response = await request.get(siteNotifications);
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { locales: string[] }).locales;
}

test.beforeAll(async ({ request }) => {
  // Warm each Next route in turn after the database and API are ready.
  for (const url of [web + "/en", web + "/en/archive", cms + "/en/admin/login"]) {
    await expect
      .poll(
        async () => (await request.get(url, { timeout: 120_000 }).catch(() => undefined))?.status(),
        {
          timeout: 150_000,
          intervals: [1_000, 2_000, 5_000],
          message: "Warm local route " + url,
        },
      )
      .toBe(200);
  }
});

test("edits, previews, publishes and restores a locale's site design in the private CMS", async ({
  page,
  context,
  request,
}) => {
  await useLoopbackOnly(context);
  expect((await request.get(privateSite)).status()).toBe(401);
  expect(await publicRevision(request)).toBeNull();

  const reader = await context.newPage();
  await reader.goto(web + "/en", { waitUntil: "domcontentloaded" });
  await expect(reader.locator(".home-hero")).toBeVisible();
  await expect(reader.getByRole("heading", { level: 1 })).toHaveAccessibleName(
    "Curiosity, in motion.",
  );
  const readerMenu = reader.getByRole("navigation", { name: "Main navigation" });
  await expect(readerMenu.getByRole("link", { name: "Projects" })).toBeVisible();

  await signIn(page);
  await page.goto(cms + "/en/admin/site");
  await expect(page.getByRole("heading", { name: "Home & header" })).toBeVisible();
  const firstLine = page.getByLabel("Hero title first line");
  const secondLine = page.getByLabel("Hero title second line");
  const menuItem = page.getByRole("group", { name: "Menu item 1", exact: true });
  await firstLine.fill("Curiosity in");
  await secondLine.fill("practice.");
  await menuItem.getByLabel("Menu label").fill(menuLabel);
  await menuItem.getByRole("button", { name: "Move down" }).click();
  const latest = page.getByRole("group", { name: "Latest records", exact: true });
  await latest.getByLabel("Show on the homepage").uncheck();

  const saveDraft = page.getByRole("button", { name: "Save site draft" });
  await saveDraft.click();
  await expect(page.getByText("Site draft saved.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Preview saved revision" }).click();
  const frame = page.frameLocator('iframe[title="Site preview"]');
  await expect(frame.locator(".home-hero")).toBeVisible();
  await expect(frame.getByRole("heading", { level: 1 })).toHaveAccessibleName(firstTitle);
  const previewMenu = frame.getByRole("navigation", { name: "Main navigation" });
  await expect(previewMenu.getByRole("link").nth(0)).toHaveText("Archive");
  await expect(previewMenu.getByRole("link").nth(1)).toHaveText(menuLabel);
  await expect(frame.getByRole("heading", { name: "From the notebook" })).toHaveCount(0);

  expect(await publicRevision(request)).toBeNull();
  expect(await notifiedLocales(request)).toEqual([]);
  await reader.reload({ waitUntil: "domcontentloaded" });
  await expect(reader.getByRole("heading", { level: 1 })).toHaveAccessibleName(
    "Curiosity, in motion.",
  );
  await expect(readerMenu.getByRole("link", { name: menuLabel })).toHaveCount(0);
  await expect(reader.getByRole("heading", { name: "From the notebook" })).toBeVisible();

  const publish = page.getByRole("button", { name: "Publish site configuration" });
  await publish.click();
  await expect(
    page.getByText("Home and header revision published.", { exact: true }),
  ).toBeVisible();
  const firstRevision = await publicRevision(request);
  expect(firstRevision).toBeTruthy();
  await expect.poll(() => notifiedLocales(request)).toEqual(["en"]);
  expect(await publicRevision(request, "ko")).toBeNull();

  await expect
    .poll(async () => {
      await reader.reload({ waitUntil: "domcontentloaded" });
      return (await reader.getByRole("heading", { level: 1 }).getAttribute("aria-label")) ?? "";
    })
    .toBe(firstTitle);
  await expect(readerMenu.getByRole("link").nth(1)).toHaveText(menuLabel);
  await expect(reader.getByRole("heading", { name: "From the notebook" })).toHaveCount(0);
  await reader.goto(web + "/en/archive");
  await expect(readerMenu.getByRole("link", { name: menuLabel })).toBeVisible();

  await reader.bringToFront();
  await reader.setViewportSize({ width: 390, height: 844 });
  const menuToggle = reader.getByRole("button", { name: /^(Open|Close) menu$/ });
  await expect
    .poll(async () => {
      if ((await menuToggle.getAttribute("aria-expanded")) === "false") await menuToggle.click();
      return menuToggle.getAttribute("aria-expanded");
    })
    .toBe("true");
  await expect(readerMenu.getByRole("link", { name: menuLabel })).toBeVisible();
  await reader.keyboard.press("Escape");
  await expect(reader.getByRole("button", { name: "Open menu" })).toBeFocused();
  await reader.setViewportSize({ width: 1280, height: 720 });
  await page.bringToFront();

  await firstLine.fill("What remains");
  await secondLine.fill("to discover.");
  await saveDraft.click();
  await expect(page.getByText("Site draft saved.", { exact: true })).toBeVisible();
  expect(await publicRevision(request)).toBe(firstRevision);
  await publish.click();
  await expect(
    page.getByText("Home and header revision published.", { exact: true }),
  ).toBeVisible();
  expect(await publicRevision(request)).not.toBe(firstRevision);
  await expect.poll(() => notifiedLocales(request)).toEqual(["en", "en"]);
  await reader.goto(web + "/en", { waitUntil: "domcontentloaded" });
  await expect
    .poll(async () => {
      await reader.reload({ waitUntil: "domcontentloaded" });
      return (await reader.getByRole("heading", { level: 1 }).getAttribute("aria-label")) ?? "";
    })
    .toBe(secondTitle);

  await page.getByRole("link", { name: "Revision 1", exact: true }).click();
  await page.getByRole("button", { name: "Restore this revision" }).click();
  await expect(
    page.getByText("Home and header revision published.", { exact: true }),
  ).toBeVisible();
  expect(await publicRevision(request)).toBe(firstRevision);
  await expect.poll(() => notifiedLocales(request)).toEqual(["en", "en", "en"]);
  await expect
    .poll(async () => {
      await reader.reload({ waitUntil: "domcontentloaded" });
      return (await reader.getByRole("heading", { level: 1 }).getAttribute("aria-label")) ?? "";
    })
    .toBe(firstTitle);
  await page.getByRole("button", { name: "Edit a copy of the default design" }).click();
  await expect(firstLine).toHaveValue("Curiosity,");
  expect(await publicRevision(request)).toBe(firstRevision);
});
