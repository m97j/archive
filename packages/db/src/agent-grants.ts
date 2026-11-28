import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";

import type { ArchiveDatabase } from "./index.js";
import { agentAuthoringGrants, contents, type AgentGrantScope } from "./schema/index.js";

export type AgentGrantDatabase = Pick<ArchiveDatabase, "select" | "transaction">;
type GrantRow = typeof agentAuthoringGrants.$inferSelect;

export interface AgentGrantInput {
  label: string;
  scope: AgentGrantScope;
  contentId?: string;
  expiresInMinutes: number;
}

export interface AgentGrant {
  id: string;
  label: string;
  scope: AgentGrantScope;
  contentId?: string;
  expiresAt: string;
  createdAt: string;
  revokedAt?: string;
}

export type AgentGrantRequirement =
  | { scope: "CREATE_DOCUMENT" | "CREATE_INTERACTIVE" | "RECEIPT" }
  | { scope: "REVISE_DOCUMENT"; contentId: string };

export class AgentGrantError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404,
    readonly code: string,
  ) {
    super(code);
  }
}

const tokenPattern = /^arc_job_[A-Za-z0-9_-]{43}$/;
const digest = (token: string) => createHash("sha256").update(token, "ascii").digest("hex");

function describeGrant({
  id,
  label,
  scope,
  contentId,
  expiresAt,
  createdAt,
  revokedAt,
}: GrantRow): AgentGrant {
  return {
    id,
    label,
    scope,
    ...(contentId === null ? {} : { contentId }),
    expiresAt: expiresAt.toISOString(),
    createdAt: createdAt.toISOString(),
    ...(revokedAt === null ? {} : { revokedAt: revokedAt.toISOString() }),
  };
}

export async function listAgentGrants(db: Pick<ArchiveDatabase, "select">, issuedBy: string) {
  const rows = await db
    .select()
    .from(agentAuthoringGrants)
    .where(eq(agentAuthoringGrants.issuedBy, issuedBy))
    .orderBy(desc(agentAuthoringGrants.createdAt), desc(agentAuthoringGrants.id));
  return rows.map(describeGrant);
}

export async function issueAgentGrant(
  db: Pick<ArchiveDatabase, "transaction">,
  issuedBy: string,
  input: AgentGrantInput,
) {
  const label = input.label.trim();
  const isRevision = input.scope === "REVISE_DOCUMENT";
  if (
    !label ||
    label.length > 80 ||
    label.includes("\0") ||
    isRevision !== (input.contentId !== undefined) ||
    !Number.isInteger(input.expiresInMinutes) ||
    input.expiresInMinutes < 5 ||
    input.expiresInMinutes > 120
  ) {
    throw new AgentGrantError(400, "INVALID_AGENT_GRANT");
  }

  const token = "arc_job_" + randomBytes(32).toString("base64url");
  const grant = await db.transaction(async (tx) => {
    if (input.contentId !== undefined) {
      const [target] = await tx
        .select({ id: contents.id })
        .from(contents)
        .where(and(eq(contents.id, input.contentId), isNull(contents.archivedAt)))
        .limit(1);
      if (!target) throw new AgentGrantError(404, "AGENT_GRANT_CONTENT_NOT_FOUND");
    }
    const now = new Date();
    const [row] = await tx
      .insert(agentAuthoringGrants)
      .values({
        issuedBy,
        label,
        scope: input.scope,
        contentId: input.contentId,
        tokenHash: digest(token),
        createdAt: now,
        expiresAt: new Date(now.getTime() + input.expiresInMinutes * 60_000),
      })
      .returning();
    if (!row) throw new Error("Unable to store the agent grant");
    return describeGrant(row);
  });
  return { grant, token };
}

export async function revokeAgentGrant(
  db: Pick<ArchiveDatabase, "update">,
  issuedBy: string,
  id: string,
) {
  const [row] = await db
    .update(agentAuthoringGrants)
    .set({ revokedAt: sql`coalesce(${agentAuthoringGrants.revokedAt}, clock_timestamp())` })
    .where(and(eq(agentAuthoringGrants.id, id), eq(agentAuthoringGrants.issuedBy, issuedBy)))
    .returning();
  if (!row) throw new AgentGrantError(404, "AGENT_GRANT_NOT_FOUND");
  return describeGrant(row);
}

export async function withAgentGrant<T>(
  db: Pick<ArchiveDatabase, "transaction">,
  token: string | undefined,
  requirement: AgentGrantRequirement,
  action: (tx: AgentGrantDatabase, grant: Pick<GrantRow, "id" | "issuedBy">) => Promise<T>,
): Promise<T> {
  if (token === undefined || !tokenPattern.test(token)) {
    throw new AgentGrantError(401, "AGENT_TOKEN_REQUIRED");
  }
  return db.transaction(async (tx) => {
    // Hold authorization through the draft transaction. A concurrent revoke either
    // finishes first or waits until this already-authorized operation completes.
    const [grant] = await tx
      .select()
      .from(agentAuthoringGrants)
      .where(eq(agentAuthoringGrants.tokenHash, digest(token)))
      .for("share")
      .limit(1);
    if (!grant || grant.revokedAt !== null || grant.expiresAt.getTime() <= Date.now()) {
      throw new AgentGrantError(401, "AGENT_TOKEN_INACTIVE");
    }
    if (
      requirement.scope !== "RECEIPT" &&
      (grant.scope !== requirement.scope ||
        (requirement.scope === "REVISE_DOCUMENT" &&
          grant.contentId !== requirement.contentId.toLowerCase()))
    ) {
      throw new AgentGrantError(403, "AGENT_GRANT_SCOPE_DENIED");
    }
    return action(tx, grant);
  });
}
