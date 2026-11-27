import { expect, type BrowserContext, type Page } from "@playwright/test";

export const cms = "http://127.0.0.1:3041";
export const web = "http://127.0.0.1:3040";

export async function useLoopbackOnly(context: BrowserContext) {
  await context.route(/.*/, (route) => {
    const url = new URL(route.request().url());
    return url.hostname === "127.0.0.1" ? route.continue() : route.abort();
  });
}

export async function submitSignIn(page: Page, email: string) {
  await page.goto(cms + "/en/admin/login");
  await page.getByLabel("Admin email").fill(email);
  await page.getByLabel("Login password").fill("fixture-password");
  await page.getByRole("button", { name: "Open studio" }).click();
}

export async function signIn(page: Page) {
  await submitSignIn(page, "owner@example.test");
  await expect(page).toHaveURL(cms + "/en/admin");
}

export async function interactivePublishButton(page: Page) {
  const publish = page.getByRole("button", { name: "Publish interactive", exact: true });
  await expect
    .poll(async () => {
      if ((await publish.isVisible()) && (await publish.isEnabled())) return true;
      const refresh = page.getByRole("button", { name: "Refresh status" });
      if (await refresh.isVisible()) await refresh.click();
      return (await publish.isVisible()) && (await publish.isEnabled());
    })
    .toBe(true);
  return publish;
}

export async function publishDocument(page: Page, key: string, title: string, preset?: string) {
  await page.goto(cms + "/en/admin/new");
  await page.getByLabel("Canonical key", { exact: true }).fill(key);
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Slug", { exact: true }).fill(key);
  await page.getByRole("combobox", { name: "Visibility", exact: true }).selectOption("PUBLIC");
  const editor = page.getByRole("textbox", { name: "Markdown source editor" });
  await editor.fill("# " + title + "\n\nA preserved Markdown paragraph.\n\n");
  await page
    .getByRole("combobox", { name: "Interactive revision" })
    .selectOption({ label: "Delta Rule Lab · Revision 1" });
  if (preset) {
    await page.getByRole("combobox", { name: "Interactive preset" }).selectOption(preset);
  }
  await page.getByRole("button", { name: "Insert interactive reference" }).click();
  await expect(editor).toContainText('::interactive{id="delta-rule-lab" revision="1"');
  if (preset) await expect(editor).toContainText('preset="' + preset + '"');
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.locator(".draft-result")).toBeVisible();
  return publishCmsDraft(page, key, key);
}

export async function publishCmsDraft(page: Page, key: string, slug: string, wasPrivate = false) {
  await page.goto(cms + "/en/admin");
  const item = page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: key, exact: true }) });
  async function clickWorkflow(name: string) {
    const action = item.getByRole("button", { name, exact: true });
    const [response] = await Promise.all([
      page.waitForResponse(
        (result) =>
          result.request().method() === "POST" && new URL(result.url()).pathname === "/en/admin",
      ),
      action.click(),
    ]);
    expect(response.status()).toBeLessThan(400);
    if (name !== "Publish") await expect(action).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveText("Workflow updated.");
  }
  if (wasPrivate) {
    const allow = item.getByRole("button", { name: "Allow public access", exact: true });
    await allow.click();
    await expect(item.getByRole("button", { name: "Make private", exact: true })).toBeVisible();
  }
  await clickWorkflow("Submit for review");
  await clickWorkflow("Approve revision");
  await clickWorkflow("Mark reviewed");
  const publish = item.getByRole("button", { name: "Publish", exact: true });
  await expect
    .poll(async () => {
      if (await publish.isVisible()) return true;
      await page.reload({ waitUntil: "domcontentloaded" });
      return publish.isVisible();
    })
    .toBe(true);
  await clickWorkflow("Publish");
  return web + "/en/" + slug;
}
