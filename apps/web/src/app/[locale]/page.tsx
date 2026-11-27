import type { Metadata } from "next";
import { Suspense } from "react";

import { LatestRecords } from "@/components/latest-records";
import { SiteHome } from "@/components/site-home";
import { getPublishedSiteConfiguration } from "@/lib/archive-api.server";
import { requireLocale } from "@/lib/routing";
import { siteCopy } from "@/lib/site-copy";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const locale = requireLocale((await params).locale);
  const { config } = await getPublishedSiteConfiguration(locale);
  return { title: "Marchivej · Minjae", description: config.hero.description };
}

export default async function LocaleHome({ params }: { params: Promise<{ locale: string }> }) {
  const locale = requireLocale((await params).locale);
  const copy = siteCopy(locale);
  const { config, contentPaths } = await getPublishedSiteConfiguration(locale);
  const latest = config.sections.find((section) => section.kind === "latest" && section.visible);
  const latestRecords = latest ? (
    <Suspense
      fallback={
        <section className="latest-section" aria-busy="true">
          <h2>{latest.title ?? copy.latest}</h2>
          <div
            className="record-skeleton"
            aria-label={locale === "ko" ? "글을 불러오는 중" : "Loading writing"}
          />
        </section>
      }
    >
      <LatestRecords locale={locale} section={latest} />
    </Suspense>
  ) : undefined;
  return (
    <SiteHome
      locale={locale}
      configuration={config}
      contentPaths={contentPaths}
      latestRecords={latestRecords}
    />
  );
}
