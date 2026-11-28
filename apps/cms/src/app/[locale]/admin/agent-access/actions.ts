"use server";

import { LOCALES } from "@archive/contracts";
import { revalidatePath } from "next/cache";

import { getAdminSession } from "@/lib/admin-auth.server";
import {
  agentGrantScopes,
  type AgentGrant,
  type AgentGrantError,
  type IssueAgentGrantResult,
} from "@/lib/agent-grants";
import { ArchiveApiError, archiveApiRequest } from "@/lib/archive-api.server";
import { assertSameOriginAction } from "@/lib/csrf.server";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^arc_job_[A-Za-z0-9_-]{43}$/;

function field(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function errorCode(error: unknown): AgentGrantError {
  if (error instanceof ArchiveApiError) {
    if (error.status === 401 || error.status === 403) return "unauthorized";
    if ([400, 404, 409, 422].includes(error.status)) return "invalid";
  }
  return "unavailable";
}

export async function issueAgentGrant(form: FormData): Promise<IssueAgentGrantResult> {
  await assertSameOriginAction();
  const session = await getAdminSession();
  if (!session) return { status: "unauthorized" };

  const locale = LOCALES.find((value) => value === field(form, "locale"));
  const label = field(form, "label");
  const scope = agentGrantScopes.find((value) => value === field(form, "scope"));
  const contentId = field(form, "contentId");
  const minutes = field(form, "expiresInMinutes");
  const expiresInMinutes = Number(minutes);
  if (
    !locale ||
    !scope ||
    !label ||
    label.length > 80 ||
    label.includes("\0") ||
    !/^\d{1,3}$/.test(minutes) ||
    expiresInMinutes < 5 ||
    expiresInMinutes > 120 ||
    (scope === "REVISE_DOCUMENT" ? !uuid.test(contentId) : Boolean(contentId))
  ) {
    return { status: "invalid" };
  }
  try {
    const result = await archiveApiRequest<{ grant: AgentGrant; token: string }>(
      "/v1/admin/agent-grants",
      {
        accessToken: session.accessToken,
        method: "POST",
        body: JSON.stringify({
          label,
          scope,
          expiresInMinutes,
          ...(contentId ? { contentId } : {}),
        }),
      },
    );
    revalidatePath(`/${locale}/admin/agent-access`);
    if (!tokenPattern.test(result.token) || !Number.isFinite(Date.parse(result.grant.expiresAt))) {
      return { status: "unavailable" };
    }
    // Only this mutation response carries the raw token. Listing and revoke return metadata.
    return { status: "issued", token: result.token, expiresAt: result.grant.expiresAt };
  } catch (error) {
    return { status: errorCode(error) };
  }
}

export async function revokeAgentGrant(
  _previous: AgentGrantError | null,
  form: FormData,
): Promise<AgentGrantError | null> {
  await assertSameOriginAction();
  const session = await getAdminSession();
  if (!session) return "unauthorized";
  const locale = LOCALES.find((value) => value === field(form, "locale"));
  const id = field(form, "grantId");
  if (!locale || !uuid.test(id)) return "invalid";

  try {
    await archiveApiRequest<AgentGrant>(`/v1/admin/agent-grants/${id}/revoke`, {
      accessToken: session.accessToken,
      method: "POST",
    });
  } catch (error) {
    return errorCode(error);
  }
  revalidatePath(`/${locale}/admin/agent-access`);
  return null;
}
