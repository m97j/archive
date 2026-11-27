"use client";

import { SITE_TARGET_NAMES, type SiteLink, type SiteLinkTarget } from "@archive/contracts";

import type { SiteConfigCopy } from "@/lib/site-config-copy";

import styles from "./site-config-editor.module.css";

export interface ContentChoice {
  id: string;
  label: string;
}

export function TextField({
  label,
  value,
  onChange,
  maxLength,
  required,
  multiline,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  required?: boolean;
  multiline?: boolean;
}) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      {multiline ? (
        <textarea
          rows={3}
          maxLength={maxLength}
          required={required}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      ) : (
        <input
          maxLength={maxLength}
          required={required}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
    </label>
  );
}

export function LinkFields({
  link,
  change,
  choices,
  copy,
  label = copy.label,
}: {
  link: SiteLink;
  change: (link: SiteLink) => void;
  choices: ContentChoice[];
  copy: SiteConfigCopy;
  label?: string;
}) {
  const target = link.target;
  const changeTarget = (next: SiteLinkTarget) => change({ ...link, target: next });
  return (
    <div className={styles.linkFields}>
      <TextField
        label={label}
        value={link.label}
        onChange={(value) => change({ ...link, label: value })}
        maxLength={100}
        required
      />
      <label className={styles.field}>
        <span>{copy.target}</span>
        <select
          value={target.kind}
          onChange={(event) => {
            switch (event.currentTarget.value) {
              case "content":
                changeTarget({ kind: "content", contentId: "" });
                break;
              case "external":
                changeTarget({ kind: "external", url: "" });
                break;
              default:
                changeTarget({ kind: "system", name: "archive" });
            }
          }}
        >
          <option value="system">{copy.system}</option>
          <option value="content">{copy.content}</option>
          <option value="external">{copy.external}</option>
        </select>
      </label>
      {target.kind === "system" ? (
        <label className={styles.field}>
          <span>{copy.system}</span>
          <select
            value={target.name}
            onChange={(event) => {
              const name = SITE_TARGET_NAMES.find((item) => item === event.currentTarget.value);
              if (name) changeTarget({ kind: "system", name });
            }}
          >
            {SITE_TARGET_NAMES.map((name) => (
              <option key={name} value={name}>
                {copy[name]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {target.kind === "content" ? (
        <label className={styles.field}>
          <span>{copy.content}</span>
          <select
            value={target.contentId}
            required
            onChange={(event) =>
              changeTarget({ kind: "content", contentId: event.currentTarget.value })
            }
          >
            <option value="">{copy.selectContent}</option>
            {target.contentId && !choices.some(({ id }) => id === target.contentId) ? (
              <option value={target.contentId}>{target.contentId}</option>
            ) : null}
            {choices.map(({ id, label: title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {target.kind === "external" ? (
        <label className={styles.field}>
          <span>{copy.external}</span>
          <input
            type="url"
            placeholder="https://"
            pattern="https://.+"
            maxLength={2048}
            required
            value={target.url}
            onChange={(event) => changeTarget({ kind: "external", url: event.currentTarget.value })}
          />
        </label>
      ) : null}
    </div>
  );
}

export function OrderControls({
  index,
  count,
  move,
  remove,
  copy,
}: {
  index: number;
  count: number;
  move: (delta: -1 | 1) => void;
  remove: () => void;
  copy: SiteConfigCopy;
}) {
  return (
    <div className={styles.controls}>
      <button type="button" disabled={index === 0} onClick={() => move(-1)}>
        {copy.moveUp}
      </button>
      <button type="button" disabled={index === count - 1} onClick={() => move(1)}>
        {copy.moveDown}
      </button>
      <button type="button" onClick={remove}>
        {copy.remove}
      </button>
    </div>
  );
}
