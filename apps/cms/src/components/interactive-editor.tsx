"use client";

import {
  createInteractiveSrcDoc,
  interactiveFilePattern,
  interactiveSourceByteLimit,
  type InteractiveRevision,
  type Locale,
} from "@archive/contracts";
import { useRouter } from "next/navigation";
import { useActionState, useMemo, useRef, useState, type ChangeEvent } from "react";

import {
  publishInteractive,
  saveInteractiveDraft,
} from "@/app/[locale]/admin/interactives/actions";
import { interactiveCopy } from "@/lib/interactive-copy";
import {
  interactiveEditorFileLimit,
  interactiveEditorRequestLimit,
  interactivePreparedHtml,
} from "@/lib/interactive-preview";

type CompanionFile = { id: number; name: string; source: string };
type FileError = "invalidFiles" | "largeFiles" | "unreadableFiles";

const fileName = new RegExp(interactiveFilePattern);
const byteLength = (value: string): number => new TextEncoder().encode(value).byteLength;

export function InteractiveEditor({
  locale,
  selected,
  standaloneUrl,
}: {
  locale: Locale;
  selected?: InteractiveRevision;
  standaloneUrl?: string;
}) {
  const copy = interactiveCopy(locale);
  const router = useRouter();
  const [error, save, saving] = useActionState(saveInteractiveDraft, null);
  const [publishError, publish, publishing] = useActionState(publishInteractive, null);
  const presetKeys = Object.keys(selected?.presets ?? {});
  const [preset, setPreset] = useState(presetKeys[0] ?? "");
  const [html, setHtml] = useState(selected?.html ?? "");
  const [files, setFiles] = useState<CompanionFile[]>(() =>
    Object.entries(selected?.files ?? {}).map(([name, source], id) => ({ id, name, source })),
  );
  const nextFileId = useRef(files.length);
  const [fileError, setFileError] = useState<FileError | null>(null);
  const [importing, setImporting] = useState(false);

  async function importSources(event: ChangeEvent<HTMLInputElement>) {
    const uploads = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!uploads.length) return;
    setFileError(null);
    if (
      new Set(uploads.map((file) => file.name)).size !== uploads.length ||
      uploads.some((file) => file.name !== "index.html" && !fileName.test(file.name))
    ) {
      setFileError("invalidFiles");
      return;
    }
    if (uploads.reduce((bytes, file) => bytes + file.size, 0) > interactiveSourceByteLimit) {
      setFileError("largeFiles");
      return;
    }

    setImporting(true);
    try {
      const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      const loaded = await Promise.all(
        uploads.map(async (file) => ({
          name: file.name,
          source: decoder.decode(await file.arrayBuffer()),
        })),
      );
      const main = loaded.find((file) => file.name === "index.html");
      const companions = loaded.filter((file) => file.name !== "index.html");
      const overwritten = new Set(companions.map((file) => file.name));
      const remaining = files.filter((file) => !overwritten.has(file.name));
      if (remaining.length + companions.length > interactiveEditorFileLimit) {
        setFileError("invalidFiles");
        return;
      }
      if (main) setHtml(main.source);
      setFiles([
        ...remaining,
        ...companions.map((file) => ({ ...file, id: nextFileId.current++ })),
      ]);
    } catch {
      setFileError("unreadableFiles");
    } finally {
      setImporting(false);
    }
  }

  function updateCompanion(id: number, fields: Partial<Pick<CompanionFile, "name" | "source">>) {
    setFiles((previous) =>
      previous.map((file) => (file.id === id ? { ...file, ...fields } : file)),
    );
  }

  function submitDraft(form: FormData) {
    if (importing) return;
    setFileError(null);
    if (
      new Set(files.map((file) => file.name)).size !== files.length ||
      files.some((file) => !fileName.test(file.name))
    ) {
      setFileError("invalidFiles");
      return;
    }
    const sources = Object.fromEntries(files.map(({ name, source }) => [name, source]));
    const bundle = JSON.stringify({ html, files: sources });
    const sourceBytes = files.reduce(
      (bytes, file) => bytes + byteLength(file.source),
      byteLength(html),
    );
    if (
      sourceBytes > interactiveSourceByteLimit ||
      byteLength(bundle) + byteLength(String(form.get("presets") ?? "")) >
        interactiveEditorRequestLimit
    ) {
      setFileError("largeFiles");
      return;
    }
    form.set("sourceBundle", bundle);
    save(form);
  }

  const preview = useMemo(() => {
    if (selected?.status !== "READY" && selected?.status !== "PUBLISHED") return undefined;
    const previewHtml = interactivePreparedHtml(selected);
    if (previewHtml === undefined) return undefined;
    return createInteractiveSrcDoc({
      html: previewHtml,
      preset: Object.hasOwn(selected.presets, preset) ? (selected.presets[preset] ?? {}) : {},
    });
  }, [selected, preset]);

  return (
    <div className="draft-editor">
      <form
        className="draft-editor"
        action={submitDraft}
        onReset={(event) => event.preventDefault()}
      >
        <input type="hidden" name="locale" value={locale} />
        <div className="editor-fields">
          <div className="editor-row">
            <label>
              <span>{copy.key}</span>
              <input
                name="key"
                maxLength={64}
                defaultValue={selected?.key}
                readOnly={Boolean(selected)}
                required
              />
            </label>
            <label>
              <span>{copy.title}</span>
              <input name="title" maxLength={200} defaultValue={selected?.title} required />
            </label>
          </div>
          <label>
            <span>{copy.importFiles}</span>
            <input
              type="file"
              accept=".html,.js,.css"
              multiple
              onChange={importSources}
              disabled={importing || saving}
              aria-label={copy.importFiles}
              aria-describedby="interactive-import-help"
            />
            <small id="interactive-import-help">{copy.importHint}</small>
          </label>
          <label>
            <span>{copy.source}</span>
            <textarea
              className="interactive-source"
              rows={16}
              spellCheck={false}
              value={html}
              onChange={(event) => setHtml(event.target.value)}
              disabled={importing}
              required
            />
          </label>
          {files.map((file) => (
            <fieldset className="interactive-companion" key={file.id} disabled={importing}>
              <legend>{file.name || copy.companionFile}</legend>
              <label>
                <span>{copy.fileName}</span>
                <input
                  value={file.name}
                  onChange={(event) => updateCompanion(file.id, { name: event.target.value })}
                  required
                  maxLength={100}
                  spellCheck={false}
                />
              </label>
              <label>
                <span>{copy.fileSource}</span>
                <textarea
                  className="interactive-source"
                  rows={6}
                  spellCheck={false}
                  value={file.source}
                  onChange={(event) => updateCompanion(file.id, { source: event.target.value })}
                />
              </label>
              <button
                type="button"
                onClick={() => setFiles((previous) => previous.filter(({ id }) => id !== file.id))}
              >
                {copy.removeFile}
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            disabled={importing || files.length >= interactiveEditorFileLimit}
            onClick={() => {
              const id = nextFileId.current++;
              setFiles((previous) => [...previous, { id, name: "", source: "" }]);
            }}
          >
            {copy.addFile}
          </button>
          <label>
            <span id="interactive-presets-label">{copy.presets}</span>
            <textarea
              className="interactive-source"
              name="presets"
              rows={6}
              spellCheck={false}
              defaultValue={JSON.stringify(selected?.presets ?? {}, null, 2)}
              aria-labelledby="interactive-presets-label"
              aria-describedby="interactive-presets-help"
            />
            <small id="interactive-presets-help">{copy.presetsHint}</small>
          </label>
        </div>
        <div className="editor-footer">
          <button className="editor-submit" type="submit" disabled={saving || importing}>
            {saving ? copy.saving : copy.save}
          </button>
          {fileError || error ? (
            <p className="error" role="alert">
              {fileError ? copy.errors[fileError] : error && copy.errors[error]}
            </p>
          ) : null}
        </div>
      </form>
      {selected ? (
        <section aria-label={copy.frame} className="interactive-review">
          <h2>
            {selected.title} · {copy.revision} {selected.revision}
          </h2>
          <div className="workflow-actions">
            <p role="status">{copy.status[selected.status]}</p>
            {selected.status === "PENDING" ? (
              <button type="button" onClick={() => router.refresh()}>
                {copy.refresh}
              </button>
            ) : null}
          </div>
          {(selected.status === "READY" || selected.status === "PUBLISHED") && preview ? (
            <form action={publish} className="interactive-publish">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="key" value={selected.key} />
              <input type="hidden" name="revision" value={selected.revision} />
              {selected.status === "READY" ? (
                <label>
                  <input type="checkbox" name="standalone" value="true" /> {copy.alsoStandalone}
                </label>
              ) : (
                <input type="hidden" name="standalone" value={String(!selected.standalone)} />
              )}
              <button className="editor-submit" type="submit" disabled={publishing}>
                {publishing
                  ? copy.publishing
                  : selected.status === "READY"
                    ? copy.publish
                    : selected.standalone
                      ? copy.removeStandalone
                      : copy.publishStandalone}
              </button>
              {selected.standalone && standaloneUrl ? (
                <a href={standaloneUrl}>{copy.openStandalone}</a>
              ) : null}
            </form>
          ) : null}
          {publishError ? (
            <p className="error" role="alert">
              {copy.errors[publishError]}
            </p>
          ) : null}
          {selected.status === "PENDING" ? <p>{copy.pendingHint}</p> : null}
          {preview !== undefined ? (
            <>
              <label>
                <span>{copy.previewPreset}</span>
                <select value={preset} onChange={(event) => setPreset(event.target.value)}>
                  <option value="">{copy.defaultPreset}</option>
                  {presetKeys.map((key) => (
                    <option key={key}>{key}</option>
                  ))}
                </select>
              </label>
              <iframe
                className="interactive-frame"
                title={copy.frame}
                srcDoc={preview}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
              />
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
