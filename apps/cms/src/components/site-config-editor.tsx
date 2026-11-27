"use client";

import {
  defaultSiteConfiguration,
  type AdminSiteConfiguration,
  type Locale,
  type SiteConfiguration,
  type SiteHeaderItem,
  type SiteLink,
  type SiteSection,
} from "@archive/contracts";
import { useActionState, useRef, useState } from "react";

import { publishSiteConfiguration, saveSiteDraft } from "@/app/[locale]/admin/site/actions";
import { siteConfigCopy } from "@/lib/site-config-copy";

import { LinkFields, OrderControls, TextField, type ContentChoice } from "./site-config-fields";
import styles from "./site-config-editor.module.css";

type Row<T> = { id: number; value: T };
type Section = Omit<SiteSection, "links"> & { links?: Row<SiteLink>[] };

const sectionKinds: SiteSection["kind"][] = ["projects", "latest", "recommended"];
const newLink = (): SiteLink => ({ label: "", target: { kind: "system", name: "archive" } });

function editableRows<T>(values: T[]): Row<T>[] {
  return values.map((value, id) => ({ id, value }));
}

function editableSections(sections: SiteSection[]): Section[] {
  return sections.map(({ links, ...section }) =>
    links ? { ...section, links: editableRows(links) } : section,
  );
}

function reordered<T>(items: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) return items;
  const sequence = [...items];
  const first = sequence[index];
  const second = sequence[target];
  if (first === undefined || second === undefined) return items;
  sequence[index] = second;
  sequence[target] = first;
  return sequence;
}

