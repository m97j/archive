import {
  defaultSiteConfiguration,
  isReservedPublicationPath,
  safeSiteExternalUrl,
  type AdminSiteConfiguration,
  type Locale,
  type PublicSiteConfiguration,
  type PublishRevisionInput,
  type PublishSiteConfigurationInput,
  type SaveSiteConfigurationInput,
  type SiteConfiguration,
  type SiteLinkTarget,
} from "@archive/contracts";
import { and, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";

import type { ArchiveDatabase } from "./index.js";
import { publishLocalizedRevision } from "./publication.js";
import {
  contentRevisions,
  contents,
  localizedRevisions,
  outboxEvents,
  publicationPointers,
  renderArtifacts,
  siteConfigurationReleases,
  siteConfigurationRevisions,
  siteConfigurations,
} from "./schema/index.js";

type Reader = Pick<ArchiveDatabase, "select" | "selectDistinctOn">;
type SiteConfigurationErrorCode =
  | "SITE_CONFIG_STALE"
  | "SITE_CONFIG_REVISION_NOT_FOUND"
  | "SITE_CONFIG_DUPLICATE_SECTION"
  | "SITE_CONFIG_INVALID_LINK"
  | "SITE_CONFIG_UNPUBLISHED_TARGET"
  | "SITE_CONFIG_INVALID_PUBLICATION";

export class SiteConfigurationError extends Error {
  override readonly name = "SiteConfigurationError";
  constructor(
    readonly code: SiteConfigurationErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function getPointers(db: Reader, locale: Locale) {
  return db
    .select()
    .from(siteConfigurations)
    .where(eq(siteConfigurations.locale, locale))
    .limit(1)
    .then(([pointer]) => pointer);
}

function getRevision(db: Reader, locale: Locale, revisionId: string) {
  return db
    .select({ id: siteConfigurationRevisions.id, config: siteConfigurationRevisions.config })
    .from(siteConfigurationRevisions)
    .where(
      and(
        eq(siteConfigurationRevisions.locale, locale),
        eq(siteConfigurationRevisions.id, revisionId),
      ),
    )
    .limit(1)
    .then(([revision]) => revision);
}

function collectTargets(config: SiteConfiguration, includeHidden = false): SiteLinkTarget[] {
  const sections = includeHidden
    ? config.sections
    : config.sections.filter(({ visible }) => visible);
  return [
    config.hero.primary.target,
    config.hero.secondary.target,
    ...config.header.map(({ target }) => target),
    ...sections.flatMap(({ kind, lead, links }) => [
      ...(kind === "projects" && lead ? [lead.target] : []),
      ...(links ?? []).map(({ target }) => target),
    ]),
  ];
}

function validateConfiguration(config: SiteConfiguration) {
  if (new Set(config.sections.map(({ kind }) => kind)).size !== config.sections.length) {
    throw new SiteConfigurationError(
      "SITE_CONFIG_DUPLICATE_SECTION",
      "Each home section can appear once",
    );
  }
  if (
    collectTargets(config, true).some(
      (target) => target.kind === "external" && !safeSiteExternalUrl(target.url),
    )
  ) {
    throw new SiteConfigurationError(
      "SITE_CONFIG_INVALID_LINK",
      "External links must be valid HTTPS URLs",
    );
  }
}

function contentIds(config: SiteConfiguration) {
  return [
    ...new Set(
      collectTargets(config).flatMap((target) =>
        target.kind === "content" ? [target.contentId.toLowerCase()] : [],
      ),
    ),
  ];
}

function isSiteDocumentPath(locale: Locale, path: string) {
  if (!path.startsWith(`/${locale}/`) || path.includes("//") || isReservedPublicationPath(path)) {
    return false;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(path).normalize("NFKC").toLowerCase();
  } catch {
    return false;
  }
  return (
    !/\s|%|\/$/.test(decoded) &&
    !decoded.startsWith(`/${locale}/labs/`) &&
    !/^\/[^/]+\/(archive|spaces\/(about|work|research|docs|logs))$/.test(decoded)
  );
}

async function getContentPaths(
  db: Reader,
  locale: Locale,
  ids: string[],
  lockForPublication = false,
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const candidates = db
    .select({ id: publicationPointers.contentId, path: publicationPointers.path })
    .from(publicationPointers)
    .innerJoin(contents, eq(contents.id, publicationPointers.contentId))
    .where(
      and(
        eq(publicationPointers.locale, locale),
        inArray(publicationPointers.contentId, ids),
        eq(contents.visibility, "PUBLIC"),
        isNull(contents.archivedAt),
      ),
    );
  const rows = await (lockForPublication
    ? candidates.for("share", { of: [contents, publicationPointers] })
    : candidates);
  return Object.fromEntries(
    rows.filter(({ path }) => isSiteDocumentPath(locale, path)).map(({ id, path }) => [id, path]),
  );
}

export async function getPublicSiteConfiguration(
  db: ArchiveDatabase,
  locale: Locale,
): Promise<PublicSiteConfiguration> {
  const [revision] = await db
    .select({ id: siteConfigurationRevisions.id, config: siteConfigurationRevisions.config })
    .from(siteConfigurations)
    .innerJoin(
      siteConfigurationRevisions,
      and(
        eq(siteConfigurationRevisions.id, siteConfigurations.publishedRevisionId),
        eq(siteConfigurationRevisions.locale, siteConfigurations.locale),
      ),
    )
    .where(eq(siteConfigurations.locale, locale))
    .limit(1);
  const published = revision?.config ?? defaultSiteConfiguration(locale);
  const config = { ...published, sections: published.sections.filter(({ visible }) => visible) };
  return {
    config,
    contentPaths: await getContentPaths(db, locale, contentIds(config)),
    revisionId: revision?.id ?? null,
  };
}

async function pendingPublications(
  db: Reader,
  locale: Locale,
  ids: string[],
): Promise<AdminSiteConfiguration["pendingPublications"]> {
  if (ids.length === 0) return [];
  const candidates = await db
    .selectDistinctOn([contents.id], {
      contentId: contents.id,
      title: localizedRevisions.title,
      slug: localizedRevisions.slug,
      localizedRevisionId: localizedRevisions.id,
      artifactId: renderArtifacts.id,
      currentRevisionId: publicationPointers.localizedRevisionId,
      currentArtifactId: publicationPointers.artifactId,
    })
    .from(contents)
    .innerJoin(contentRevisions, eq(contentRevisions.contentId, contents.id))
    .innerJoin(
      localizedRevisions,
      and(
        eq(localizedRevisions.revisionId, contentRevisions.id),
        eq(localizedRevisions.locale, locale),
      ),
    )
    .innerJoin(
      renderArtifacts,
      and(
        eq(renderArtifacts.localizedRevisionId, localizedRevisions.id),
        eq(renderArtifacts.sourceHash, localizedRevisions.sourceHash),
      ),
    )
    .leftJoin(
      publicationPointers,
      and(eq(publicationPointers.contentId, contents.id), eq(publicationPointers.locale, locale)),
    )
    .where(
      and(
        inArray(contents.id, ids),
        eq(contents.visibility, "PUBLIC"),
        isNull(contents.archivedAt),
        inArray(contentRevisions.status, ["APPROVED", "PUBLISHED"]),
        inArray(localizedRevisions.translationStatus, ["REVIEWED", "PUBLISHED"]),
        eq(renderArtifacts.schemaVersion, 1),
      ),
    )
    .orderBy(contents.id, desc(contentRevisions.revisionNumber), desc(renderArtifacts.compiledAt));
  return candidates.flatMap((candidate) => {
    if (
      candidate.currentRevisionId === candidate.localizedRevisionId &&
      candidate.currentArtifactId === candidate.artifactId
    )
      return [];
    const path = `/${locale}/${candidate.slug.replace(/^\/+/, "")}`;
    if (!isSiteDocumentPath(locale, path)) return [];
    return [
      {
        label: candidate.title,
        input: {
          contentId: candidate.contentId,
          localizedRevisionId: candidate.localizedRevisionId,
          artifactId: candidate.artifactId,
          locale,
          path,
        },
      },
    ];
  });
}

export async function getAdminSiteConfiguration(
  db: Reader,
  locale: Locale,
  revisionId?: string,
): Promise<AdminSiteConfiguration> {
  const pointer = await getPointers(db, locale);
  const selected = revisionId ?? pointer?.draftRevisionId ?? pointer?.publishedRevisionId;
  const [revision, revisions] = await Promise.all([
    selected ? getRevision(db, locale, selected) : undefined,
    db
      .select({
        id: siteConfigurationRevisions.id,
        number: siteConfigurationRevisions.revisionNumber,
        createdAt: siteConfigurationRevisions.createdAt,
      })
      .from(siteConfigurationRevisions)
      .where(eq(siteConfigurationRevisions.locale, locale))
      .orderBy(desc(siteConfigurationRevisions.revisionNumber))
      .limit(100),
  ]);
  if (revisionId && !revision)
    throw new SiteConfigurationError(
      "SITE_CONFIG_REVISION_NOT_FOUND",
      "This site revision does not exist for the selected language",
    );
  const config = revision?.config ?? defaultSiteConfiguration(locale);
  const ids = contentIds(config);
  const [contentPaths, candidates] = await Promise.all([
    getContentPaths(db, locale, ids),
    pendingPublications(db, locale, ids),
  ]);
  return {
    config,
    contentPaths,
    draftRevisionId: pointer?.draftRevisionId ?? null,
    publishedRevisionId: pointer?.publishedRevisionId ?? null,
    revisions: revisions.map(({ createdAt, ...item }) => ({
      ...item,
      createdAt: createdAt.toISOString(),
    })),
    pendingPublications: candidates,
  };
}

async function lockSiteLocale(db: Pick<ArchiveDatabase, "execute">, locale: Locale) {
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"site-configuration:" + locale}, 0))`,
  );
}

function rejectStale(): never {
  throw new SiteConfigurationError(
    "SITE_CONFIG_STALE",
    "The saved draft or publication changed. Reload before trying again",
  );
}

export async function saveSiteConfigurationDraft(
  db: ArchiveDatabase,
  locale: Locale,
  input: SaveSiteConfigurationInput,
  actorId: string,
): Promise<AdminSiteConfiguration> {
  validateConfiguration(input.config);
  return db.transaction(async (tx) => {
    await lockSiteLocale(tx, locale);
    const pointer = await getPointers(tx, locale);
    if ((pointer?.draftRevisionId ?? null) !== input.expectedDraftRevisionId) rejectStale();
    const [latest] = await tx
      .select({ value: max(siteConfigurationRevisions.revisionNumber) })
      .from(siteConfigurationRevisions)
      .where(eq(siteConfigurationRevisions.locale, locale));
    const [revision] = await tx
      .insert(siteConfigurationRevisions)
      .values({
        locale,
        revisionNumber: (latest?.value ?? 0) + 1,
        config: input.config,
        authoredBy: actorId,
      })
      .returning({ id: siteConfigurationRevisions.id });
    if (!revision) throw new Error("Unable to store site configuration");
    await tx
      .insert(siteConfigurations)
      .values({ locale, draftRevisionId: revision.id })
      .onConflictDoUpdate({
        target: siteConfigurations.locale,
        set: { draftRevisionId: revision.id },
      });
    return getAdminSiteConfiguration(tx, locale);
  });
}

async function validatePairedPublication(
  db: Reader,
  publication: PublishRevisionInput,
  locale: Locale,
  ids: string[],
) {
  if (
    publication.locale !== locale ||
    !ids.includes(publication.contentId.toLowerCase()) ||
    !isSiteDocumentPath(locale, publication.path)
  ) {
    throw new SiteConfigurationError(
      "SITE_CONFIG_INVALID_PUBLICATION",
      "The document must be a linked target in this language at a valid content path",
    );
  }
  const [document] = await db
    .select({ id: contents.id })
    .from(contents)
    .where(
      and(
        eq(contents.id, publication.contentId),
        eq(contents.visibility, "PUBLIC"),
        isNull(contents.archivedAt),
      ),
    )
    .for("share")
    .limit(1);
  if (!document) {
    throw new SiteConfigurationError(
      "SITE_CONFIG_INVALID_PUBLICATION",
      "The document must be public and active before the paired release",
    );
  }
}

export async function publishSiteConfiguration(
  db: ArchiveDatabase,
  locale: Locale,
  input: PublishSiteConfigurationInput,
  actorId: string,
): Promise<AdminSiteConfiguration> {
  return db.transaction(async (tx) => {
    await lockSiteLocale(tx, locale);
    const pointer = await getPointers(tx, locale);
    if (
      (pointer?.draftRevisionId ?? null) !== input.expectedDraftRevisionId ||
      (pointer?.publishedRevisionId ?? null) !== input.expectedPublishedRevisionId
    )
      rejectStale();
    const revision = await getRevision(tx, locale, input.revisionId);
    if (!pointer || !revision)
      throw new SiteConfigurationError(
        "SITE_CONFIG_REVISION_NOT_FOUND",
        "This site revision does not exist for the selected language",
      );

    validateConfiguration(revision.config);
    const ids = contentIds(revision.config);
    const publishedAt = new Date();
    let publication;
    if (input.publication) {
      await validatePairedPublication(tx, input.publication, locale, ids);
      publication = await publishLocalizedRevision(tx, input.publication, {
        actorId,
        now: publishedAt,
      });
    }
    const paths = await getContentPaths(tx, locale, ids, true);
    if (ids.some((id) => !Object.hasOwn(paths, id))) {
      throw new SiteConfigurationError(
        "SITE_CONFIG_UNPUBLISHED_TARGET",
        "Publish linked content in this language or remove the link",
      );
    }
    if (pointer.publishedRevisionId === revision.id && !publication) {
      return getAdminSiteConfiguration(tx, locale);
    }
    const releaseVersion = pointer.releaseVersion + 1;
    await tx
      .update(siteConfigurations)
      .set({ publishedRevisionId: revision.id, releaseVersion })
      .where(eq(siteConfigurations.locale, locale));
    await tx.insert(siteConfigurationReleases).values({
      locale,
      releaseVersion,
      revisionId: revision.id,
      actorId,
      publishedAt,
      ...(publication ? { documentPublication: publication } : {}),
    });
    await tx.insert(outboxEvents).values({
      eventType: "SITE_CONFIG_PUBLISHED",
      aggregateType: "SITE_CONFIGURATION",
      aggregateId: pointer.id,
      aggregateVersion: releaseVersion,
      payload: { locale },
      occurredAt: publishedAt,
      availableAt: publishedAt,
    });
    return getAdminSiteConfiguration(tx, locale);
  });
}
