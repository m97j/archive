import { interactiveFilePattern, interactiveSourceByteLimit } from "@archive/contracts";
import { build, type Plugin } from "esbuild";
import { parse, serializeOuter, type DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
type Extension = "js" | "css";

const filePattern = new RegExp(interactiveFilePattern);
const maxReplacements = 32;
const virtualEntry = "archive:entry";
const virtualNamespace = "archive-interactive";

function uploadedFileName(raw: string): string {
  const name = raw.startsWith("./") ? raw.slice(2) : raw;
  if (!filePattern.test(name)) throw new Error("INVALID_INTERACTIVE_FILE_PATH");
  return name;
}

async function bundle(
  files: Map<string, string>,
  source: string,
  extension: Extension,
  entryName = virtualEntry,
): Promise<string> {
  const virtualFiles: Plugin = {
    name: "archive-interactive-files",
    setup(api) {
      api.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return { path: entryName, namespace: virtualNamespace };
        if (extension === "css" && args.kind === "url-token" && args.path.startsWith("data:")) {
          return { path: args.path, external: true };
        }
        // Never fall through to esbuild's host filesystem, package, or URL resolution.
        const name = uploadedFileName(args.path);
        if (
          (extension === "js" && !args.path.startsWith("./")) ||
          !name.endsWith("." + extension) ||
          !files.has(name)
        ) {
          return { errors: [{ text: "Only uploaded relative files can be bundled" }] };
        }
        return { path: name, namespace: virtualNamespace };
      });
      api.onLoad({ filter: /.*/, namespace: virtualNamespace }, (args) => {
        const contents = args.path === entryName ? source : files.get(args.path);
        if (contents === undefined) return { errors: [{ text: "Missing uploaded file" }] };
        return { contents, loader: extension };
      });
    },
  };

  const result = await build({
    entryPoints: [entryName],
    outfile: "archive-interactive." + extension,
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    target: "es2022",
    legalComments: "inline",
    charset: "utf8",
    logLevel: "silent",
    tsconfigRaw: {},
    plugins: [virtualFiles],
  });
  const output = result.outputFiles[0];
  if (!output || result.outputFiles.length !== 1) throw new Error("INTERACTIVE_BUNDLE_OUTPUT");
  return output.text;
}

function attribute(element: Element, name: string): string | undefined {
  return element.attrs.find((item) => item.name === name)?.value;
}

function rawText(element: Element): string {
  return element.childNodes
    .filter(
      (child): child is DefaultTreeAdapterTypes.TextNode =>
        "value" in child && child.nodeName === "#text",
    )
    .map((child) => child.value)
    .join("");
}

function inlineText(element: Element, source: string, tag: "script" | "style"): string {
  const safe = source.replace(new RegExp("</" + tag, "gi"), (endTag) => "<\\/" + endTag.slice(2));
  element.childNodes = [{ nodeName: "#text", value: safe, parentNode: element }];
  return serializeOuter(element);
}

async function bundleElement(
  element: Element,
  files: Map<string, string>,
): Promise<string | undefined> {
  if (element.tagName === "script" && element.namespaceURI === "http://www.w3.org/1999/xhtml") {
    const type = attribute(element, "type")?.trim().toLowerCase();
    const src = attribute(element, "src");
    if (type === "importmap") throw new Error("CUSTOM_INTERACTIVE_IMPORT_MAP");
    if (src === undefined && type !== "module") return undefined;
    let name: string | undefined;
    let content = rawText(element);
    if (src !== undefined) {
      name = uploadedFileName(src);
      const file = name.endsWith(".js") ? files.get(name) : undefined;
      if (file === undefined) throw new Error("MISSING_INTERACTIVE_SCRIPT");
      if (
        type !== "module" &&
        (attribute(element, "async") !== undefined || attribute(element, "defer") !== undefined)
      ) {
        throw new Error("INTERACTIVE_CLASSIC_SCRIPT_SCHEDULING");
      }
      element.attrs = element.attrs.filter(
        (item) => !["src", "integrity", "crossorigin"].includes(item.name),
      );
      content = file;
    }
    return inlineText(
      element,
      type === "module" ? await bundle(files, content, "js", name) : content,
      "script",
    );
  }

  if (
    element.tagName === "link" &&
    attribute(element, "rel")?.toLowerCase().split(/\s+/).includes("stylesheet")
  ) {
    const name = uploadedFileName(attribute(element, "href") ?? "");
    const content = name.endsWith(".css") ? files.get(name) : undefined;
    if (content === undefined) throw new Error("MISSING_INTERACTIVE_STYLESHEET");
    element.tagName = "style";
    element.nodeName = "style";
    element.attrs = element.attrs.filter((item) => item.name === "media" || item.name === "title");
    return inlineText(element, await bundle(files, content, "css", name), "style");
  }
  if (element.tagName === "style" && rawText(element).includes("@import")) {
    return inlineText(element, await bundle(files, rawText(element), "css"), "style");
  }
  return undefined;
}

export async function bundleInteractiveFiles(
  html: string,
  files: Record<string, string>,
): Promise<string> {
  const uploaded = new Map(Object.entries(files));
  if (uploaded.size === 0) return html;
  if (
    uploaded.size > 12 ||
    [...uploaded].some(([name, source]) => !filePattern.test(name) || source.includes("\0"))
  ) {
    throw new Error("INVALID_INTERACTIVE_FILES");
  }
  const totalBytes = [...uploaded.values()].reduce(
    (size, source) => size + Buffer.byteLength(source, "utf8"),
    Buffer.byteLength(html, "utf8"),
  );
  if (totalBytes > interactiveSourceByteLimit) throw new Error("INTERACTIVE_SOURCE_TOO_LARGE");

  let outputBytes = Buffer.byteLength(html, "utf8");
  const patches: { start: number; end: number; text: string }[] = [];
  async function visit(node: Node) {
    if ("tagName" in node && node.sourceCodeLocation) {
      const replacement = await bundleElement(node, uploaded);
      if (replacement !== undefined) {
        const { startOffset, endOffset } = node.sourceCodeLocation;
        outputBytes +=
          Buffer.byteLength(replacement, "utf8") -
          Buffer.byteLength(html.slice(startOffset, endOffset), "utf8");
        if (outputBytes > interactiveSourceByteLimit)
          throw new Error("INTERACTIVE_ARTIFACT_TOO_LARGE");
        if (patches.length >= maxReplacements) throw new Error("TOO_MANY_INTERACTIVE_TAGS");
        patches.push({ start: startOffset, end: endOffset, text: replacement });
        return;
      }
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) await visit(child);
    }
  }
  await visit(parse(html, { sourceCodeLocationInfo: true }));

  let output = html;
  for (const patch of patches.sort((left, right) => right.start - left.start)) {
    output = output.slice(0, patch.start) + patch.text + output.slice(patch.end);
  }
  return output;
}