export function SiteConfigEditor({
  locale,
  snapshot,
  selectedId,
  choices,
}: {
  locale: Locale;
  snapshot: AdminSiteConfiguration;
  selectedId: string | null;
  choices: ContentChoice[];
}) {
  const copy = siteConfigCopy(locale);
  const [hero, setHero] = useState(snapshot.config.hero);
  const [sections, setSections] = useState(() => editableSections(snapshot.config.sections));
  const [header, setHeader] = useState(() => editableRows<SiteHeaderItem>(snapshot.config.header));
  const [dirty, setDirty] = useState(false);
  const [sectionKind, setSectionKind] = useState<SiteSection["kind"]>("recommended");
  const [preview, setPreview] = useState(false);
  const [previewMobile, setPreviewMobile] = useState(false);
  const nextId = useRef(20);
  const [saveError, saveAction, saving] = useActionState(saveSiteDraft, null);
  const [publishError, publishAction, publishing] = useActionState(publishSiteConfiguration, null);

  const unselectedKinds = sectionKinds.filter(
    (kind) => !sections.some((section) => section.kind === kind),
  );
  const addableKind = unselectedKinds.includes(sectionKind) ? sectionKind : unselectedKinds[0];
  const setSection = (next: Section) => {
    setSections((values) => values.map((section) => (section.kind === next.kind ? next : section)));
    setDirty(true);
  };
  const serialized: SiteConfiguration = {
    hero,
    sections: sections.map(({ links, ...section }) =>
      links ? { ...section, links: links.map(({ value }) => value) } : section,
    ),
    header: header.map(({ value }) => value),
  };
  const previewQuery = new URLSearchParams();
  if (selectedId) previewQuery.set("revisionId", selectedId);
  if (previewMobile) previewQuery.set("device", "mobile");
  const previewPath =
    "/admin/site-preview/" + locale + (previewQuery.size ? "?" + previewQuery.toString() : "");
  const updating = saving || publishing;
  const restoreDefaults = () => {
    const defaults = defaultSiteConfiguration(locale);
    setHero(defaults.hero);
    setSections(editableSections(defaults.sections));
    setHeader(editableRows(defaults.header));
    setPreview(false);
    setDirty(true);
  };

  return (
    <>
      <form className={styles.editor} action={saveAction} onChange={() => setDirty(true)}>
        <input type="hidden" name="locale" value={locale} />
        <input
          type="hidden"
          name="expectedDraftRevisionId"
          value={snapshot.draftRevisionId ?? ""}
        />
        <input type="hidden" name="config" value={JSON.stringify(serialized)} />
        {selectedId ? (
          <div className={styles.controls}>
            <button type="button" disabled={dirty || updating} onClick={restoreDefaults}>
              {copy.editDefaults}
            </button>
          </div>
        ) : null}

        <fieldset className={styles.panel} disabled={updating}>
          <legend>{copy.hero}</legend>
          {(["eyebrow", "first", "last", "description"] as const).map((key) => (
            <TextField
              key={key}
              label={copy[key]}
              value={hero[key]}
              onChange={(value) => setHero((current) => ({ ...current, [key]: value }))}
              maxLength={key === "description" ? 800 : key === "eyebrow" ? 100 : 140}
              multiline={key === "description"}
              required
            />
          ))}
          {(["primary", "secondary"] as const).map((key) => (
            <fieldset className={styles.item} key={key}>
              <legend>{copy[key]}</legend>
              <LinkFields
                link={hero[key]}
                copy={copy}
                choices={choices}
                change={(value) => setHero((current) => ({ ...current, [key]: value }))}
              />
            </fieldset>
          ))}
        </fieldset>

        <fieldset className={styles.panel} disabled={updating}>
          <legend>{copy.sections}</legend>
          {sections.map((section, index) => (
            <fieldset className={styles.item} key={section.kind}>
              <legend>{copy[section.kind]}</legend>
              <OrderControls
                index={index}
                count={sections.length}
                copy={copy}
                move={(delta) => {
                  setSections((values) => reordered(values, index, delta));
                  setDirty(true);
                }}
                remove={() => {
                  setSections((values) => values.filter(({ kind }) => kind !== section.kind));
                  setDirty(true);
                }}
              />
              <label className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={section.visible}
                  onChange={(event) =>
                    setSection({ ...section, visible: event.currentTarget.checked })
                  }
                />
                {copy.visible}
              </label>
              <TextField
                label={copy.sectionTitle}
                maxLength={120}
                value={section.title ?? ""}
                onChange={(value) => {
                  const next = { ...section };
                  if (value.trim()) next.title = value;
                  else delete next.title;
                  setSection(next);
                }}
              />
              <TextField
                label={copy.eyebrow}
                maxLength={120}
                value={section.eyebrow ?? ""}
                onChange={(value) => {
                  const next = { ...section };
                  if (value.trim()) next.eyebrow = value;
                  else delete next.eyebrow;
                  setSection(next);
                }}
              />
              <label className={styles.field}>
                <span>{copy.limit}</span>
                <input
                  type="number"
                  value={section.limit ?? ""}
                  min={1}
                  max={12}
                  onChange={(event) => {
                    const next = { ...section };
                    const limit = event.currentTarget.valueAsNumber;
                    if (Number.isNaN(limit)) delete next.limit;
                    else next.limit = limit;
                    setSection(next);
                  }}
                />
              </label>
              {section.kind === "projects" ? (
                <fieldset className={styles.item}>
                  <legend>{copy.lead}</legend>
                  <label className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={section.lead !== undefined}
                      onChange={(event) => {
                        const next = { ...section };
                        if (event.currentTarget.checked)
                          next.lead = { ...newLink(), description: "" };
                        else delete next.lead;
                        setSection(next);
                      }}
                    />
                    {copy.editLead}
                  </label>
                  {section.lead ? (
                    <>
                      <LinkFields
                        link={section.lead}
                        copy={copy}
                        choices={choices}
                        change={(link) => {
                          if (section.lead)
                            setSection({ ...section, lead: { ...section.lead, ...link } });
                        }}
                      />
                      <TextField
                        label={copy.description}
                        value={section.lead.description}
                        maxLength={500}
                        multiline
                        required
                        onChange={(description) => {
                          if (section.lead)
                            setSection({ ...section, lead: { ...section.lead, description } });
                        }}
                      />
                    </>
                  ) : null}
                </fieldset>
              ) : null}
              {section.kind !== "latest" ? (
                <>
                  {(section.links ?? []).map(({ id, value }, linkIndex, rows) => (
                    <fieldset className={styles.item} key={id}>
                      <legend>
                        {copy.label} {linkIndex + 1}
                      </legend>
                      <LinkFields
                        link={value}
                        choices={choices}
                        copy={copy}
                        change={(link) =>
                          setSection({
                            ...section,
                            links: rows.map((row) => (row.id === id ? { id, value: link } : row)),
                          })
                        }
                      />
                      <OrderControls
                        index={linkIndex}
                        count={rows.length}
                        copy={copy}
                        move={(delta) =>
                          setSection({
                            ...section,
                            links: reordered(rows, linkIndex, delta),
                          })
                        }
                        remove={() => {
                          const next = { ...section };
                          const remaining = rows.filter((row) => row.id !== id);
                          if (remaining.length) next.links = remaining;
                          else delete next.links;
                          setSection(next);
                        }}
                      />
                    </fieldset>
                  ))}
                  <button
                    type="button"
                    disabled={(section.links?.length ?? 0) >= 8}
                    onClick={() =>
                      setSection({
                        ...section,
                        links: [
                          ...(section.links ?? []),
                          { id: nextId.current++, value: newLink() },
                        ],
                      })
                    }
                  >
                    {copy.addLink}
                  </button>
                </>
              ) : null}
            </fieldset>
          ))}
          {addableKind ? (
            <div className={styles.add}>
              <label className={styles.field}>
                <span>{copy.addSection}</span>
                <select
                  value={addableKind}
                  onChange={(event) => {
                    event.stopPropagation();
                    const kind = sectionKinds.find((value) => value === event.currentTarget.value);
                    if (kind) setSectionKind(kind);
                  }}
                >
                  {unselectedKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {copy[kind]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => {
                  setSections((values) => [...values, { kind: addableKind, visible: true }]);
                  setDirty(true);
                }}
              >
                {copy.addSection}
              </button>
            </div>
          ) : null}
        </fieldset>

        <fieldset className={styles.panel} disabled={updating}>
          <legend>{copy.header}</legend>
          {header.map(({ id, value }, index) => {
            const update = (item: SiteHeaderItem) =>
              setHeader((items) => items.map((row) => (row.id === id ? { id, value: item } : row)));
            return (
              <fieldset className={styles.item} key={id}>
                <legend>
                  {copy.menuItem} {index + 1}
                </legend>
                <LinkFields
                  link={value}
                  label={copy.menuLabel}
                  copy={copy}
                  choices={choices}
                  change={(link) => update({ ...value, ...link })}
                />
                <TextField
                  label={copy.group}
                  value={value.group ?? ""}
                  maxLength={60}
                  onChange={(group) => {
                    const next = { ...value };
                    if (group.trim()) next.group = group;
                    else delete next.group;
                    update(next);
                  }}
                />
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={value.mobile}
                    onChange={(event) => update({ ...value, mobile: event.currentTarget.checked })}
                  />
                  {copy.mobile}
                </label>
                <OrderControls
                  index={index}
                  count={header.length}
                  copy={copy}
                  move={(delta) => {
                    setHeader((values) => reordered(values, index, delta));
                    setDirty(true);
                  }}
                  remove={() => {
                    setHeader((values) => values.filter((row) => row.id !== id));
                    setDirty(true);
                  }}
                />
              </fieldset>
            );
          })}
          <button
            type="button"
            disabled={header.length >= 10}
            onClick={() => {
              const id = nextId.current++;
              setHeader((values) => [...values, { id, value: { ...newLink(), mobile: true } }]);
              setDirty(true);
            }}
          >
            {copy.addMenuItem}
          </button>
        </fieldset>
        {saveError ? (
          <p className="studio-error" role="alert">
            {copy[saveError]}
          </p>
        ) : null}
        <button className={styles.primary} type="submit" disabled={updating}>
          {copy.save}
        </button>
      </form>

      <section className={styles.panel} aria-labelledby="site-preview-title">
        <h2 id="site-preview-title">{copy.preview}</h2>
        <p>{copy.previewHint}</p>
        <div className={styles.controls}>
          <button type="button" aria-expanded={preview} onClick={() => setPreview(!preview)}>
            {preview ? copy.closePreview : copy.openPreview}
          </button>
          {preview ? (
            <>
              <button
                type="button"
                aria-pressed={!previewMobile}
                onClick={() => setPreviewMobile(false)}
              >
                {copy.desktop}
              </button>
              <button
                type="button"
                aria-pressed={previewMobile}
                onClick={() => setPreviewMobile(true)}
              >
                {copy.mobileSize}
              </button>
            </>
          ) : null}
        </div>
        {preview ? (
          <div className={styles.previewViewport}>
            <iframe
              className={styles.previewFrame}
              data-device={previewMobile ? "mobile" : "desktop"}
              title={copy.preview}
              src={previewPath}
              sandbox="allow-same-origin"
              referrerPolicy="no-referrer"
            />
          </div>
        ) : null}
      </section>

      <section className={styles.panel} aria-labelledby="site-publication-title">
        <h2 id="site-publication-title">{copy.publishPanel}</h2>
        {selectedId ? (
          <form action={publishAction}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="revisionId" value={selectedId} />
            <input
              type="hidden"
              name="expectedDraftRevisionId"
              value={snapshot.draftRevisionId ?? ""}
            />
            <input
              type="hidden"
              name="expectedPublishedRevisionId"
              value={snapshot.publishedRevisionId ?? ""}
            />
            {snapshot.pendingPublications.length ? (
              <label className={styles.field}>
                <span>{copy.publishTogether}</span>
                <select name="publicationChoice" disabled={updating || dirty}>
                  <option value="">{copy.publishAlone}</option>
                  {snapshot.pendingPublications.map(({ input, label }) => (
                    <option key={input.localizedRevisionId} value={input.localizedRevisionId}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {publishError ? (
              <p className="studio-error" role="alert">
                {copy[publishError]}
              </p>
            ) : null}
            {dirty ? <p>{copy.saveFirst}</p> : null}
            <button
              className={styles.primary}
              type="submit"
              disabled={updating || dirty || selectedId === snapshot.publishedRevisionId}
            >
              {selectedId === snapshot.draftRevisionId ? copy.publish : copy.restore}
            </button>
          </form>
        ) : (
          <p>{copy.saveFirst}</p>
        )}
      </section>
    </>
  );
}
