import { createHash, randomUUID } from "node:crypto";

import { interactiveKeyPattern, LOCALES, type Locale } from "@archive/contracts";
import type {
  InteractiveArtifact,
  InteractiveDraftInput,
  InteractivePublicQuery,
  InteractiveRevision,
  RenderBlock,
} from "@archive/contracts";
import { and, desc, eq, exists, inArray, sql } from "drizzle-orm";

import type { ArchiveDatabase } from "./index.js";
import {
  contents,
  interactiveArtifacts,
  interactivePublications,
  interactiveRevisions,
  interactiveStandalonePublications,
  jobs,
  publicationPointers,
  redirectHistory,
  renderArtifacts,
} from "./schema/index.js";

type InteractiveReference = Extract<RenderBlock, { type: "interactive" }>;

export type InteractiveRevisionSummary = Omit<
  InteractiveRevision,
  "html" | "files" | "preparedHtml"
>;

export const INTERACTIVE_JOB = "PREPARE_INTERACTIVE";

export class InteractiveInvariantError extends Error {
  constructor(
    readonly code:
      "INTERACTIVE_NOT_READY" | "INTERACTIVE_STANDALONE_PATH_TAKEN" | "DRAFT_KEY_TAKEN",
    message: string,
  ) {
    super(message);
  }
}

const revisionFields = {
  id: interactiveRevisions.id,
  key: interactiveRevisions.key,
  revision: interactiveRevisions.revision,
  title: interactiveRevisions.title,
  presets: interactiveRevisions.presets,
  jobStatus: jobs.status,
  artifactId: interactiveArtifacts.id,
  publishedRevisionId: interactivePublications.revisionId,
  standaloneRevisionId: interactiveStandalonePublications.revisionId,
};

function revisionQuery(db: ArchiveDatabase, includeSource = true) {
  return db
    .select({
      ...revisionFields,
      html: includeSource ? interactiveRevisions.sourceHtml : sql<string>`''`,
      files: includeSource
        ? interactiveRevisions.sourceFiles
        : sql<Record<string, string>>`'{}'::jsonb`,
      preparedHtml: includeSource ? interactiveArtifacts.html : sql<string | null>`null`,
    })
    .from(interactiveRevisions)
    .innerJoin(jobs, eq(jobs.id, interactiveRevisions.jobId))
    .leftJoin(interactiveArtifacts, eq(interactiveArtifacts.revisionId, interactiveRevisions.id))
    .leftJoin(
      interactivePublications,
      eq(interactivePublications.revisionId, interactiveRevisions.id),
    )
    .leftJoin(
      interactiveStandalonePublications,
      and(
        eq(interactiveStandalonePublications.key, interactiveRevisions.key),
        eq(interactiveStandalonePublications.revisionId, interactiveRevisions.id),
      ),
    );
}

type RevisionRow = Awaited<ReturnType<typeof revisionQuery>>[number];

function asRevisionSummary(row: RevisionRow): InteractiveRevisionSummary {
  const { jobStatus, artifactId, publishedRevisionId, standaloneRevisionId } = row;
  const status: InteractiveRevision["status"] = publishedRevisionId
    ? "PUBLISHED"
    : artifactId
      ? "READY"
      : jobStatus === "FAILED"
        ? "FAILED"
        : "PENDING";
  return {
    id: row.id,
    key: row.key,
    revision: row.revision,
    title: row.title,
    presets: row.presets,
    status,
    standalone: standaloneRevisionId !== null,
  };
}

function asRevision(row: RevisionRow): InteractiveRevision {
  const { html, files, preparedHtml } = row;
  return {
    ...asRevisionSummary(row),
    html,
    ...(Object.keys(files).length > 0 ? { files } : {}),
    ...(preparedHtml !== null ? { preparedHtml } : {}),
  };
}

export async function getInteractiveRevision(
  db: ArchiveDatabase,
  key: string,
  revision: number,
): Promise<InteractiveRevision | undefined> {
  const [row] = await revisionQuery(db)
    .where(and(eq(interactiveRevisions.key, key), eq(interactiveRevisions.revision, revision)))
    .limit(1);
  return row === undefined ? undefined : asRevision(row);
}

export async function listInteractiveRevisions(
  db: ArchiveDatabase,
): Promise<{ items: InteractiveRevisionSummary[] }> {
  const rows = await revisionQuery(db, false)
    .orderBy(desc(interactiveRevisions.createdAt), desc(interactiveRevisions.id))
    .limit(100);
  return {
    items: rows.map(asRevisionSummary),
  };
}

