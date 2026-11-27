import type { Locale } from "./index.js";
import type { SiteConfiguration } from "./site-config.js";

export function defaultSiteConfiguration(locale: Locale): SiteConfiguration {
  const korean = locale === "ko";
  return {
    hero: {
      eyebrow: korean ? "Minjae의 개인 아카이브" : "A personal space by Minjae",
      first: korean ? "생각이" : "Curiosity,",
      last: korean ? "움직이는 곳." : "in motion.",
      description: korean
        ? "연구, 동작하는 시스템, 그리고 오래 남길 생각들."
        : "Research, working systems, and thoughts worth keeping.",
      primary: {
        label: korean ? "작업 둘러보기" : "Explore the work",
        target: { kind: "system", name: "work" },
      },
      secondary: {
        label: korean ? "글과 노트" : "Writing & notes",
        target: { kind: "system", name: "archive" },
      },
    },
    sections: [
      {
        kind: "projects",
        visible: true,
        title: korean ? "선택한 작업" : "Selected explorations",
        eyebrow: korean ? "프로젝트와 실험" : "Work & experiments",
        lead: {
          label: "Axiom World",
          description: korean
            ? "규칙과 행동 사이, 지능을 탐구하는 실험."
            : "Intelligence, between rules and action.",
          target: { kind: "external", url: "https://github.com/m97j/axiom-world" },
        },
        links: [
          {
            label: "Uni-HAR",
            target: { kind: "external", url: "https://github.com/m97j/uni-har" },
          },
          {
            label: "Pragmatic Agent",
            target: { kind: "external", url: "https://github.com/m97j/pragmatic-agent" },
          },
          { label: "CWIE", target: { kind: "external", url: "https://github.com/m97j/cwie" } },
          { label: "ATC", target: { kind: "external", url: "https://github.com/m97j/atc" } },
        ],
      },
      {
        kind: "latest",
        visible: true,
        title: korean ? "노트와 기록" : "From the notebook",
        eyebrow: korean ? "아카이브" : "The archive",
        limit: 4,
      },
    ],
    header: [
      {
        label: korean ? "프로젝트" : "Projects",
        target: { kind: "system", name: "work" },
        mobile: true,
      },
      {
        label: korean ? "아카이브" : "Archive",
        target: { kind: "system", name: "archive" },
        mobile: true,
      },
      {
        label: korean ? "소개" : "About",
        target: { kind: "system", name: "about" },
        mobile: true,
      },
    ],
  };
}
