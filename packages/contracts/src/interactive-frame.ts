import type { InteractiveArtifact } from "./index.js";

const interactivePolicy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** Use only as srcdoc of an opaque-origin iframe with sandbox="allow-scripts". */
export function createInteractiveSrcDoc({
  html,
  preset,
}: Pick<InteractiveArtifact, "html" | "preset">): string {
  const json = JSON.stringify(preset).replaceAll("<", "\\u003c");
  return [
    "<!doctype html>",
    '<meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    '<meta http-equiv="Content-Security-Policy" content="' + interactivePolicy + '">',
    '<script type="application/json" id="archive-interactive-preset">' + json + "</script>",
    html.replace(/^\s*<!doctype html\s*>/i, ""),
  ].join("\n");
}