export async function createInteractiveRevision(
  db: Pick<ArchiveDatabase, "transaction">,
  input: InteractiveDraftInput,
  actorId: string,
  options: { newKeyOnly?: boolean } = {},
): Promise<InteractiveRevision> {
  return db.transaction(async (tx) => {
    await lockInteractiveKey(tx, input.key);
    const [previous] = await tx
      .select({ revision: interactiveRevisions.revision })
      .from(interactiveRevisions)
      .where(eq(interactiveRevisions.key, input.key))
      .orderBy(desc(interactiveRevisions.revision))
      .limit(1);
    if (previous && options.newKeyOnly) {
      throw new InteractiveInvariantError("DRAFT_KEY_TAKEN", "A new draft key is required");
    }
    const revision = (previous?.revision ?? 0) + 1;
    const id = randomUUID();
    const jobId = randomUUID();
    await tx.insert(jobs).values({
      id: jobId,
      type: INTERACTIVE_JOB,
      payload: { revisionId: id },
      maxAttempts: 3,
    });
    await tx.insert(interactiveRevisions).values({
      id,
      key: input.key,
      revision,
      title: input.title,
      sourceHtml: input.html,
      sourceFiles: input.files ?? {},
      presets: input.presets,
      sourceHash: hashInteractiveSource(input.html, input.files),
      actorId,
      jobId,
    });
    return { ...input, id, revision, status: "PENDING", standalone: false };
  });
}

const keyPattern = new RegExp(interactiveKeyPattern);

