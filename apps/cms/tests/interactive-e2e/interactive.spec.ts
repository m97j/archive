import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  cms,
  interactivePublishButton,
  publishDocument,
  signIn,
  useLoopbackOnly,
  web,
} from "./helpers";

const fixture = new URL("../fixtures/delta-rule-lab.html", import.meta.url);

test("saves, previews and publishes one source, then executes its pinned revision in two Markdown documents", async ({
  page,
  context,
  request,
}) => {
  await useLoopbackOnly(context);
  await signIn(page);
  await page.goto(cms + "/en/admin/interactives");
  await page.getByLabel("Content key", { exact: true }).fill("delta-rule-lab");
  await page.getByLabel("Title", { exact: true }).fill("Delta Rule Lab");
  await page.getByLabel("HTML source", { exact: true }).fill(await readFile(fixture, "utf8"));
  await page.getByLabel("Presets (JSON)").fill(
    JSON.stringify({
      "repeated-writes": { erase: 0.25, write: 1 },
      "rapid-erase": { erase: 0.75, write: 1 },
    }),
  );
  await page.getByRole("button", { name: "Save interactive draft" }).click();
  await expect(page).toHaveURL(/key=delta-rule-lab.*revision=1/);
  const publish = await interactivePublishButton(page);

  await page.getByLabel("Preview preset").selectOption("rapid-erase");
  const preview = page.frameLocator('iframe[title="Interactive preview"]');
  await expect(preview.getByRole("heading", { name: "Delta Rule Lab" })).toBeVisible();
  await expect(preview.locator("#erase")).toHaveValue("0.75");
  await preview.getByRole("button", { name: "Next step" }).click();
  await expect(preview.locator("#state")).toHaveText("1.00");
  await publish.click();
  await expect(page.getByRole("status").filter({ hasText: "Published" })).toBeVisible();

  const writes = await publishDocument(
    page,
    "delta-repeated-writes",
    "Repeated writes",
    "repeated-writes",
  );
  const erase = await publishDocument(page, "delta-rapid-erase", "Rapid erase", "rapid-erase");
  const publicPage = await context.newPage();
  for (const [url, value, expectedState] of [
    [writes, "0.25", "1.75"],
    [erase, "0.75", "1.25"],
  ] as const) {
    await publicPage.goto(url);
    await expect(
      publicPage.getByText("A preserved Markdown paragraph.", { exact: true }),
    ).toBeVisible();
    const iframe = publicPage.locator('iframe[title="Delta Rule Lab"]');
    await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    const lab = publicPage.frameLocator('iframe[title="Delta Rule Lab"]');
    await expect(lab.locator("#erase")).toHaveValue(value);
    await expect(lab.locator("#state")).toHaveText("0.00");
    await lab.getByRole("button", { name: "Next step" }).click();
    await lab.getByRole("button", { name: "Next step" }).click();
    await expect(lab.locator("#state")).toHaveText(expectedState);
    // The iframe can use its own document without reading the Archive document.
    expect(
      await lab.locator("html").evaluate(() => {
        try {
          return window.parent.document.title;
        } catch (error) {
          return (error as Error).name;
        }
      }),
    ).toBe("SecurityError");
  }
  // Public resolution permits only the revision and preset placed in the published document.
  const query = new URLSearchParams({
    locale: "en",
    path: new URL(writes).pathname,
    key: "delta-rule-lab",
    revision: "1",
    preset: "rapid-erase",
  });
  expect((await request.get(web + "/api/interactive?" + query.toString())).status()).toBe(404);
  query.set("path", "/en/no-such-document");
  query.set("preset", "repeated-writes");
  expect((await request.get(web + "/api/interactive?" + query.toString())).status()).toBe(404);
});
