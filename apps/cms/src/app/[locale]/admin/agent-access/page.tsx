import type { AdminContentPage } from "@archive/contracts";
import { redirect } from "next/navigation";

import { IssueAgentGrantForm, RevokeAgentGrantButton } from "@/components/agent-grant-form";
import { getAdminSession } from "@/lib/admin-auth.server";
import { agentGrantCopy, formatAgentGrantExpiry, type AgentGrant } from "@/lib/agent-grants";
import { archiveApiRequest } from "@/lib/archive-api.server";
import { requireLocale } from "@/lib/routing";

export const dynamic = "force-dynamic";

async function listAgentGrants(accessToken: string) {
  const { items } = await archiveApiRequest<{ items: AgentGrant[] }>("/v1/admin/agent-grants", {
    accessToken,
  });
  const evaluatedAt = Date.now();
  return items.map((grant) => {
    const status: "revoked" | "expired" | "active" = grant.revokedAt
      ? "revoked"
      : Date.parse(grant.expiresAt) <= evaluatedAt
        ? "expired"
        : "active";
    return { grant, status };
  });
}

export default async function AgentAccessPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = requireLocale((await params).locale);
  const session = await getAdminSession();
  if (!session) redirect(`/${locale}/admin/login`);

  const copy = agentGrantCopy(locale);
  const [grants, documents] = await Promise.all([
    listAgentGrants(session.accessToken).catch(() => null),
    archiveApiRequest<AdminContentPage>("/v1/admin/contents?limit=100", {
      accessToken: session.accessToken,
    }).catch(() => null),
  ]);
  const choices = (documents?.items ?? []).flatMap((document) => {
    if (document.archivedAt || !document.latestRevision?.translations.length) return [];
    const title = document.latestRevision.translations.find(
      ({ locale: language }) => language === locale,
    )?.title;
    return [
      {
        id: document.id,
        label: title ? `${title} — ${document.canonicalKey}` : document.canonicalKey,
      },
    ];
  });
  const documentLabels = new Map(choices.map(({ id, label }) => [id, label]));

  return (
    <section className="admin-page">
      <header className="admin-heading">
        <h1>{copy.title}</h1>
        <p>{copy.summary}</p>
      </header>
      {grants ? (
        <>
          <IssueAgentGrantForm locale={locale} documents={choices} />
          <section aria-labelledby="issued-agent-grants">
            <h2 id="issued-agent-grants">{copy.list}</h2>
            {grants.length ? (
              <div className="workflow-list">
                {grants.map(({ grant, status }) => (
                  <article className="workflow-card" key={grant.id}>
                    <header>
                      <div>
                        <span>{copy.scopes[grant.scope]}</span>
                        <h3>{grant.label}</h3>
                      </div>
                      <span className={status === "active" ? "status status-approved" : "status"}>
                        {copy[status]}
                      </span>
                    </header>
                    <div className="workflow-meta">
                      <span>
                        {copy.expiresAt}{" "}
                        <time dateTime={grant.expiresAt}>
                          {formatAgentGrantExpiry(locale, grant.expiresAt)}
                        </time>
                      </span>
                      {grant.contentId ? (
                        <span>{documentLabels.get(grant.contentId) ?? grant.contentId}</span>
                      ) : null}
                    </div>
                    {status === "active" ? (
                      <div className="workflow-actions">
                        <RevokeAgentGrantButton locale={locale} id={grant.id} />
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : (
              <p className="empty-state">{copy.empty}</p>
            )}
          </section>
        </>
      ) : (
        <p className="error" role="alert">
          {copy.errors.unavailable}
        </p>
      )}
    </section>
  );
}