async function lockInteractiveKey(
  db: Pick<ArchiveDatabase, "execute">,
  key: string,
): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"interactive:" + key}, 0))`);
}

export async function interactiveStandalonePathTaken(
  db: ArchiveDatabase,
  locale: Locale,
  path: string,
): Promise<boolean> {
  const prefix = `/${locale}/labs/`;
  if (!path.startsWith(prefix)) return false;
  const key = path.slice(prefix.length);
  if (!keyPattern.test(key)) return false;
  await lockInteractiveKey(db, key);
  const [publication] = await db
    .select({ key: interactiveStandalonePublications.key })
    .from(interactiveStandalonePublications)
    .where(eq(interactiveStandalonePublications.key, key))
    .limit(1);
  return publication !== undefined;
}

export async function publishInteractiveRevision(
  db: ArchiveDatabase,
  key: string,
  revision: number,
  actorId: string,
  standalone?: boolean,
): Promise<InteractiveRevision | undefined> {
  return db.transaction(async (tx) => {
    await lockInteractiveKey(tx, key);
    const [row] = await revisionQuery(tx as unknown as ArchiveDatabase)
      .where(and(eq(interactiveRevisions.key, key), eq(interactiveRevisions.revision, revision)))
      .limit(1);
    if (!row) return undefined;
    if (!row.artifactId) {
      throw new InteractiveInvariantError(
        "INTERACTIVE_NOT_READY",
        "An interactive revision must be prepared before publication",
      );
    }
    await tx
      .insert(interactivePublications)
      .values({ revisionId: row.id, actorId })
      .onConflictDoNothing();
    if (standalone === true) {
      const paths = LOCALES.map((locale) => `/${locale}/labs/${key}`);
      const [taken] = await tx
        .select({ path: publicationPointers.path })
        .from(publicationPointers)
        .where(inArray(publicationPointers.path, paths))
        .limit(1);
      const [redirect] = await tx
        .select({ path: redirectHistory.fromPath })
        .from(redirectHistory)
        .where(inArray(redirectHistory.fromPath, paths))
        .limit(1);
      if (taken || redirect) {
        throw new InteractiveInvariantError(
          "INTERACTIVE_STANDALONE_PATH_TAKEN",
          "The standalone URL is already used by a document or redirect",
        );
      }
      await tx
        .insert(interactiveStandalonePublications)
        .values({ key, revisionId: row.id, actorId })
        .onConflictDoUpdate({
          target: interactiveStandalonePublications.key,
          set: { revisionId: row.id, actorId, publishedAt: new Date() },
        });
    } else if (standalone === false) {
      await tx
        .delete(interactiveStandalonePublications)
        .where(
          and(
            eq(interactiveStandalonePublications.key, key),
            eq(interactiveStandalonePublications.revisionId, row.id),
          ),
        );
    }
    return {
      ...asRevision(row),
      status: "PUBLISHED",
      standalone: standalone ?? row.standaloneRevisionId !== null,
    };
  });
}

export function hashInteractiveHtml(html: string): string {
  return createHash("sha256").update(html, "utf8").digest("hex");
}

export function hashInteractiveSource(html: string, files: Record<string, string> = {}): string {
  const names = Object.keys(files).sort();
  if (names.length === 0) return hashInteractiveHtml(html);
  return createHash("sha256")
    .update(JSON.stringify([html, names.map((name) => [name, files[name]])]), "utf8")
    .digest("hex");
}

export async function loadInteractiveSource(db: ArchiveDatabase, revisionId: string) {
  const [source] = await db
    .select({
      html: interactiveRevisions.sourceHtml,
      files: interactiveRevisions.sourceFiles,
      sourceHash: interactiveRevisions.sourceHash,
    })
    .from(interactiveRevisions)
    .where(eq(interactiveRevisions.id, revisionId))
    .limit(1);
  return source;
}

export async function completeInteractivePreparation(
  db: ArchiveDatabase,
  jobId: string,
  workerId: string,
  revisionId: string,
  sourceHash: string,
  html: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [lease] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.status, "RUNNING"), eq(jobs.lockedBy, workerId)))
      .for("update")
      .limit(1);
    if (!lease) throw new Error("INTERACTIVE_JOB_LEASE_LOST");
    const [revision] = await tx
      .select({ id: interactiveRevisions.id })
      .from(interactiveRevisions)
      .where(
        and(
          eq(interactiveRevisions.id, revisionId),
          eq(interactiveRevisions.jobId, jobId),
          eq(interactiveRevisions.sourceHash, sourceHash),
        ),
      )
      .limit(1);
    if (!revision) throw new Error("INTERACTIVE_SOURCE_MISMATCH");
    await tx.insert(interactiveArtifacts).values({
      revisionId,
      html,
      sourceHash,
      artifactHash: hashInteractiveHtml(html),
    });
    await tx
      .update(jobs)
      .set({
        status: "SUCCEEDED",
        lockedAt: null,
        lockedBy: null,
        updatedAt: new Date(),
      })
      .where(eq(jobs.id, jobId));
  });
}

function publishedArtifactQuery(db: ArchiveDatabase) {
  return db
    .select({
      title: interactiveRevisions.title,
      html: interactiveArtifacts.html,
      presets: interactiveRevisions.presets,
      standaloneRevisionId: interactiveStandalonePublications.revisionId,
    })
    .from(interactiveRevisions)
    .innerJoin(interactiveArtifacts, eq(interactiveArtifacts.revisionId, interactiveRevisions.id))
    .innerJoin(
      interactivePublications,
      eq(interactivePublications.revisionId, interactiveRevisions.id),
    )
    .leftJoin(
      interactiveStandalonePublications,
      and(
        eq(interactiveStandalonePublications.key, interactiveRevisions.key),
        eq(interactiveStandalonePublications.revisionId, interactiveRevisions.id),
      ),
    );
}

function referenceCondition(reference: Pick<InteractiveReference, "key" | "revision" | "preset">) {
  return and(
    eq(interactiveRevisions.key, reference.key),
    eq(interactiveRevisions.revision, reference.revision),
    reference.preset === undefined
      ? undefined
      : sql`${interactiveRevisions.presets} ? ${reference.preset}`,
  );
}

export async function hasPublishedInteractiveReference(
  db: ArchiveDatabase,
  reference: InteractiveReference,
): Promise<boolean> {
  const rows = await db
    .select({ id: interactiveRevisions.id })
    .from(interactiveRevisions)
    .innerJoin(interactiveArtifacts, eq(interactiveArtifacts.revisionId, interactiveRevisions.id))
    .innerJoin(
      interactivePublications,
      eq(interactivePublications.revisionId, interactiveRevisions.id),
    )
    .where(referenceCondition(reference))
    .limit(1);
  return rows.length > 0;
}

export async function resolvePublicInteractive(
  db: ArchiveDatabase,
  input: InteractivePublicQuery,
): Promise<InteractiveArtifact | undefined> {
  const document = db
    .select({ artifactId: publicationPointers.artifactId })
    .from(publicationPointers)
    .innerJoin(contents, eq(contents.id, publicationPointers.contentId))
    .innerJoin(renderArtifacts, eq(renderArtifacts.id, publicationPointers.artifactId))
    .where(
      and(
        eq(publicationPointers.locale, input.locale),
        eq(publicationPointers.path, input.path),
        eq(contents.visibility, "PUBLIC"),
        sql`${contents.archivedAt} is null`,
        sql`exists (
          select 1 from jsonb_array_elements(${renderArtifacts.blocks}) as entry(block)
          where block->>'type' = 'interactive'
          and block->>'key' = ${input.key}
          and block->'revision' = to_jsonb(${input.revision}::integer)
          and block->>'preset' is not distinct from ${input.preset ?? null}
        )`,
      ),
    );
  const [row] = await publishedArtifactQuery(db)
    .where(and(referenceCondition(input), exists(document)))
    .limit(1);
  if (!row) return undefined;
  const { title, html, presets, standaloneRevisionId } = row;
  const preset = input.preset === undefined ? {} : presets[input.preset];
  return preset === undefined
    ? undefined
    : { title, html, preset, ...(standaloneRevisionId ? { standalone: true } : {}) };
}

export async function resolveStandaloneInteractive(
  db: ArchiveDatabase,
  key: string,
): Promise<InteractiveArtifact | undefined> {
  const [row] = await publishedArtifactQuery(db)
    .where(and(eq(interactiveRevisions.key, key), eq(interactiveStandalonePublications.key, key)))
    .limit(1);
  return row ? { title: row.title, html: row.html, preset: {}, standalone: true } : undefined;
}
