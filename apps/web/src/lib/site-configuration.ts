import { safeSiteExternalUrl, type Locale, type SiteConfiguration } from "@archive/contracts";

type SiteTarget = SiteConfiguration["header"][number]["target"];
export type SiteContentPaths = Readonly<Record<string, string>>;
export type SiteSection = SiteConfiguration["sections"][number];

export function siteHref(
  locale: Locale,
  target: SiteTarget,
  contentPaths: SiteContentPaths,
): string | undefined {
  switch (target.kind) {
    case "system":
      if (target.name === "home") return `/${locale}`;
      if (target.name === "archive") return `/${locale}/archive`;
      return `/${locale}/spaces/${target.name}`;
    case "content": {
      if (!Object.hasOwn(contentPaths, target.contentId)) return undefined;
      const path = contentPaths[target.contentId];
      if (!path?.startsWith(`/${locale}/`) || /[\\\s?#]/u.test(path)) return undefined;
      return path;
    }
    case "external":
      return safeSiteExternalUrl(target.url) ? target.url : undefined;
  }
}
