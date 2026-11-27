import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { ArchiveDatabase } from "../../src/index.js";
import {
  completeInteractivePreparation,
  createInteractiveRevision,
  getInteractiveRevision,
  hashInteractiveHtml,
  hashInteractiveSource,
  INTERACTIVE_JOB,
  listInteractiveRevisions,
  publishInteractiveRevision,
  resolvePublicInteractive,
  resolveStandaloneInteractive,
} from "../../src/interactive.js";
import { claimJobs } from "../../src/jobs.js";
import { publishLocalizedRevision } from "../../src/publication.js";
import * as schema from "../../src/schema/index.js";

describe("interactive revision permissions and publication", () => {
  it("preserves pinned artifacts and serves only the exact published document reference", async () => {
    const client = new PGlite();
    try {
      await client.exec(
        "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; " +
          "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;",
      );
      const migrations = new URL("../../../../supabase/migrations/", import.meta.url);
      const journal = JSON.parse(
        await readFile(new URL("meta/_journal.json", migrations), "utf8"),
      ) as { entries: { tag: string }[] };
      for (const entry of journal.entries) {
        await client.exec(await readFile(new URL(entry.tag + ".sql", migrations), "utf8"));
      }
      const grants = await client.query<{ exposed: boolean }>(`
        SELECT has_table_privilege(role_name, 'public.' || table_name, 'SELECT') AS exposed
        FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS roles(role_name)
        CROSS JOIN unnest(ARRAY['interactive_revisions', 'interactive_artifacts', 'interactive_publications', 'interactive_standalone_publications']) AS tables(table_name)
      `);
      expect(grants.rows.map((row) => row.exposed)).toEqual(Array(12).fill(false));

      const db = drizzle(client, { schema }) as unknown as ArchiveDatabase;
      const actor = randomUUID();
      const key = "delta-lab";
      const html = "<p>Interactive fixture</p>";
      const draft = await createInteractiveRevision(
        db,
        { key, title: "Delta", html, presets: { repeated: { rate: 0.25 }, other: { rate: 0.5 } } },
        actor,
      );
      expect(draft.status).toBe("PENDING");
      expect((await listInteractiveRevisions(db)).items[0]).not.toHaveProperty("html");
      await expect(
        publishInteractiveRevision(db, key, draft.revision, actor),
      ).rejects.toMatchObject({
        code: "INTERACTIVE_NOT_READY",
      });

      const [content] = await db
        .insert(schema.contents)
        .values({ canonicalKey: "docs.delta-test", kind: "DOC", visibility: "PUBLIC" })
        .returning();
      if (!content) throw new Error("Contents fixture failed");
      const [revision] = await db
        .insert(schema.contentRevisions)
        .values({ contentId: content.id, revisionNumber: 1, status: "APPROVED" })
        .returning();
      if (!revision) throw new Error("Revision fixture failed");
      const [localized] = await db
        .insert(schema.localizedRevisions)
        .values({
          revisionId: revision.id,
          locale: "ko",
          translationStatus: "REVIEWED",
          title: "Delta",
          slug: "docs/delta-test",
          sourceMarkdown: "# Delta",
          sourceHash: "a".repeat(64),
        })
        .returning();
      if (!localized) throw new Error("Localized revision fixture failed");
      const input = {
        key,
        revision: draft.revision,
        locale: "ko",
        path: "/ko/docs/delta-test",
      } as const;
      const [artifact] = await db
        .insert(schema.renderArtifacts)
        .values({
          localizedRevisionId: localized.id,
          compilerVersion: "test",
          sourceHash: localized.sourceHash,
          html: "<h1>Delta</h1>",
          searchText: "Delta",
          blocks: [{ type: "interactive", key, revision: input.revision, preset: "repeated" }],
        })
        .returning();
      if (!artifact) throw new Error("Artifact fixture failed");
      const publication = {
        contentId: content.id,
        localizedRevisionId: localized.id,
        artifactId: artifact.id,
        locale: input.locale,
        path: input.path,
      };

      await expect(publishLocalizedRevision(db, publication)).rejects.toMatchObject({
        code: "INTERACTIVE_REFERENCE_NOT_PUBLISHED",
      });
      const [job] = await claimJobs(db, "integration-worker", INTERACTIVE_JOB);
      if (!job) throw new Error("Missing interactive preparation job");
      await completeInteractivePreparation(
        db,
        job.id,
        "integration-worker",
        draft.id,
        hashInteractiveHtml(html),
        html,
      );
      const published = await publishInteractiveRevision(db, key, draft.revision, actor);
      expect(published?.status).toBe("PUBLISHED");
      expect(await resolvePublicInteractive(db, { ...input, preset: "repeated" })).toBeUndefined();

      await publishLocalizedRevision(db, publication);
      expect(await resolvePublicInteractive(db, { ...input, preset: "repeated" })).toEqual({
        title: "Delta",
        html,
        preset: { rate: 0.25 },
      });
      expect(await resolvePublicInteractive(db, { ...input, preset: "other" })).toBeUndefined();
      expect(
        await resolvePublicInteractive(db, { ...input, preset: "constructor" }),
      ).toBeUndefined();
      expect(await resolvePublicInteractive(db, input)).toBeUndefined();
      expect(
        await resolvePublicInteractive(db, {
          ...input,
          path: "/ko/docs/other",
          preset: "repeated",
        }),
      ).toBeUndefined();
      expect(
        await resolvePublicInteractive(db, { ...input, revision: 2, preset: "repeated" }),
      ).toBeUndefined();

      // A standalone pointer is optional and can advance independently of pinned document embeds.
      expect(await resolveStandaloneInteractive(db, key)).toBeUndefined();
      const sourceFiles = {
        "math.js": "export const step = 2;",
        "rules.css": "main { color: blue; }",
      };
      const newer = await createInteractiveRevision(
        db,
        { key, title: "Second revision", html, files: sourceFiles, presets: {} },
        actor,
      );
      expect(newer.revision).toBe(2);
      expect((await getInteractiveRevision(db, key, newer.revision))?.files).toEqual(sourceFiles);
      expect((await getInteractiveRevision(db, key, newer.revision))?.preparedHtml).toBeUndefined();
      expect(
        (await listInteractiveRevisions(db)).items.every(
          (item) => !("files" in item || "preparedHtml" in item),
        ),
      ).toBe(true);
      const [secondJob] = await claimJobs(db, "integration-worker", INTERACTIVE_JOB);
      if (!secondJob) throw new Error("Missing bundle preparation job");
      const bundle = "<p>Prepared separately</p>";
      await completeInteractivePreparation(
        db,
        secondJob.id,
        "integration-worker",
        newer.id,
        hashInteractiveSource(html, sourceFiles),
        bundle,
      );
      expect(await getInteractiveRevision(db, key, newer.revision)).toMatchObject({
        preparedHtml: bundle,
        files: sourceFiles,
        status: "READY",
      });
      expect(await resolveStandaloneInteractive(db, key)).toBeUndefined();
      await publishInteractiveRevision(db, key, newer.revision, actor, true);
      await publishInteractiveRevision(db, key, newer.revision, actor);
      expect(await resolveStandaloneInteractive(db, key)).toEqual({
        title: "Second revision",
        html: bundle,
        preset: {},
        standalone: true,
      });
      expect(
        (await resolvePublicInteractive(db, { ...input, preset: "repeated" }))?.standalone,
      ).toBeUndefined();
      await publishInteractiveRevision(db, key, draft.revision, actor, false);
      expect((await resolveStandaloneInteractive(db, key))?.html).toBe(bundle);
      await expect(
        publishLocalizedRevision(db, { ...publication, path: "/ko/labs/" + key }),
      ).rejects.toMatchObject({
        code: "INTERACTIVE_STANDALONE_PATH_TAKEN",
      });
      await publishInteractiveRevision(db, key, newer.revision, actor, false);
      expect(await resolveStandaloneInteractive(db, key)).toBeUndefined();
      expect((await resolvePublicInteractive(db, { ...input, preset: "repeated" }))?.html).toBe(
        html,
      );

      await db.insert(schema.redirectHistory).values({
        locale: "en",
        fromPath: "/en/labs/" + key,
        toPath: input.path,
        toContentId: content.id,
      });
      await expect(
        publishInteractiveRevision(db, key, newer.revision, actor, true),
      ).rejects.toMatchObject({
        code: "INTERACTIVE_STANDALONE_PATH_TAKEN",
      });

      await expect(
        db
          .update(schema.interactiveRevisions)
          .set({ sourceHtml: "<p>Changed</p>" })
          .where(eq(schema.interactiveRevisions.id, draft.id)),
      ).rejects.toThrow();

      await db
        .update(schema.contents)
        .set({ visibility: "PRIVATE" })
        .where(eq(schema.contents.id, content.id));
      expect(await resolvePublicInteractive(db, { ...input, preset: "repeated" })).toBeUndefined();
    } finally {
      await client.close();
    }
  }, 20_000);
});
