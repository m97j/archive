"use client";

import type { Locale, SiteConfiguration } from "@archive/contracts";
import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";

import { siteHref, type SiteContentPaths } from "../lib/site-configuration";
import { siteCopy } from "../lib/site-copy";
import { SiteLink } from "./site-link";
import styles from "./site-header.module.css";

type NavigationItem = {
  id: number;
  href: string | undefined;
  label: string;
  active: boolean;
  mobile: boolean;
  group?: string;
};

function NavigationLinks({
  items,
  preview,
  onNavigate,
}: {
  items: NavigationItem[];
  preview: boolean;
  onNavigate?: () => void;
}) {
  return items.map((item, index) => {
    const group = item.group !== items[index - 1]?.group ? item.group : undefined;
    return (
      <span className={group ? styles.groupStart : styles.navigationItem} key={item.id}>
        {group ? <span className={styles.groupLabel}>{group}</span> : null}
        <SiteLink
          href={item.href}
          preview={preview}
          aria-current={item.active ? "page" : undefined}
          onClick={onNavigate}
        >
          {item.label}
        </SiteLink>
      </span>
    );
  });
}

function MobileNavigation({
  items,
  locale,
  preview,
  forceOpen,
}: {
  items: NavigationItem[];
  locale: Locale;
  preview: boolean;
  forceOpen: boolean;
}) {
  const [expanded, setOpen] = useState(false);
  const open = forceOpen || expanded;
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const navigationId = useId();
  const isKorean = locale === "ko";

  useEffect(() => {
    if (!open || forceOpen) return;
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("keydown", dismissOnEscape);
    document.addEventListener("pointerdown", dismissOutside);
    return () => {
      document.removeEventListener("keydown", dismissOnEscape);
      document.removeEventListener("pointerdown", dismissOutside);
    };
  }, [forceOpen, open]);

  return (
    <div
      className={styles.mobileMenu}
      ref={wrapper}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        className={`${styles.iconButton} ${styles.menuButton}`}
        ref={button}
        aria-label={
          isKorean ? (open ? "메뉴 닫기" : "메뉴 열기") : open ? "Close menu" : "Open menu"
        }
        disabled={preview}
        aria-expanded={open}
        aria-controls={navigationId}
        onClick={() => setOpen((value) => !value)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d={open ? "M6 6l12 12M6 18L18 6" : "M5 8h14M5 16h14"} />
        </svg>
      </button>
      {open ? (
        <nav
          id={navigationId}
          className={`${styles.mobileNavigation} primary-nav`}
          aria-label={siteCopy(locale).navigation}
        >
          <NavigationLinks items={items} preview={preview} onNavigate={() => setOpen(false)} />
        </nav>
      ) : null}
    </div>
  );
}

export function SiteHeaderFrame({
  locale,
  configuration,
  contentPaths,
  currentPath = `/${locale}`,
  preview = false,
  previewMobile = false,
  isLight = true,
  onToggleTheme,
}: {
  locale: Locale;
  configuration: SiteConfiguration;
  contentPaths: SiteContentPaths;
  currentPath?: string;
  preview?: boolean;
  previewMobile?: boolean;
  isLight?: boolean;
  onToggleTheme?: (() => void) | undefined;
}) {
  const copy = siteCopy(locale);
  const prefix = `/${locale}`;
  const workPath = `${prefix}/spaces/work`;
  const aboutPath = `${prefix}/spaces/about`;
  const archivePath = `${prefix}/archive`;
  const within = (path: string) => currentPath === path || currentPath.startsWith(path + "/");
  const isArchive =
    currentPath !== prefix &&
    currentPath !== `${prefix}/` &&
    !within(workPath) &&
    !within(aboutPath) &&
    !within(`${prefix}/admin`);
  const items: NavigationItem[] = configuration.header.flatMap((item, index) => {
    const href = siteHref(locale, item.target, contentPaths);
    if (!href && !preview) return [];
    const active =
      href === archivePath && item.target.kind === "system"
        ? isArchive
        : href !== undefined &&
          href.startsWith("/") &&
          (href === prefix ? currentPath === prefix : within(href));
    return [{ ...item, id: index, href, active }];
  });
  const mobileItems = items.filter((item) => item.mobile);
  const headerClass =
    items.length > 3 || items.some(({ group, label }) => group || label.length > 18)
      ? `${styles.header} ${styles.extendedHeader}`
      : styles.header;
  return (
    <header className={headerClass}>
      <SiteLink
        className={styles.brand}
        href={prefix}
        preview={preview}
        aria-label={`Marchivej · ${copy.home}`}
      >
        <Image
          className={styles.signature}
          src="/brand/signature.png"
          width={42}
          height={42}
          alt=""
          loading="eager"
        />
        <span className={styles.brandName}>
          marchivej<span aria-hidden="true">.</span>
        </span>
      </SiteLink>
      <nav className={`${styles.desktopNavigation} primary-nav`} aria-label={copy.navigation}>
        <NavigationLinks items={items} preview={preview} />
      </nav>
      <div className={styles.tools}>
        <SiteLink
          className={styles.iconButton}
          href={archivePath}
          preview={preview}
          aria-label={copy.search}
          aria-keyshortcuts="Control+k Meta+k"
          title={`${copy.search} · ⌘ / Ctrl K`}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10.8" cy="10.8" r="6.3" />
            <path d="m15.5 15.5 4 4" />
          </svg>
        </SiteLink>
        <SiteLink
          className={`${styles.iconButton} ${styles.language}`}
          href={locale === "ko" ? "/en" : "/ko"}
          preview={preview}
          hrefLang={locale === "ko" ? "en" : "ko"}
          aria-label={copy.language}
          title={copy.language}
        >
          {locale === "ko" ? "EN" : "KO"}
        </SiteLink>
        <button
          className={styles.iconButton}
          type="button"
          disabled={onToggleTheme === undefined}
          onClick={onToggleTheme}
          aria-label={isLight ? copy.dark : copy.light}
          title={isLight ? copy.dark : copy.light}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            {isLight ? (
              <path d="M20.4 14.4A8.7 8.7 0 0 1 9.6 3.6a8.7 8.7 0 1 0 10.8Z" />
            ) : (
              <>
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5M17.5 6.5 19 5" />
              </>
            )}
          </svg>
        </button>
        {mobileItems.length ? (
          <MobileNavigation
            key={currentPath}
            items={mobileItems}
            locale={locale}
            preview={preview}
            forceOpen={preview && previewMobile}
          />
        ) : null}
      </div>
    </header>
  );
}
