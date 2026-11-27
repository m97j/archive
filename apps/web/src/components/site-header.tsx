"use client";

import type { Locale, SiteConfiguration } from "@archive/contracts";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useSyncExternalStore } from "react";

import type { SiteContentPaths } from "../lib/site-configuration";
import { SiteHeaderFrame } from "./site-header-frame";

const subscribe = () => () => {};

export function SiteHeader({
  locale,
  configuration,
  contentPaths,
}: {
  locale: Locale;
  configuration: SiteConfiguration;
  contentPaths: SiteContentPaths;
}) {
  const path = usePathname();
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const isLight = !mounted || resolvedTheme === "light";
  const archivePath = `/${locale}/archive`;

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    const openArchive = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "k")
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest("input, textarea, select, [role='textbox']"))
      )
        return;
      event.preventDefault();
      router.push(archivePath);
    };
    document.addEventListener("keydown", openArchive);
    return () => document.removeEventListener("keydown", openArchive);
  }, [archivePath, router]);

  return (
    <SiteHeaderFrame
      locale={locale}
      configuration={configuration}
      contentPaths={contentPaths}
      currentPath={path}
      isLight={isLight}
      onToggleTheme={mounted ? () => setTheme(isLight ? "dark" : "light") : undefined}
    />
  );
}
