import { compileDocument } from "@archive/content-engine";
import { LOCALES, type InteractiveArtifact, type Locale } from "@archive/contracts";
import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin-auth.server";
import { ArchiveApiError, getAdminInteractiveRevision } from "@/lib/archive-api.server";
import { acceptsOrigin } from "@/lib/csrf.server";
import { interactivePreparedHtml, interactivePreviewKey } from "@/lib/interactive-preview";

const maxInteractivePreviews = 8;

export async function POST(request: Request) {
  if (!acceptsOrigin(request.headers.get("origin"), request.url))
    return NextResponse.json({ error: "Same-origin request required" }, { status: 403 });
  if (request.headers.get("content-type")?.split(";", 1)[0] !== "application/json")
    return NextResponse.json({ error: "JSON required" }, { status: 415 });
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > 200_000)
      return NextResponse.json({ error: "Preview too large" }, { status: 413 });
    const input = JSON.parse(text) as { source?: unknown; locale?: unknown };
    if (typeof input.source !== "string" || !LOCALES.includes(input.locale as Locale))
      return NextResponse.json({ error: "Invalid preview" }, { status: 400 });
    const document = await compileDocument(input.source, { locale: input.locale as Locale });
    const interactiveBlocks = new Map(
      document.blocks.flatMap((block) =>
        block.type === "interactive"
          ? [[interactivePreviewKey(block.key, block.revision, block.preset), block] as const]
          : [],
      ),
    );
    const previews = await Promise.all(
      [...interactiveBlocks].slice(0, maxInteractivePreviews).map(async ([previewKey, block]) => {
        try {
          const revision = await getAdminInteractiveRevision(
            session.accessToken,
            block.key,
            block.revision,
          );
          if (revision.status !== "PUBLISHED") return [];
          const prepared = interactivePreparedHtml(revision);
          if (prepared === undefined) return [];
          const preset = block.preset;
          if (preset && !Object.hasOwn(revision.presets, preset)) return [];
          const artifact: InteractiveArtifact = {
            title: revision.title,
            html: prepared,
            preset: preset ? (revision.presets[preset] ?? {}) : {},
          };
          return [[previewKey, artifact]] as const;
        } catch (error) {
          if (error instanceof ArchiveApiError && error.status === 404) return [];
          throw error;
        }
      }),
    );
    const interactives = Object.fromEntries(previews.flat());
    return NextResponse.json(
      { html: document.html, ...(Object.keys(interactives).length ? { interactives } : {}) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "Preview could not be compiled" }, { status: 400 });
  }
}
