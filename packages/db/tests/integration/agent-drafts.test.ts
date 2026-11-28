import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { expect, it } from "vitest";

import {
  createAgentDraft,
  getAgentDraftReceipt,
  issueAgentGrant,
  listAgentGrants,
  revokeAgentGrant,
  withAgentGrant,
  type AgentDraftInput,
  type ArchiveDatabase,
} from "../../src/index.js";
import { createInteractiveRevision, resolveStandaloneInteractive } from "../../src/interactive.js";
import { resolvePublicContent } from "../../src/public-content.js";
import * as schema from "../../src/schema/index.js";

it("preserves authored drafts with durable owner-scoped receipts and private publication defaults", async () => {
  const client = new PGlite();
  try {
    await client.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public
        GRANT ALL ON TABLES TO anon, authenticated, service_role;
    `);
    const migrations = new URL("../../../../supabase/migrations/", import.meta.url);
    const journal = JSON.parse(
      await readFile(new URL("meta/_journal.json", migrations), "utf8"),
    ) as { entries: { tag: string }[] };
    for (const entry of journal.entries) {
      await client.exec(await readFile(new URL(entry.tag + ".sql", migrations), "utf8"));
    }
    const access = await client.query<{ exposed: boolean }>(`
      SELECT has_table_privilege(role_name, 'public.agent_draft_receipts', operation) AS exposed
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS roles(role_name)
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS operations(operation)
    `);
    expect(access.rows.map(({ exposed }) => exposed)).toEqual(Array(12).fill(false));

    const db = drizzle(client, { schema }) as unknown as ArchiveDatabase;
    const writerId = randomUUID();
    const anotherWriterId = randomUUID();
    const requestId = randomUUID();
    const document = {
      kind: "document",
      body: {
        canonicalKey: "docs.agent-draft",
        locale: "ko",
        slug: "docs/agent-draft",
        title: "Draft",
        sourceMarkdown: "# Preserve source\n\n```js\nconst n = 1;\n```\n",
      },
    } satisfies AgentDraftInput;
    const create = (input: AgentDraftInput, owner = writerId, request = randomUUID()) =>
      createAgentDraft(db, owner, request, input, "test");
    const receipt = await create(document, writerId, requestId);
    expect(receipt).toMatchObject({
      kind: "document",
      key: document.body.canonicalKey,
      revisionNumber: 1,
      status: "PENDING",
      locale: "ko",
    });
    expect(receipt).not.toHaveProperty("sourceMarkdown");
    const [identity] = await db.select().from(schema.contents);
    if (!identity) throw new Error("Expected authored content");
    const [revision] = await db.select().from(schema.contentRevisions);
    const [locale] = await db.select().from(schema.localizedRevisions);
    expect(identity).toMatchObject({ visibility: "PRIVATE", kind: "DOC", ownerId: writerId });
    expect(revision).toMatchObject({
      id: receipt.revisionId,
      status: "DRAFT",
      authoredBy: writerId,
    });
    expect(locale?.sourceMarkdown).toBe(document.body.sourceMarkdown);
    await expect(resolvePublicContent(db, "ko", "/ko/docs/agent-draft")).resolves.toBeUndefined();
    await expect(
      getAgentDraftReceipt(db, anotherWriterId, receipt.receiptId),
    ).resolves.toBeUndefined();

    const { title, ...rest } = document.body;
    const reordered = { ...document, body: { title, ...rest } };
    await expect(create(reordered, writerId, requestId)).resolves.toEqual(receipt);
    await expect(
      create(
        { ...document, body: { ...document.body, title: "Other title" } },
        writerId,
        requestId,
      ),
    ).rejects.toMatchObject({ code: "DRAFT_REQUEST_CONFLICT" });
    await expect(create(document, anotherWriterId, requestId)).rejects.toMatchObject({
      code: "DRAFT_KEY_TAKEN",
    });

    const [storedReceipt] = await db.select().from(schema.agentDraftReceipts);
    if (!storedReceipt) throw new Error("Expected draft receipt");
    await db
      .update(schema.jobs)
      .set({ status: "SUCCEEDED" })
      .where(eq(schema.jobs.id, storedReceipt.jobId));
    await expect(getAgentDraftReceipt(db, writerId, receipt.receiptId)).resolves.toEqual({
      ...receipt,
      status: "READY",
    });
    await expect(db.delete(schema.agentDraftReceipts)).rejects.toThrow();

    const interactive = {
      kind: "interactive",
      body: {
        key: "prospective-artifact",
        title: "Lab",
        html: "<p>Draft lab</p>",
        files: { "style.css": "p{font-weight:700}" },
        presets: { example: { value: 2, enabled: false } },
      },
    } satisfies AgentDraftInput;
    await createInteractiveRevision(db, interactive.body, anotherWriterId);
    await expect(create(interactive)).rejects.toMatchObject({ code: "DRAFT_KEY_TAKEN" });

    const interactiveDraft = { ...interactive, body: { ...interactive.body, key: "writer-lab" } };
    const interactiveReceipt = await create(interactiveDraft);
    expect(interactiveReceipt).toMatchObject({
      kind: "interactive",
      key: "writer-lab",
      revisionNumber: 1,
      status: "PENDING",
    });
    await expect(create(interactiveDraft)).rejects.toMatchObject({ code: "DRAFT_KEY_TAKEN" });
    await expect(resolveStandaloneInteractive(db, "writer-lab")).resolves.toBeUndefined();

    const invalidDocument = {
      ...document,
      body: { ...document.body, canonicalKey: "docs.rollback", slug: "x".repeat(241) },
    };
    await expect(create(invalidDocument)).rejects.toThrow();
    expect(await db.select().from(schema.contents)).toHaveLength(1);
    expect(await db.select().from(schema.agentDraftReceipts)).toHaveLength(2);

    const owner = randomUUID();
    const revisedInput = {
      kind: "revision",
      body: {
        contentId: identity.id,
        sourceRevisionId: receipt.revisionId,
        locale: "ko",
        slug: "docs/agent-draft",
        title: "Delegated revision",
        sourceMarkdown: "# Revisions share the same content identity",
      },
    } satisfies AgentDraftInput;
    const delegated = await issueAgentGrant(db, owner, {
      label: "  Rewrite the existing draft  ",
      scope: "REVISE_DOCUMENT",
      contentId: identity.id,
      expiresInMinutes: 5,
    });
    const otherGrant = await issueAgentGrant(db, owner, {
      label: "Other authoring session",
      scope: "REVISE_DOCUMENT",
      contentId: identity.id,
      expiresInMinutes: 5,
    });
    expect(delegated.token).toMatch(/^arc_job_[A-Za-z0-9_-]{43}$/);
    expect(delegated.grant).toMatchObject({
      label: "Rewrite the existing draft",
      scope: "REVISE_DOCUMENT",
    });
    const storedGrants = await db.select().from(schema.agentAuthoringGrants);
    const hashes = storedGrants.map((grant) => grant.tokenHash);
    expect(hashes).toContain(createHash("sha256").update(delegated.token).digest("hex"));
    expect(JSON.stringify(storedGrants)).not.toContain(delegated.token);
    await expect(listAgentGrants(db, owner)).resolves.toHaveLength(2);
    await expect(listAgentGrants(db, writerId)).resolves.toEqual([]);
    await expect(revokeAgentGrant(db, writerId, delegated.grant.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      withAgentGrant(db, delegated.token, { scope: "CREATE_DOCUMENT" }, async () => null),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      withAgentGrant(
        db,
        delegated.token,
        { scope: "REVISE_DOCUMENT", contentId: randomUUID() },
        async () => null,
      ),
    ).rejects.toMatchObject({ status: 403 });

    const requirement = { scope: "REVISE_DOCUMENT", contentId: identity.id } as const;
    const revisionRequest = randomUUID();
    const revise = (token: string, requestId: string) =>
      withAgentGrant(db, token, requirement, (tx, grant) =>
        createAgentDraft(tx, grant.id, requestId, revisedInput, "test", grant.issuedBy),
      );
    const revised = await revise(delegated.token, revisionRequest);
    expect(revised).toMatchObject({ contentId: identity.id, revisionNumber: 2, kind: "document" });
    await expect(revise(delegated.token, revisionRequest)).resolves.toEqual(revised);
    await expect(revise(otherGrant.token, randomUUID())).rejects.toMatchObject({
      code: "DRAFT_BASE_STALE",
    });
    await expect(
      withAgentGrant(db, otherGrant.token, { scope: "RECEIPT" }, (tx, grant) =>
        getAgentDraftReceipt(tx, grant.id, revised.receiptId),
      ),
    ).resolves.toBeUndefined();
    const [revisedRow] = await db
      .select()
      .from(schema.contentRevisions)
      .where(eq(schema.contentRevisions.id, revised.revisionId));
    expect(revisedRow).toMatchObject({
      authoredBy: delegated.grant.id,
      sourceRevisionId: receipt.revisionId,
      status: "DRAFT",
    });
    expect(await db.select().from(schema.contents)).toEqual([identity]);
    await expect(resolvePublicContent(db, "ko", "/ko/docs/agent-draft")).resolves.toBeUndefined();

    const revoked = await revokeAgentGrant(db, owner, delegated.grant.id);
    expect(revoked.revokedAt).toBeDefined();
    await expect(revokeAgentGrant(db, owner, delegated.grant.id)).resolves.toEqual(revoked);
    await expect(revise(delegated.token, revisionRequest)).rejects.toMatchObject({ status: 401 });
    const now = Date.now();
    await db
      .update(schema.agentAuthoringGrants)
      .set({
        createdAt: new Date(now - 10 * 60_000),
        expiresAt: new Date(now - 5 * 60_000),
      })
      .where(eq(schema.agentAuthoringGrants.id, otherGrant.grant.id));
    await expect(revise(otherGrant.token, randomUUID())).rejects.toMatchObject({ status: 401 });
  } finally {
    await client.close();
  }
}, 45_000);
