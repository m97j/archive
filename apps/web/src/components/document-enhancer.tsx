"use client";

import { useEffect } from "react";
import { useTheme } from "next-themes";
import { createInteractiveSrcDoc, type InteractiveArtifact, type Locale } from "@archive/contracts";

const diagramSources = new WeakMap<HTMLElement, string>();

const blockSelector =
  '[data-render-block="mermaid"], [data-render-block="youtube"], [data-render-block="hf-demo"]';

function enhanceYouTube(block: HTMLElement): void {
  const videoId = block.dataset.videoId;
  if (!videoId || !/^[A-Za-z0-9_-]{6,15}$/.test(videoId)) return;
  const title = block.dataset.title || "YouTube video";
  const start = block.dataset.startSeconds;
  const query = start && /^\d+$/.test(start) ? `?start=${start}` : "";
  const iframe = document.createElement("iframe");
  iframe.src = `https://www.youtube-nocookie.com/embed/${videoId}${query}`;
  iframe.title = title;
  iframe.loading = "lazy";
  iframe.allow =
    "accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.allowFullscreen = true;
  block.replaceChildren(iframe);
  block.dataset.enhanced = "true";
}

function enhanceHuggingFace(block: HTMLElement): void {
  const space = block.dataset.space;
  if (!space || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(space)) return;
  const iframe = document.createElement("iframe");
  iframe.src = `https://${space.replace("/", "-").toLowerCase()}.hf.space`;
  iframe.title = block.dataset.title || `${space} demo`;
  iframe.loading = "lazy";
  iframe.referrerPolicy = "no-referrer";
  iframe.setAttribute("sandbox", "allow-forms allow-same-origin allow-scripts");
  block.replaceChildren(iframe);
  block.dataset.enhanced = "true";
}

async function enhanceInteractive(
  block: HTMLElement,
  locale: Locale,
  path: string,
  signal: AbortSignal,
): Promise<void> {
  const {
    interactiveKey: key,
    interactiveRevision: revision,
    interactivePreset: preset,
  } = block.dataset;
  if (!key || !revision) return;
  try {
    const query = new URLSearchParams({
      locale,
      path,
      key,
      revision,
      ...(preset ? { preset } : {}),
    });
    const response = await fetch("/api/interactive?" + query.toString(), {
      credentials: "omit",
      signal,
    });
    if (!response.ok) throw new Error("Interactive unavailable");
    const result = (await response.json()) as InteractiveArtifact;
    if (signal.aborted) return;
    const iframe = document.createElement("iframe");
    iframe.title = result.title;
    iframe.loading = "lazy";
    iframe.referrerPolicy = "no-referrer";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.srcdoc = createInteractiveSrcDoc(result);
    block.replaceChildren(iframe);
    if (result.standalone) {
      const link = document.createElement("a");
      link.className = "interactive-standalone-link";
      link.href = "/" + locale + "/labs/" + key;
      link.textContent = locale === "ko" ? "독립 페이지 열기" : "Open standalone page";
      block.append(link);
    }
  } catch {
    if (signal.aborted) return;
    block.textContent =
      locale === "ko" ? "실험을 불러올 수 없습니다." : "Interactive content is unavailable.";
    block.setAttribute("role", "status");
    block.classList.add("render-block-error");
  }
}

export function DocumentEnhancer({
  locale = "en",
  documentPath,
}: {
  locale?: Locale;
  documentPath?: string;
}) {
  useEffect(() => {
    if (!documentPath) return;
    const blocks = document.querySelectorAll<HTMLElement>(
      '[data-compiled-document] [data-render-block="interactive"]',
    );
    const controller = new AbortController();
    for (const block of blocks) {
      void enhanceInteractive(block, locale, documentPath, controller.signal);
    }
    return () => controller.abort();
  }, [locale, documentPath]);

  const { resolvedTheme } = useTheme();
  useEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-compiled-document]");
    if (!root) return;
    const blocks = [...root.querySelectorAll<HTMLElement>(blockSelector)].filter(
      (block) => block.dataset.enhanced !== "true",
    );
    for (const block of blocks) {
      if (block.dataset.renderBlock === "youtube") enhanceYouTube(block);
      if (block.dataset.renderBlock === "hf-demo") enhanceHuggingFace(block);
    }
    for (const table of root.querySelectorAll<HTMLTableElement>("table")) {
      table.tabIndex = 0;
      table.setAttribute(
        "aria-label",
        table.caption?.textContent ||
          (locale === "ko" ? "가로 스크롤 가능한 표" : "Horizontally scrollable table"),
      );
    }
    const diagrams = [...root.querySelectorAll<HTMLElement>('[data-render-block="mermaid"]')];
    if (diagrams.length === 0) return;
    let cancelled = false;
    void import("mermaid").then(async ({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: resolvedTheme === "light" ? "default" : "dark",
      });
      for (const [index, block] of diagrams.entries()) {
        if (cancelled) return;
        const source = diagramSources.get(block) ?? block.textContent?.trim();
        if (!source) continue;
        diagramSources.set(block, source);
        try {
          const { svg, bindFunctions } = await mermaid.render(
            `archive-mermaid-${index}-${Math.random().toString(36).slice(2)}`,
            source,
          );
          if (cancelled) return;
          block.innerHTML = svg;
          bindFunctions?.(block);
          block.dataset.enhanced = "true";
        } catch {
          block.classList.add("render-block-error");
          block.setAttribute("role", "img");
          block.setAttribute("aria-label", "Diagram source could not be rendered");
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [locale, resolvedTheme]);

  return null;
}
