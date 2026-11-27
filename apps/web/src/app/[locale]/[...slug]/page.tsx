import type { Metadata } from "next";
import {
  createInteractiveSrcDoc,
  interactiveKeyPattern,
  isReservedPublicationPath,
  type Locale,
  type PublicDocument,
} from "@archive/contracts";
import Link from "next/link";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { cache, Suspense } from "react";

import { DocumentEnhancer } from "@/components/document-enhancer";
import { DocumentRecommendations } from "@/components/document-recommendations";
import { DocumentToc } from "@/components/document-toc";
import { getStandaloneInteractive, resolvePublicDocument } from "@/lib/archive-api.server";
import { getDocumentRecommendations } from "@/lib/document-recommendations.server";
import { requireLocale } from "@/lib/routing";
import { contentKindLabel, siteCopy } from "@/lib/site-copy";

type PageParams = Promise<{ locale: string; slug: string[] }>;

async function Recommendations({ document, locale }: { document: PublicDocument; locale: Locale }) {
  return (
    <DocumentRecommendations
      key={`${document.contentId}:${document.artifact.sourceHash}`}
      locale={locale}
      recommendations={await getDocumentRecommendations(document)}
    />
  );
}

const interactiveKey = new RegExp(interactiveKeyPattern);
const loadStandalone = cache(getStandaloneInteractive);

async function load(params: PageParams) {
  const values = await params;
  const locale = requireLocale(values.locale);
  const path = "/" + locale + "/" + values.slug.join("/");
  if (isReservedPublicationPath(path)) notFound();
  const result = await resolvePublicDocument(locale, path);
  // Published documents and redirect history retain priority over the experiments namespace.
  const key = values.slug[1];
  const standalone =
    result === undefined &&
    values.slug.length === 2 &&
    values.slug[0] === "labs" &&
    key !== undefined &&
    interactiveKey.test(key)
      ? await loadStandalone(key)
      : undefined;
  return { locale, result, standalone };
}

export async function generateMetadata({ params }: { params: PageParams }): Promise<Metadata> {
  const { result, standalone } = await load(params);
  if (standalone) return { title: standalone.title };
  return result?.type === "document"
    ? { title: result.title, description: result.description }
    : {};
}

export default async function DocumentPage({ params }: { params: PageParams }) {
  const { locale, result, standalone } = await load(params);
  if (standalone) {
    return (
      <article className="document-page interactive-standalone">
        <nav className="breadcrumbs" aria-label={locale === "ko" ? "현재 위치" : "Breadcrumb"}>
          <Link href={"/" + locale + "/archive"}>{siteCopy(locale).allRecords}</Link>
          <span aria-hidden="true">/</span>
          <span>{locale === "ko" ? "인터랙티브 실험" : "Interactive lab"}</span>
        </nav>
        <header>
          <h1>{standalone.title}</h1>
        </header>
        <div className="render-block interactive">
          <iframe
            title={standalone.title}
            srcDoc={createInteractiveSrcDoc(standalone)}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
          />
        </div>
      </article>
    );
  }
  if (!result) notFound();
  if (result.type === "redirect") {
    if (result.status === 301 || result.status === 308) permanentRedirect(result.toPath);
    redirect(result.toPath);
  }
  const copy = siteCopy(locale);
  return (
    <article
      className="document-page"
      data-analytics-path={result.path}
      data-analytics-title={result.title}
      data-analytics-document="true"
    >
      <nav className="breadcrumbs" aria-label={locale === "ko" ? "현재 위치" : "Breadcrumb"}>
        <Link href={`/${locale}`}>{copy.home}</Link>
        <span aria-hidden="true">/</span>
        <Link href={`/${locale}/archive`}>{copy.allRecords}</Link>
      </nav>
      <header>
        <p className="eyebrow">{contentKindLabel(result.kind, locale)}</p>
        <h1>{result.title}</h1>
        {result.description ? <p>{result.description}</p> : null}
        <div className="document-meta">
          <span>
            {copy.revision} {result.revisionNumber}
          </span>
          <time dateTime={result.publishedAt}>
            {copy.published}{" "}
            {new Intl.DateTimeFormat(result.locale, { dateStyle: "long" }).format(
              new Date(result.publishedAt),
            )}
          </time>
        </div>
      </header>
      <div className={`document-body${result.artifact.toc.length ? " has-toc" : ""}`}>
        <DocumentToc locale={locale} headings={result.artifact.toc} />
        <div
          className="prose"
          data-compiled-document
          data-public-content-id={result.contentId}
          data-public-revision={result.revisionNumber}
          dangerouslySetInnerHTML={{ __html: result.artifact.html }}
        />
      </div>
      <Suspense fallback={null}>
        <Recommendations document={result} locale={locale} />
      </Suspense>
      <nav
        className="document-bottom"
        aria-label={locale === "ko" ? "읽기 탐색" : "Reading navigation"}
      >
        <Link href={`/${locale}/archive`}>← {copy.back}</Link>
        <a href="#main-content">{copy.top} ↑</a>
      </nav>
      <DocumentEnhancer
        key={result.path + ":" + result.artifact.sourceHash}
        locale={locale}
        documentPath={result.path}
      />
    </article>
  );
}
