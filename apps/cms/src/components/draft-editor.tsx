"use client";

import {
  CONTENT_KINDS,
  LOCALES,
  VISIBILITY_STATES,
  type Locale,
  type MediaUploadTicket,
  type AdminContentSummary,
  type AdminDraft,
} from "@archive/contracts";
import { useActionState, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

import { createDraftAction, type DraftActionState } from "@/app/[locale]/admin/actions";
import { cmsCopy } from "@/lib/copy";
import { interactiveCopy } from "@/lib/interactive-copy";
import type { DocumentPreview } from "@/lib/interactive-preview";
import { MarkdownEditor } from "./markdown-editor";
import { DocumentEnhancer } from "./document-enhancer";

const initialState: DraftActionState = { status: "idle" };

interface InteractiveChoice {
  id: string;
  key: string;
  revision: number;
  title: string;
  presets: string[];
}

function SubmitButton({ locale }: { locale: Locale }) {
  const { pending } = useFormStatus();
  return (
    <button className="editor-submit" type="submit" disabled={pending}>
      {pending ? cmsCopy(locale).saving : cmsCopy(locale).save}
    </button>
  );
}

export function DraftEditor({
  locale,
  content,
  draft,
  interactives = [],
}: {
  locale: Locale;
  content?: AdminContentSummary;
  draft?: AdminDraft;
  interactives?: InteractiveChoice[];
}) {
  const [state, action] = useActionState(createDraftAction, initialState);
  const activeContentId = content?.id ?? state.contentId;
  const sourceRevisionId = state.revisionId ?? draft?.revisionId;
  const markdown = useRef<HTMLTextAreaElement>(null);
  const media = useRef<HTMLInputElement>(null);
  const [uploadStatus, setUploadStatus] = useState<string>();
  const [compiledPreview, setCompiledPreview] = useState<DocumentPreview>();
  const [previewVersion, setPreviewVersion] = useState(0);
  const [previewStatus, setPreviewStatus] = useState<string>();
  const [interactiveId, setInteractiveId] = useState("");
  const [preset, setPreset] = useState("");
  const interactive = interactives.find((item) => item.id === interactiveId);
  const copy = cmsCopy(locale);
  const labCopy = interactiveCopy(locale);
  const insertMarkdown = (insertion: string) => {
    const field = markdown.current;
    if (!field) return;
    field.setRangeText(insertion, field.selectionStart, field.selectionEnd, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.focus();
  };
  const insertInteractive = () => {
    if (!interactive) return;
    const presetAttribute =
      preset && interactive.presets.includes(preset) ? ` preset="${preset}"` : "";
    insertMarkdown(
      `\n\n::interactive{id="${interactive.key}" revision="${interactive.revision}"${presetAttribute}}\n\n`,
    );
  };
  const preview = async () => {
    setPreviewStatus(locale === "ko" ? "미리보기 준비 중…" : "Preparing preview…");
    try {
      const response = await fetch("/api/admin/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: markdown.current?.value ?? "", locale }),
      });
      if (!response.ok) throw new Error("preview");
      setCompiledPreview((await response.json()) as DocumentPreview);
      setPreviewVersion((version) => version + 1);
      setPreviewStatus(
        locale === "ko"
          ? "저장·발행하지 않은 미리보기입니다."
          : "Preview only. Nothing is saved or published.",
      );
    } catch {
      setPreviewStatus(
        locale === "ko" ? "미리보기를 준비하지 못했습니다." : "Preview unavailable.",
      );
    }
  };

  const uploadMedia = async () => {
    const file = media.current?.files?.[0];
    if (!file) return setUploadStatus("Choose an image first.");
    setUploadStatus("Preparing upload…");
    try {
      const ticketResponse = await fetch("/api/admin/media-uploads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentType: file.type, sizeBytes: file.size }),
      });
      if (!ticketResponse.ok) throw new Error("ticket");
      const ticket = (await ticketResponse.json()) as MediaUploadTicket;
      const uploadResponse = await fetch(ticket.uploadUrl, {
        method: ticket.method,
        headers: ticket.headers,
        body: file,
      });
      if (!uploadResponse.ok) throw new Error("upload");

      insertMarkdown(`\n![${file.name.replace(/\.[^.]+$/, "")}](${ticket.publicUrl})\n`);
      if (media.current) media.current.value = "";
      setUploadStatus("Uploaded and inserted into Markdown.");
    } catch {
      setUploadStatus("Image upload failed. Check R2 configuration and CORS.");
    }
  };
  return (
    <form className="draft-editor" action={action} onReset={(event) => event.preventDefault()}>
      {/* Keep the edited source intact after a Server Action; each save creates a preserved revision. */}
      {activeContentId ? <input type="hidden" name="contentId" value={activeContentId} /> : null}
      {sourceRevisionId ? (
        <input type="hidden" name="sourceRevisionId" value={sourceRevisionId} />
      ) : null}
      <div className="editor-fields">
        <label>
          <span>Canonical key</span>
          <input
            name="canonicalKey"
            required
            pattern="[a-z0-9][a-z0-9._/-]*"
            placeholder="research.retrieval-evaluation"
            defaultValue={content?.canonicalKey}
            readOnly={Boolean(activeContentId)}
          />
        </label>
        <div className="editor-row">
          <label>
            <span>Kind</span>
            <select
              name="kind"
              defaultValue={content?.kind ?? "DOC"}
              disabled={Boolean(activeContentId)}
            >
              {CONTENT_KINDS.map((kind) => (
                <option key={kind}>{kind}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Visibility</span>
            <select
              name="visibility"
              defaultValue={content?.visibility ?? "PRIVATE"}
              disabled={Boolean(activeContentId)}
            >
              {VISIBILITY_STATES.map((visibility) => (
                <option key={visibility}>{visibility}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Locale</span>
            <select name="locale" defaultValue={locale}>
              {LOCALES.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          <span>{copy.title}</span>
          <input
            name="title"
            required
            maxLength={500}
            placeholder="Transparent retrieval evaluation"
            defaultValue={draft?.title}
          />
        </label>
        <label>
          <span>Description</span>
          <textarea
            name="description"
            rows={2}
            maxLength={2000}
            defaultValue={draft?.description}
          />
        </label>
        <label>
          <span>Slug</span>
          <input
            name="slug"
            required
            maxLength={240}
            placeholder="research/transparent-retrieval-evaluation"
            defaultValue={draft?.slug}
          />
        </label>
        <label>
          <span>Change summary</span>
          <input name="changeSummary" maxLength={2000} placeholder="Initial draft" />
        </label>
      </div>
      <section className="markdown-field" aria-label={copy.source}>
        <h2>{copy.source}</h2>
        <span className="media-upload">
          <input
            ref={media}
            type="file"
            accept="image/avif,image/gif,image/jpeg,image/png,image/webp"
          />
          <button type="button" onClick={uploadMedia}>
            Upload image to R2
          </button>
          <small aria-live="polite">{uploadStatus}</small>
        </span>
        {interactives.length > 0 ? (
          <div className="interactive-insert">
            <label>
              <span>{labCopy.embedRevision}</span>
              <select
                value={interactiveId}
                onChange={(event) => {
                  setInteractiveId(event.target.value);
                  setPreset("");
                }}
              >
                <option value="">{labCopy.choose}</option>
                {interactives.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} · {labCopy.revision} {item.revision}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{labCopy.embedPreset}</span>
              <select
                value={preset}
                disabled={!interactive}
                onChange={(event) => setPreset(event.target.value)}
              >
                <option value="">{labCopy.defaultPreset}</option>
                {interactive?.presets.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <button type="button" disabled={!interactive} onClick={insertInteractive}>
              {labCopy.insert}
            </button>
          </div>
        ) : null}
        <MarkdownEditor
          locale={locale}
          textareaRef={markdown}
          initialValue={
            draft?.sourceMarkdown ??
            `---\ntitle: New record\nlocale: ${locale}\n---\n\n# New record\n\nWrite the claim, evidence, and open questions here.\n`
          }
        />
      </section>
      <div className="editor-footer">
        <p className={`editor-message ${state.status}`} role="status">
          {state.message ?? "The draft stays private until review and publication."}
        </p>
        <div className="workflow-actions">
          <button type="button" onClick={preview}>
            {copy.preview}
          </button>
          <SubmitButton locale={locale} />
        </div>
      </div>
      {state.status === "success" ? (
        <dl className="draft-result">
          <div>
            <dt>Content</dt>
            <dd>{state.contentId}</dd>
          </div>
          <div>
            <dt>Revision</dt>
            <dd>{state.revisionId}</dd>
          </div>
        </dl>
      ) : null}
      {compiledPreview !== undefined || previewStatus ? (
        <section aria-label={copy.preview}>
          <div className="preview-heading">
            <h2>{copy.preview}</h2>
            <p className="form-hint" role="status">
              {previewStatus}
            </p>
          </div>
          {compiledPreview !== undefined ? (
            <>
              <div
                className="preview-pane prose"
                data-compiled-document
                dangerouslySetInnerHTML={{ __html: compiledPreview.html }}
              />
              <DocumentEnhancer
                key={previewVersion}
                locale={locale}
                interactives={compiledPreview.interactives}
              />
            </>
          ) : null}
        </section>
      ) : null}
    </form>
  );
}
