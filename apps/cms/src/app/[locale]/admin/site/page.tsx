import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LOCALES } from "@archive/contracts";

import { SiteConfigEditor } from "@/components/site-config-editor";
import styles from "@/components/site-config-editor.module.css";
import { getAdminSession } from "@/lib/admin-auth.server";
import { ArchiveApiError, listAdminContents } from "@/lib/archive-api.server";
import { requireLocale } from "@/lib/routing";
import { siteConfigCopy } from "@/lib/site-config-copy";
import { getAdminSiteConfiguration, siteRevisionId } from "@/lib/site-config.server";

export const dynamic = "force-dynamic";

export default async function SitePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ revisionId?: string; result?: string }>;
}) {
  const locale = requireLocale((await params).locale);
  const session = await getAdminSession();
  if (!session) redirect(`/${locale}/admin/login`);
  const copy = siteConfigCopy(locale);
  const query = await searchParams;
  if (
    query.revisionId !== undefined &&
    (typeof query.revisionId !== "string" || !siteRevisionId.test(query.revisionId))
  )
    notFound();

  const state = getAdminSiteConfiguration(locale, session.accessToken, query.revisionId).catch(
    (error: unknown) => {
      if (query.revisionId && error instanceof ArchiveApiError && error.status === 404) notFound();
      return undefined;
    },
  );
  const [snapshot, contents] = await Promise.all([
    state,
    listAdminContents(session.accessToken).catch(() => ({ items: [] })),
  ]);
  const selectedId =
    query.revisionId ?? snapshot?.draftRevisionId ?? snapshot?.publishedRevisionId ?? null;
  const page = `/${locale}/admin/site`;
  const choices = new Map(
    contents.items.map((item) => {
      const title =
        item.latestRevision?.translations.find((translation) => translation.locale === locale)
          ?.title ?? item.canonicalKey;
      const path = snapshot?.contentPaths[item.id];
      const label = path
        ? `${title} — ${path}`
        : item.visibility === "PRIVATE"
          ? `${title} — ${copy.unpublished}`
          : title;
      return [item.id, { id: item.id, label }] as const;
    }),
  );
  if (snapshot) {
    for (const [id, path] of Object.entries(snapshot.contentPaths)) {
      if (!choices.has(id)) choices.set(id, { id, label: path });
    }
    for (const { label, input } of snapshot.pendingPublications) {
      choices.set(input.contentId, { id: input.contentId, label });
    }
  }

  return (
    <section className="admin-page">
      <header className="admin-heading">
        <h1>{copy.title}</h1>
        <p>{copy.summary}</p>
      </header>
      <nav aria-label={locale === "ko" ? "편집 언어" : "Editing locale"}>
        <ul className={styles.localeChooser}>
          {LOCALES.map((candidate) => (
            <li key={candidate}>
              <Link
                href={`/${candidate}/admin/site`}
                hrefLang={candidate}
                aria-current={candidate === locale ? "page" : undefined}
              >
                {candidate === "ko"
                  ? "한국어"
                  : candidate === "en"
                    ? "English"
                    : candidate.toUpperCase()}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {snapshot ? (
        <>
          {query.result === "saved" && snapshot.draftRevisionId ? (
            <p className="workflow-notice" role="status">
              {copy.saved}
            </p>
          ) : null}
          {query.result === "published" &&
          selectedId &&
          snapshot.publishedRevisionId === selectedId ? (
            <p className="workflow-notice" role="status">
              {copy.publishedMessage}
            </p>
          ) : null}
          <nav className={styles.panel} aria-label={copy.history}>
            <h2>{copy.history}</h2>
            {snapshot.revisions.length ? (
              <>
                {query.revisionId ? <Link href={page}>{copy.newDraft}</Link> : null}
                <ul className={styles.history}>
                  {snapshot.revisions.map((revision) => (
                    <li key={revision.id}>
                      <Link
                        href={`${page}?revisionId=${revision.id}`}
                        aria-current={selectedId === revision.id ? "page" : undefined}
                      >
                        {copy.version} {revision.number}
                      </Link>
                      {revision.id === snapshot.publishedRevisionId ? (
                        <span className="status status-published">{copy.published}</span>
                      ) : null}
                      {revision.id === snapshot.draftRevisionId ? (
                        <span className="status">{copy.draft}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>{copy.defaults}</p>
            )}
          </nav>
          <SiteConfigEditor
            key={`${locale}:${selectedId}:${snapshot.draftRevisionId}:${snapshot.publishedRevisionId}`}
            locale={locale}
            snapshot={snapshot}
            selectedId={selectedId}
            choices={[...choices.values()]}
          />
        </>
      ) : (
        <p className="studio-error" role="alert">
          {copy.unavailable}
        </p>
      )}
    </section>
  );
}
