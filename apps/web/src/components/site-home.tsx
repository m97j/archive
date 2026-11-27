import type { Locale, SiteConfiguration } from "@archive/contracts";
import { Fragment, type ReactNode } from "react";

import { siteHref, type SiteContentPaths } from "../lib/site-configuration";
import { AmbientField } from "./ambient-field";
import { LatestRecordsView } from "./latest-records-view";
import { SelectedProjects } from "./portfolio-overview";
import { SiteLink } from "./site-link";

export function SiteHome({
  locale,
  configuration,
  contentPaths,
  latestRecords,
  preview = false,
}: {
  locale: Locale;
  configuration: SiteConfiguration;
  contentPaths: SiteContentPaths;
  latestRecords?: ReactNode;
  preview?: boolean;
}) {
  const { hero, sections } = configuration;
  const primary = siteHref(locale, hero.primary.target, contentPaths);
  const secondary = siteHref(locale, hero.secondary.target, contentPaths);
  return (
    <div
      className="home-page"
      data-analytics-path={preview ? undefined : `/${locale}`}
      data-analytics-title={preview ? undefined : "Marchivej · Minjae"}
    >
      <section className="home-hero" aria-labelledby="home-title">
        <div className="intro-copy">
          <p className="eyebrow">{hero.eyebrow}</p>
          <h1 id="home-title" aria-label={`${hero.first} ${hero.last}`}>
            <span>{hero.first}</span>
            <span className={locale === "ko" ? "hero-last" : "hero-last is-serif"}>
              {hero.last}
            </span>
          </h1>
          <p>{hero.description}</p>
          <div className="intro-actions">
            {primary || preview ? (
              <SiteLink className="primary-link" href={primary} preview={preview}>
                {hero.primary.label}
                <span aria-hidden="true">↗</span>
              </SiteLink>
            ) : null}
            {secondary || preview ? (
              <SiteLink className="text-link" href={secondary} preview={preview}>
                {hero.secondary.label}
                <span aria-hidden="true">→</span>
              </SiteLink>
            ) : null}
          </div>
        </div>
        <AmbientField locale={locale} preview={preview} />
        <div className="hero-bottom" aria-hidden="true">
          <span>RESEARCH · SYSTEMS · OPEN QUESTIONS</span>
          <span>SCROLL TO EXPLORE ↓</span>
        </div>
      </section>
      {sections
        .filter((section) => section.visible)
        .map((section) => {
          if (section.kind === "projects") {
            return (
              <SelectedProjects
                key={section.kind}
                locale={locale}
                compact
                section={section}
                contentPaths={contentPaths}
                preview={preview}
              />
            );
          }
          if (section.kind === "latest") {
            return (
              <Fragment key={section.kind}>
                {latestRecords ?? (
                  <LatestRecordsView locale={locale} section={section} preview={preview} />
                )}
              </Fragment>
            );
          }
          const title =
            section.title ?? (locale === "ko" ? "추천 읽을거리" : "Recommended reading");
          return (
            <section
              key={section.kind}
              className="latest-section"
              aria-labelledby="recommended-heading"
            >
              <div className="section-heading">
                <div>
                  {section.eyebrow ? <p className="eyebrow">{section.eyebrow}</p> : null}
                  <h2 id="recommended-heading">{title}</h2>
                </div>
              </div>
              <div className="collection-dock">
                {section.links?.map((link, index) => {
                  const href = siteHref(locale, link.target, contentPaths);
                  if (!href && !preview) return null;
                  return (
                    <SiteLink key={`${index}:${link.label}`} href={href} preview={preview}>
                      {link.label} <span aria-hidden="true">↗</span>
                    </SiteLink>
                  );
                })}
              </div>
            </section>
          );
        })}
    </div>
  );
}
