import { createHash } from "node:crypto";

import type { InteractiveDraftInput, LocalizedDraftInput, Locale } from "@archive/contracts";
import { and, eq, sql } from "drizzle-orm";

import type { ArchiveDatabase } from "./index.js";
import { getAdminDraft } from "./admin-content.js";
import { createInteractiveRevision } from "./interactive.js";
import { agentDraftReceipts, contents, interactiveRevisions, jobs } from "./schema/index.js";
import { createContentIdentity, createDraftRevision } from "./workflow.js";

export type AgentDocumentDraft = Pick<
  LocalizedDraftInput,
  "locale" | "slug" | "title" | "description" | "sourceMarkdown"
> & { canonicalKey: string };

export type AgentDocumentRevision = Omit<AgentDocumentDraft, "canonicalKey"> & {
  contentId: string;
  sourceRevisionId: string;
};

export type AgentDraftInput =
  | { kind: "document"; body: AgentDocumentDraft }
  | { kind: "revision"; body: AgentDocumentRevision }
  | { kind: "interactive"; body: InteractiveDraftInput };

export interface AgentDraftReceipt {
  receiptId: string;
  kind: "document" | "interactive";
  key: string;
  revisionId: string;
  revisionNumber: number;
  status: "PENDING" | "READY" | "FAILED";
  contentId?: string;
  locale?: Locale;
}

export class AgentDraftInvariantError extends Error {
  constructor(
    readonly code: "DRAFT_REQUEST_CONFLICT" | "DRAFT_KEY_TAKEN" | "DRAFT_BASE_STALE",
    message: string,
  ) {
    super(message);
  }
}

function draftKeyTaken(): AgentDraftInvariantError {
  return new AgentDraftInvariantError("DRAFT_KEY_TAKEN", "A new draft key is required");
}

function isContentKeyConflict(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === "23505" &&
    "constraint" in cause &&
    cause.constraint === "contents_canonical_key_uidx"
  );
}

function hashRequest(input: AgentDraftInput) {
  const serialized = JSON.stringify(input, (_key, value: unknown) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
    const entries = Object.entries(value).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return Object.fromEntries(entries);
  });
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

function receiptQuery(db: Pick<ArchiveDatabase, "select">) {
  return db
    .select({
      receipt: agentDraftReceipts,
      jobStatus: jobs.status,
    })
    .from(agentDraftReceipts)
    .innerJoin(jobs, eq(jobs.id, agentDraftReceipts.jobId));
}

type ReceiptRecord = Awaited<ReturnType<typeof receiptQuery>>[number];

function responseReceipt({ receipt, jobStatus }: ReceiptRecord): AgentDraftReceipt {
  const { id, kind, key, revisionNumber, contentId, locale } = receipt;
  const revisionId = receipt.documentRevisionId ?? receipt.interactiveRevisionId;
  if (revisionId === null) throw new Error("Draft receipt has no revision");
  const status =
    jobStatus === "SUCCEEDED"
      ? "READY"
      : jobStatus === "FAILED" || jobStatus === "CANCELLED"
        ? "FAILED"
        : "PENDING";
  return {
    receiptId: id,
    kind,
    key,
    revisionId,
    revisionNumber,
    status,
    ...(contentId === null ? {} : { contentId }),
    ...(locale === null ? {} : { locale }),
  };
}

export async function getAgentDraftReceipt(
  db: Pick<ArchiveDatabase, "select">,
  actorId: string,
  receiptId: string,
): Promise<AgentDraftReceipt | undefined> {
  const [result] = await receiptQuery(db)
    .where(and(eq(agentDraftReceipts.actorId, actorId), eq(agentDraftReceipts.id, receiptId)))
    .limit(1);
  return result ? responseReceipt(result) : undefined;
}

async function saveDocumentDraft(
  db: Pick<ArchiveDatabase, "transaction">,
  content: { id: string; canonicalKey: string },
  translation: Omit<AgentDocumentDraft, "canonicalKey">,
  actorId: string,
  compilerVersion: string,
  sourceRevisionId?: string,
) {
  const revision = await createDraftRevision(
    db,
    content.id,
    {
      translations: [translation],
      ...(sourceRevisionId === undefined ? {} : { sourceRevisionId }),
    },
    actorId,
    compilerVersion,
  );
  const [localized] = revision.localizedRevisions;
  if (!localized) throw new Error("Draft revision has no locale");
  return {
    key: content.canonicalKey,
    contentId: content.id,
    documentRevisionId: revision.revisionId,
    locale: translation.locale,
    revisionNumber: revision.revisionNumber,
    jobId: localized.compileJobId,
  };
}

