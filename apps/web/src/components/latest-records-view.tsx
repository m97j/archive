import type { Locale, PublicContentPage } from "@archive/contracts";

import type { SiteSection } from "../lib/site-configuration";
import { contentKindLabel, portfolioUrl, siteCopy } from "../lib/site-copy";
import { SiteLink } from "./site-link";

export function LatestRecordsView({
  locale,
  section,
  page,
  preview = false,
}: {
  locale: Locale;
  section?: SiteSection;
  page?: PublicContentPage;
  preview?: boolean;
}) {
  const copy = siteCopy(locale);
  return (
    <section className="latest-section" aria-labelledby="latest-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">{section?.eyebrow ?? copy.latestEyebrow}</p>
          <h2 id="latest-heading">{section?.title ?? copy.latest}</h2>
        </div>
        <SiteLink className="text-link" href={`/${locale}/archive`} preview={preview}>
          {copy.allRecords} <span aria-hidden="true">→</span>
        </SiteLink>
      </div>
      {page?.items.length ? (
        <ol className="record-list">
          {page.items.map((item) => (
            <li key={item.contentId}>
              <span className="record-kind">{contentKindLabel(item.kind, locale)}</span>
              <SiteLink href={item.path} preview={preview}>
                {item.title}
                <span aria-hidden="true">↗</span>
              </SiteLink>
              <time dateTime={item.publishedAt}>
                {new Intl.DateTimeFormat(locale, {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                }).format(new Date(item.publishedAt))}
              </time>
            </li>
          ))}
        </ol>
      ) : (
        <div className="notebook-empty">
          <span className="notebook-icon" aria-hidden="true">
            ↳
          </span>
          <p className="notice-title">{page || preview ? copy.homeEmpty : copy.homeUnavailable}</p>
          <SiteLink href={portfolioUrl(locale)} preview={preview}>
            {copy.fallback} <span aria-hidden="true">↗</span>
          </SiteLink>
        </div>
      )}
      <nav className="collection-dock" aria-label={copy.space}>
        {(["RESEARCH", "DOCS", "LOGS"] as const).map((space) => (
          <SiteLink key={space} href={`/${locale}/archive?space=${space}`} preview={preview}>
            {copy.spaces[space]} <span aria-hidden="true">↗</span>
          </SiteLink>
        ))}
      </nav>
    </section>
  );
}
