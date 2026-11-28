import type { Locale } from "@archive/contracts";

export const agentGrantScopes = [
  "CREATE_DOCUMENT",
  "REVISE_DOCUMENT",
  "CREATE_INTERACTIVE",
] as const;

export type AgentGrantScope = (typeof agentGrantScopes)[number];

export interface AgentGrant {
  id: string;
  label: string;
  scope: AgentGrantScope;
  contentId?: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
}

export type AgentGrantError = "invalid" | "unauthorized" | "unavailable";
export type IssueAgentGrantResult =
  { status: "issued"; token: string; expiresAt: string } | { status: AgentGrantError };

export function formatAgentGrantExpiry(locale: Locale, expiresAt: string) {
  return new Date(expiresAt).toLocaleString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

export function agentGrantCopy(locale: Locale) {
  return locale === "ko"
    ? {
        title: "에이전트 접근",
        summary: "작업에 필요한 초안 작성 권한을 제한된 시간 동안 위임합니다.",
        label: "작업 이름",
        scope: "작업 범위",
        target: "대상 문서",
        chooseTarget: "문서 선택",
        noTargets: "새 리비전을 작성할 수 있는 문서가 없습니다.",
        minutes: "유효 시간(분)",
        issue: "토큰 발급",
        issuing: "발급 중…",
        issued: "작업 토큰을 복사하세요. 화면을 떠나면 다시 볼 수 없습니다.",
        token: "작업 토큰",
        copy: "토큰 복사",
        copied: "복사했습니다.",
        copyFailed: "토큰을 선택해 직접 복사하세요.",
        hide: "토큰 닫기",
        expiresAt: "만료",
        list: "발급한 작업 권한",
        empty: "발급한 작업 권한이 없습니다.",
        active: "유효",
        expired: "만료",
        revoked: "회수됨",
        revoke: "회수",
        revoking: "회수 중…",
        config:
          "를 CLI·MCP 실행 환경에 설정하세요. 비공개 HF Space에서는 기존 HF 읽기 토큰도 필요합니다.",
        original: "발행과 공개 설정은 관리자 화면에서 처리합니다.",
        scopes: {
          CREATE_DOCUMENT: "새 문서 초안 작성",
          REVISE_DOCUMENT: "기존 문서의 새 리비전 작성",
          CREATE_INTERACTIVE: "새 인터랙티브 초안 작성",
        },
        errors: {
          invalid: "작업 범위, 대상 문서, 유효 시간을 확인해 주세요.",
          unauthorized: "관리자 로그인이 필요합니다.",
          unavailable: "작업 권한 관리에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.",
        },
      }
    : {
        title: "Agent access",
        summary: "Grant time-limited draft access for a specific task.",
        label: "Task label",
        scope: "Task scope",
        target: "Target document",
        chooseTarget: "Choose a document",
        noTargets: "There are no documents available to revise.",
        minutes: "Expires in minutes",
        issue: "Issue token",
        issuing: "Issuing…",
        issued: "Copy this task token before leaving the page. It will only be shown once.",
        token: "Task token",
        copy: "Copy token",
        copied: "Copied.",
        copyFailed: "Select the token and copy it manually.",
        hide: "Hide token",
        expiresAt: "Expires",
        list: "Issued grants",
        empty: "No task grants have been issued.",
        active: "Active",
        expired: "Expired",
        revoked: "Revoked",
        revoke: "Revoke",
        revoking: "Revoking…",
        config:
          "goes in the CLI or MCP environment. A private HF Space also requires the existing HF read token.",
        original: "Publishing and visibility changes are available in the administrator interface.",
        scopes: {
          CREATE_DOCUMENT: "Create a document draft",
          REVISE_DOCUMENT: "Write a new revision of an existing document",
          CREATE_INTERACTIVE: "Create an interactive draft",
        },
        errors: {
          invalid: "Check the task scope, target document, and expiration.",
          unauthorized: "An administrator session is required.",
          unavailable: "Task grant management is unavailable. Try again later.",
        },
      };
}
