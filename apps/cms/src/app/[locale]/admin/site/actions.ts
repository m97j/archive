"use server";

import {
  LOCALES,
  type PublishSiteConfigurationInput,
  type SaveSiteConfigurationInput,
  type SiteConfiguration,
} from "@archive/contracts";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getAdminSession } from "@/lib/admin-auth.server";
import { ArchiveApiError, archiveApiRequest } from "@/lib/archive-api.server";
import { assertSameOriginAction } from "@/lib/csrf.server";
import { getAdminSiteConfiguration, siteRevisionId } from "@/lib/site-config.server";

export type SiteConfigError =
  "invalid" | "stale" | "invalidTarget" | "unauthorized" | "unavailable";

const field = (form: FormData, key: string) => {
  const item = form.get(key);
  return typeof item === "string" ? item : "";
};

function optionalRevision(form: FormData, key: string) {
  const value = field(form, key);
  return value === "" ? null : value;
}

function errorCode(error: unknown, semanticError: "invalid" | "invalidTarget"): SiteConfigError {
  if (error instanceof ArchiveApiError) {
    if (error.status === 401 || error.status === 403) return "unauthorized";
    if (error.status === 404 || error.status === 409) return "stale";
    if (error.status === 400 || error.status === 413) return "invalid";
    if (error.status === 422) return semanticError;
  }
  return "unavailable";
}

export async function saveSiteDraft(
  _previous: SiteConfigError | null,
  form: FormData,
): Promise<SiteConfigError> {
  await assertSameOriginAction();
  const session = await getAdminSession();
  if (!session) return "unauthorized";
  const locale = LOCALES.find((candidate) => candidate === field(form, "locale"));
  const expectedDraftRevisionId = optionalRevision(form, "expectedDraftRevisionId");
  const encoded = field(form, "config");
  if (
    !locale ||
    (expectedDraftRevisionId && !siteRevisionId.test(expectedDraftRevisionId)) ||
    Buffer.byteLength(encoded, "utf8") > 100_000
  )
    return "invalid";
  let config: SiteConfiguration;
  try {
    config = JSON.parse(encoded) as SiteConfiguration;
    if (!config || typeof config !== "object" || Array.isArray(config)) return "invalid";
  } catch {
    return "invalid";
  }
  const payload: SaveSiteConfigurationInput = { config, expectedDraftRevisionId };
  try {
    await archiveApiRequest(`/v1/admin/site-config/${locale}/drafts`, {
      accessToken: session.accessToken,
      method: "POST",
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return errorCode(error, "invalid");
  }
  const page = `/${locale}/admin/site`;
  revalidatePath(page);
  redirect(page + "?result=saved");
}

export async function publishSiteConfiguration(
  _previous: SiteConfigError | null,
  form: FormData,
): Promise<SiteConfigError> {
  await assertSameOriginAction();
  const session = await getAdminSession();
  if (!session) return "unauthorized";
  const locale = LOCALES.find((candidate) => candidate === field(form, "locale"));
  const revisionId = field(form, "revisionId");
  const expectedDraftRevisionId = optionalRevision(form, "expectedDraftRevisionId");
  const expectedPublishedRevisionId = optionalRevision(form, "expectedPublishedRevisionId");
  const candidate = field(form, "publicationChoice");
  if (
    !locale ||
    !siteRevisionId.test(revisionId) ||
    (expectedDraftRevisionId && !siteRevisionId.test(expectedDraftRevisionId)) ||
    (expectedPublishedRevisionId && !siteRevisionId.test(expectedPublishedRevisionId)) ||
    (candidate && !siteRevisionId.test(candidate))
  )
    return "invalid";
  try {
    const payload: PublishSiteConfigurationInput = {
      revisionId,
      expectedDraftRevisionId,
      expectedPublishedRevisionId,
    };
    if (candidate) {
      const current = await getAdminSiteConfiguration(locale, session.accessToken, revisionId);
      const ready = current.pendingPublications.find(
        ({ input }) => input.localizedRevisionId === candidate,
      );
      if (!ready) return "invalidTarget";
      payload.publication = ready.input;
    }
    await archiveApiRequest(`/v1/admin/site-config/${locale}/publish`, {
      accessToken: session.accessToken,
      method: "POST",
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return errorCode(error, "invalidTarget");
  }
  const page = `/${locale}/admin/site`;
  revalidatePath(page);
  redirect(page + "?" + new URLSearchParams({ result: "published", revisionId }).toString());
}
