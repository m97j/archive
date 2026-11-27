import { expect, it } from "vitest";
import { createInteractiveSrcDoc } from "./interactive-frame.js";

it("encodes preset text as data and places CSP before the authored markup", () => {
  const html = "<!doctype html><title>Experiment</title><script>/* authored */</script>";
  const label = "</script><script>window.injected = true</script>";
  const result = createInteractiveSrcDoc({ html, preset: { label, erase: 0.25 } });
  const preset =
    /<script type="application\/json" id="archive-interactive-preset">([^<]+)<\/script>/.exec(
      result,
    );
  expect(preset).not.toBeNull();
  expect(JSON.parse(preset?.[1] ?? "{}")).toEqual({ label, erase: 0.25 });
  expect(result).not.toContain(label);
  expect(result.startsWith("<!doctype html>")).toBe(true);
  expect(result.match(/<!doctype html>/gi)).toHaveLength(1);
  expect(result.indexOf("Content-Security-Policy")).toBeLessThan(result.indexOf("/* authored */"));
  expect(result).toContain("default-src 'none'");
  expect(result).toContain("form-action 'none'");
});
