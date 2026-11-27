import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { expect, it } from "vitest";

import {
  createAgentDraft,
  getAgentDraftReceipt,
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
  } finally {
    await client.close();
  }
}, 30_000);
