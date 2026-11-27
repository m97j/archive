import { defaultSiteConfiguration } from "@archive/contracts";
import { describe, expect, it } from "vitest";

import { siteHref } from "../../src/lib/site-configuration";

describe("published site link resolution", () => {
  it("preserves the original navigation URLs in the built-in Korean and English configurations", () => {
    for (const locale of ["ko", "en"] as const) {
      const config = defaultSiteConfiguration(locale);
      expect(config.header.map((item) => siteHref(locale, item.target, {}))).toEqual([
        `/${locale}/spaces/work`,
        `/${locale}/archive`,
        `/${locale}/spaces/about`,
      ]);
      expect(config.sections.map((section) => section.kind)).toEqual(["projects", "latest"]);
    }
  });

  it("only links to content resolved for the requested locale", () => {
    const contentId = "25d9d45e-2767-4dc3-b58d-8cbd0e3f569b";
    const target = { kind: "content", contentId } as const;
    expect(siteHref("ko", target, {})).toBeUndefined();
    expect(siteHref("ko", target, { [contentId]: "/en/published" })).toBeUndefined();
    expect(siteHref("ko", target, { [contentId]: "/ko/published" })).toBe("/ko/published");
  });

  it("refuses unsafe external schemes and embedded URL credentials", () => {
    for (const url of [
      "javascript:alert(1)",
      "http://example.com",
      "https://owner:password@example.com",
      "https://example.com\\unsafe",
    ]) {
      expect(siteHref("en", { kind: "external", url }, {})).toBeUndefined();
    }
    expect(siteHref("en", { kind: "external", url: "https://example.com/docs?q=math" }, {})).toBe(
      "https://example.com/docs?q=math",
    );
  });
});