async function createDocumentDraft(
  db: Pick<ArchiveDatabase, "insert" | "transaction">,
  body: AgentDocumentDraft,
  actorId: string,
  ownerId: string,
  compilerVersion: string,
) {
  const { canonicalKey, ...translation } = body;
  const content = await createContentIdentity(
    db,
    { kind: "DOC", canonicalKey, visibility: "PRIVATE" },
    ownerId,
  );
  return saveDocumentDraft(db, content, translation, actorId, compilerVersion);
}

async function createDocumentRevision(
  db: Pick<ArchiveDatabase, "execute" | "select" | "transaction">,
  body: AgentDocumentRevision,
  actorId: string,
  compilerVersion: string,
) {
  const { sourceRevisionId, contentId, ...translation } = body;
  // Use the same lock as CMS writes and archive changes before checking the base.
  const id = contentId.toLowerCase();
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
  const current = await getAdminDraft(db, id, translation.locale);
  if (current?.revisionId !== sourceRevisionId.toLowerCase()) {
    throw new AgentDraftInvariantError(
      "DRAFT_BASE_STALE",
      "Reload the latest draft before revising it",
    );
  }
  const [content] = await db
    .select({ id: contents.id, canonicalKey: contents.canonicalKey })
    .from(contents)
    .where(eq(contents.id, id))
    .limit(1);
  if (!content)
    throw new AgentDraftInvariantError(
      "DRAFT_BASE_STALE",
      "Reload the latest draft before revising it",
    );
  return saveDocumentDraft(db, content, translation, actorId, compilerVersion, current.revisionId);
}

async function createInteractiveDraft(
  db: Pick<ArchiveDatabase, "select" | "transaction">,
  body: InteractiveDraftInput,
  actorId: string,
) {
  const revision = await createInteractiveRevision(db, body, actorId, { newKeyOnly: true });
  const [stored] = await db
    .select({ jobId: interactiveRevisions.jobId })
    .from(interactiveRevisions)
    .where(eq(interactiveRevisions.id, revision.id));
  if (!stored) throw new Error("Interactive revision has no preparation job");
  return {
    key: revision.key,
    interactiveRevisionId: revision.id,
    revisionNumber: revision.revision,
    jobId: stored.jobId,
  };
}

export async function createAgentDraft(
  db: Pick<ArchiveDatabase, "transaction">,
  actorId: string,
  requestId: string,
  input: AgentDraftInput,
  compilerVersion: string,
  ownerId = actorId,
): Promise<AgentDraftReceipt> {
  const requestHash = hashRequest(input);
  const requestLock = `agent-draft:${actorId.toLowerCase()}:${requestId.toLowerCase()}`;
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${requestLock}, 0))`);
      const [previous] = await receiptQuery(tx)
        .where(
          and(eq(agentDraftReceipts.actorId, actorId), eq(agentDraftReceipts.requestId, requestId)),
        )
        .limit(1);
      if (previous) {
        if (previous.receipt.requestHash !== requestHash) {
          throw new AgentDraftInvariantError(
            "DRAFT_REQUEST_CONFLICT",
            "This request ID already belongs to a different draft",
          );
        }
        return responseReceipt(previous);
      }

      const draft =
        input.kind === "document"
          ? await createDocumentDraft(tx, input.body, actorId, ownerId, compilerVersion)
          : input.kind === "revision"
            ? await createDocumentRevision(tx, input.body, actorId, compilerVersion)
            : await createInteractiveDraft(tx, input.body, actorId);
      const [receipt] = await tx
        .insert(agentDraftReceipts)
        .values({
          ...draft,
          kind: input.kind === "revision" ? "document" : input.kind,
          actorId,
          requestId,
          requestHash,
        })
        .returning();
      if (!receipt) throw new Error("Unable to store draft receipt");
      return responseReceipt({ receipt, jobStatus: "PENDING" });
    });
  } catch (error) {
    if (isContentKeyConflict(error)) throw draftKeyTaken();
    throw error;
  }
}
