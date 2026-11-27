"use server";

import {
  LOCALES,
  interactiveKeyPattern,
  type InteractiveDraftInput,
  type InteractivePublishInput,
  type InteractiveRevision,
} from "@archive/contracts";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getAdminSession } from "@/lib/admin-auth.server";
import { ArchiveApiError, archiveApiRequest } from "@/lib/archive-api.server";
import { assertSameOriginAction } from "@/lib/csrf.server";
import { interactiveEditorRequestLimit } from "@/lib/interactive-preview";

export type InteractiveActionError =
  "invalid" | "largeFiles" | "unauthorized" | "conflict" | "unavailable";

const interactiveKey = new RegExp(interactiveKeyPattern);

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

export async function saveInteractiveDraft(
  _previous: InteractiveActionError | null,
  form: FormData,
): Promise<InteractiveActionError> {
  await assertSameOriginAction();
  const session = await getAdminSession();
  if (!session) return "unauthorized";

  const locale = LOCALES.find((candidate) => candidate === field(form, "locale"));
  const key = field(form, "key").trim();
  const title = field(form, "title").trim();
  if (!locale || !interactiveKey.test(key) || !title) return "invalid";

  let revision: InteractiveRevision;
  try {
    const presets = JSON.parse(field(form, "presets") || "{}") as InteractiveDraftInput["presets"];
    if (presets === null || typeof presets !== "object" || Array.isArray(presets)) return "invalid";
    const encodedBundle = field(form, "sourceBundle");
    const bundle = (
      encodedBundle ? JSON.parse(encodedBundle) : { html: field(form, "html") }
    ) as Pick<InteractiveDraftInput, "html" | "files"> | null;
    if (!bundle || typeof bundle.html !== "string" || !bundle.html.trim()) return "invalid";
    const { files } = bundle;
    if (files !== undefined && (!files || typeof files !== "object" || Array.isArray(files))) {
      return "invalid";
    }
    const draft: InteractiveDraftInput = {
      key,
      title,
      html: bundle.html,
      presets,
      ...(files && Object.keys(files).length ? { files } : {}),
    };
    const body = JSON.stringify(draft);
    if (Buffer.byteLength(body, "utf8") > interactiveEditorRequestLimit) return "largeFiles";
    revision = await archiveApiRequest<InteractiveRevision>("/v1/admin/interactives", {
      accessToken: session.accessToken,
      method: "POST",
      body,
    });
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof ArchiveApiError && error.status === 400))
      return "invalid";
    return "unavailable";
  }

  const query = new URLSearchParams({ key: revision.key, revision: String(revision.revision) });
  const page = "/" + locale + "/admin/interactives";
  revalidatePath(page);
  redirect(page + "?" + query.toString());
}

export async function publishInteractive(
  _previous: InteractiveActionError | null,
  form: FormData,
): Promise<InteractiveActionError> {
  await assertSameOriginAction();
  const session = await getAdminSession();
  if (!session) return "unauthorized";

  const locale = LOCALES.find((candidate) => candidate === field(form, "locale"));
  const key = field(form, "key");
  const revision = field(form, "revision");
  if (!locale || !interactiveKey.test(key) || !/^[1-9]\d*$/.test(revision)) return "invalid";

  const standalone = field(form, "standalone");
  if (standalone && standalone !== "true" && standalone !== "false") return "invalid";
  const input: InteractivePublishInput = standalone ? { standalone: standalone === "true" } : {};
  const query = new URLSearchParams({ key, revision });
  try {
    await archiveApiRequest(
      "/v1/admin/interactives/" + encodeURIComponent(key) + "/revisions/" + revision + "/publish",
      { accessToken: session.accessToken, method: "POST", body: JSON.stringify(input) },
    );
  } catch (error) {
    if (error instanceof ArchiveApiError && (error.status === 404 || error.status === 409))
      return "conflict";
    return "unavailable";
  }
  const page = "/" + locale + "/admin/interactives";
  revalidatePath(page);
  redirect(page + "?" + query.toString());
}
