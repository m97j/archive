import { expect, it } from "vitest";
import { prepareInteractiveHtml } from "../src/jobs/run-interactive.js";

it("preserves a previously supported standalone HTML source without files", async () => {
  const source = '<!doctype html><script>document.body.textContent = "archive";</script>';
  expect(await prepareInteractiveHtml(source)).toBe(source);
});

it("bundles uploaded JS modules, scripts, and CSS from the isolated source archive", async () => {
  const source = [
    '<link rel="stylesheet" href="./lab.css" media="screen">',
    '<script src="./startup.js"></script>',
    '<script type="module">import { total } from "./math.js"; window.total = total;</script>',
    "<main>Lab</main>",
  ].join("\n");
  const html = await prepareInteractiveHtml(source, {
    "lab.css": '@import "./palette.css"; main { color: var(--ink) }',
    "palette.css": ":root { --ink: rebeccapurple }",
    "startup.js": 'window.boot = "started";',
    "math.js": 'import { step } from "./steps.js"; export const total = step + 2;',
    "steps.js": "export const step = 3;",
  });
  expect(html).toContain('<style media="screen">');
  expect(html).toContain("--ink: rebeccapurple");
  expect(html).toContain('window.boot = "started";');
  expect(html).toContain("window.total = total");
  expect(html).not.toContain("<link");
  expect(html).not.toContain("src=");
  expect(html).not.toMatch(/import["\s]|@import/);
});

it.each(["https://example.test/script.js", "../file.js", "/local.js", "react", "./missing.js"])(
  "rejects a module import outside the uploaded files: %s",
  async (name) => {
    const source = '<script type="module">import "' + name + '"</script>';
    await expect(
      prepareInteractiveHtml(source, { "valid.js": "export const sample = 1" }),
    ).rejects.toThrow();
  },
);

it("rejects undeclared stylesheet references", async () => {
  await expect(
    prepareInteractiveHtml('<link rel="stylesheet" href="../missing.css">', {
      "valid.css": "body {}",
    }),
  ).rejects.toThrow("INVALID_INTERACTIVE_FILE_PATH");
});

it("bounds expanded output before repeatedly copying uploaded scripts to a document", async () => {
  const source = '<script src="./large.js"></script>'.repeat(5);
  await expect(
    prepareInteractiveHtml(source, { "large.js": "//" + "a".repeat(180_000) }),
  ).rejects.toThrow("INTERACTIVE_ARTIFACT_TOO_LARGE");
});
