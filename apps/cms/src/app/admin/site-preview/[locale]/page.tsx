import type { PublicContentPage } from "@archive/contracts";
import { notFound, redirect } from "next/navigation";

import { getAdminSession } from "@/lib/admin-auth.server";
import { ArchiveApiError, archiveApiRequest } from "@/lib/archive-api.server";
import { displaySerif } from "@/lib/fonts";
import { requireLocale } from "@/lib/routing";
import { siteConfigCopy } from "@/lib/site-config-copy";
import { getAdminSiteConfiguration, siteRevisionId } from "@/lib/site-config.server";
import { LatestRecordsView } from "../../../../../../web/src/components/latest-records-view";
import { SiteHeaderFrame } from "../../../../../../web/src/components/site-header-frame";
import { SiteHome } from "../../../../../../web/src/components/site-home";
import "../../../../../../web/src/app/globals.css";

export const dynamic = "force-dynamic";

export default async function SitePreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ revisionId?: string; device?: string }>;
}) {
  const locale = requireLocale((await params).locale);
  const session = await getAdminSession();
  if (!session) redirect(`/${locale}/admin/login`);
  const copy = siteConfigCopy(locale);
  const { revisionId, device } = await searchParams;
  if (
    revisionId !== undefined &&
    (typeof revisionId !== "string" || !siteRevisionId.test(revisionId))
  )
    notFound();
  const snapshot = await getAdminSiteConfiguration(locale, session.accessToken, revisionId).catch(
    (error: unknown) => {
      if (revisionId && error instanceof ArchiveApiError && error.status === 404) notFound();
      return undefined;
    },
  );
  if (!snapshot) return <p role="alert">{copy.previewUnavailable}</p>;

  const latest = snapshot.config.sections.find(
    (section) => section.kind === "latest" && section.visible,
  );
  const records = latest
    ? await archiveApiRequest<PublicContentPage>(
        "/v1/public/contents?" +
          new URLSearchParams({
            locale,
            limit: String(latest.limit ?? 4),
          }).toString(),
      ).catch(() => undefined)
    : undefined;
  return (
    <div className={`site-shell ${displaySerif.variable}`} lang={locale}>
      <SiteHeaderFrame
        locale={locale}
        configuration={snapshot.config}
        contentPaths={snapshot.contentPaths}
        preview
        {...(device === "mobile" ? { previewMobile: true } : {})}
      />
      <main>
        <SiteHome
          locale={locale}
          configuration={snapshot.config}
          contentPaths={snapshot.contentPaths}
          preview
          {...(latest
            ? {
                latestRecords: (
                  <LatestRecordsView
                    locale={locale}
                    section={latest}
                    preview
                    {...(records ? { page: records } : {})}
                  />
                ),
              }
            : {})}
        />
      </main>
    </div>
  );
}
