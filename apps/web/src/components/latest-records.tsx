import type { Locale, PublicContentPage } from "@archive/contracts";

import { listPublicDocuments } from "@/lib/archive-api.server";
import type { SiteSection } from "../lib/site-configuration";
import { LatestRecordsView } from "./latest-records-view";

export async function LatestRecords({ locale, section }: { locale: Locale; section: SiteSection }) {
  let page: PublicContentPage | undefined;
  try {
    page = await listPublicDocuments({ locale, limit: section.limit ?? 4 });
  } catch {
    /* Static portfolio remains readable if the document service is unavailable. */
  }
  return <LatestRecordsView locale={locale} section={section} {...(page ? { page } : {})} />;
}
