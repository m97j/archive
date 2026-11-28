"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import type { Locale } from "@archive/contracts";

import { issueAgentGrant, revokeAgentGrant } from "@/app/[locale]/admin/agent-access/actions";
import {
  agentGrantCopy,
  agentGrantScopes,
  formatAgentGrantExpiry,
  type AgentGrantScope,
  type IssueAgentGrantResult,
} from "@/lib/agent-grants";

function IssueButton({ disabled, locale }: { disabled: boolean; locale: Locale }) {
  const { pending } = useFormStatus();
  const copy = agentGrantCopy(locale);
  return (
    <button type="submit" disabled={disabled || pending}>
      {pending ? copy.issuing : copy.issue}
    </button>
  );
}

export function IssueAgentGrantForm({
  locale,
  documents,
}: {
  locale: Locale;
  documents: { id: string; label: string }[];
}) {
  const copy = agentGrantCopy(locale);
  const [scope, setScope] = useState<AgentGrantScope>("CREATE_DOCUMENT");
  const [result, setResult] = useState<IssueAgentGrantResult | null>(null);
  const [clipboard, setClipboard] = useState<"copied" | "failed" | null>(null);
  const revising = scope === "REVISE_DOCUMENT";

  useEffect(() => {
    const clear = () => setResult(null);
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);

  async function submit(form: FormData) {
    setResult(null);
    setClipboard(null);
    try {
      setResult(await issueAgentGrant(form));
    } catch {
      setResult({ status: "unavailable" });
    }
  }

  async function copyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setClipboard("copied");
    } catch {
      setClipboard("failed");
    }
  }

  return (
    <section aria-label={copy.issue}>
      <form className="task-form" action={submit}>
        <input type="hidden" name="locale" value={locale} />
        <label>
          <span>{copy.label}</span>
          <input name="label" required maxLength={80} />
        </label>
        <label>
          <span>{copy.scope}</span>
          <select
            name="scope"
            value={scope}
            onChange={(event) => {
              const value = agentGrantScopes.find((candidate) => candidate === event.target.value);
              if (value) setScope(value);
            }}
          >
            {agentGrantScopes.map((value) => (
              <option key={value} value={value}>
                {copy.scopes[value]}
              </option>
            ))}
          </select>
        </label>
        {revising ? (
          <label>
            <span>{copy.target}</span>
            <select name="contentId" defaultValue="" required>
              <option value="" disabled>
                {documents.length ? copy.chooseTarget : copy.noTargets}
              </option>
              {documents.map((document) => (
                <option key={document.id} value={document.id}>
                  {document.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          <span>{copy.minutes}</span>
          <input
            name="expiresInMinutes"
            type="number"
            min={5}
            max={120}
            defaultValue={60}
            required
          />
        </label>
        <p className="form-hint">{copy.original}</p>
        <IssueButton disabled={revising && !documents.length} locale={locale} />
        {result && result.status !== "issued" ? (
          <p className="error" role="alert">
            {copy.errors[result.status]}
          </p>
        ) : null}
      </form>
      {result?.status === "issued" ? (
        <div className="studio-note">
          <p role="status">{copy.issued}</p>
          <label>
            <span>{copy.token}</span>
            <input value={result.token} readOnly autoComplete="off" spellCheck={false} />
          </label>
          <p className="form-hint">
            <code>ARCHIVE_AGENT_GRANT_TOKEN</code> {copy.config}
          </p>
          <p className="form-hint">
            {copy.expiresAt}{" "}
            <time dateTime={result.expiresAt}>
              {formatAgentGrantExpiry(locale, result.expiresAt)}
            </time>
          </p>
          <div className="workflow-actions">
            <button type="button" onClick={() => void copyToken(result.token)}>
              {copy.copy}
            </button>
            <button type="button" onClick={() => setResult(null)}>
              {copy.hide}
            </button>
            <span role="status">
              {clipboard === "copied" ? copy.copied : clipboard === "failed" ? copy.copyFailed : ""}
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function RevokeAgentGrantButton({ id, locale }: { id: string; locale: Locale }) {
  const copy = agentGrantCopy(locale);
  const [error, action, pending] = useActionState(revokeAgentGrant, null);
  return (
    <form action={action}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="grantId" value={id} />
      <button type="submit" disabled={pending}>
        {pending ? copy.revoking : copy.revoke}
      </button>
      {error ? (
        <span className="error" role="alert">
          {copy.errors[error]}
        </span>
      ) : null}
    </form>
  );
}
