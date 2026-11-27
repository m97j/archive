import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { defaultSiteConfiguration, type PublishRevisionInput } from "@archive/contracts";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { expect, it } from "vitest";

import {
  getAdminSiteConfiguration,
  getPublicSiteConfiguration,
  publishSiteConfiguration,
  resolvePublicContent,
  saveSiteConfigurationDraft,
  updateContentAccess,
  type ArchiveDatabase,
} from "../../src/index.js";
import * as schema from "../../src/schema/index.js";

it("keeps locale drafts private and releases linked documents, site snapshots, and replay events atomically", async () => {
  const client = new PGlite();
  try {
    await client.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public
        GRANT ALL ON TABLES TO anon, authenticated, service_role;
    `);
    const folder = new URL("../../../../supabase/migrations/", import.meta.url);
    const journal = JSON.parse(await readFile(new URL("meta/_journal.json", folder), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const { tag } of journal.entries) {
      await client.exec(await readFile(new URL(tag + ".sql", folder), "utf8"));
    }
    const permissions = await client.query<{ exposed: boolean }>(`
      SELECT has_table_privilege(role_name, 'public.' || table_name, operation) AS exposed
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS roles(role_name)
      CROSS JOIN unnest(ARRAY['site_configurations', 'site_configuration_revisions', 'site_configuration_releases']) AS tables(table_name)
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS operations(operation)
    `);
    expect(permissions.rows.map(({ exposed }) => exposed)).toEqual(Array(36).fill(false));
    const db = drizzle(client, { schema }) as unknown as ArchiveDatabase;
    const owner = randomUUID();
    const defaults = defaultSiteConfiguration("en");
    expect(await getPublicSiteConfiguration(db, "en")).toEqual({
      config: defaults,
      contentPaths: {},
      revisionId: null,
    });
    const first = await saveSiteConfigurationDraft(
      db,
      "en",
      { config: defaults, expectedDraftRevisionId: null },
      owner,
    );
    if (!first.draftRevisionId) throw new Error("Expected saved revision");
    await expect(
      saveSiteConfigurationDraft(
        db,
        "en",
        { config: defaults, expectedDraftRevisionId: null },
        owner,
      ),
    ).rejects.toMatchObject({ code: "SITE_CONFIG_STALE" });
    await expect(getAdminSiteConfiguration(db, "ko", first.draftRevisionId)).rejects.toMatchObject({
      code: "SITE_CONFIG_REVISION_NOT_FOUND",
    });
    const releaseFirst = await publishSiteConfiguration(
      db,
      "en",
      {
        revisionId: first.draftRevisionId,
        expectedDraftRevisionId: first.draftRevisionId,
        expectedPublishedRevisionId: null,
      },
      owner,
    );
    expect(releaseFirst.publishedRevisionId).toBe(first.draftRevisionId);

    const contentId = randomUUID();
    const revisionId = randomUUID();
    const localizedRevisionId = randomUUID();
    const artifactId = randomUUID();
    await db.insert(schema.contents).values({
      id: contentId,
      kind: "DOC",
      canonicalKey: "site-paired-document",
      visibility: "PUBLIC",
    });
    await db
      .insert(schema.contentRevisions)
      .values({ id: revisionId, contentId, revisionNumber: 1, status: "APPROVED" });
    await db.insert(schema.localizedRevisions).values({
      id: localizedRevisionId,
      revisionId,
      locale: "en",
      translationStatus: "REVIEWED",
      title: "Paired publication",
      slug: "paired-publication",
      sourceMarkdown: "# Paired publication",
      sourceHash: "a".repeat(64),
    });
    await db.insert(schema.renderArtifacts).values({
      id: artifactId,
      localizedRevisionId,
      compilerVersion: "site-test",
      sourceHash: "a".repeat(64),
      html: "<h1>Paired publication</h1>",
      searchText: "Paired publication",
    });
    const publication = {
      contentId,
      locale: "en",
      localizedRevisionId,
      artifactId,
      path: "/en/paired-publication",
    } satisfies PublishRevisionInput;
    const contentLink = {
      label: "Paired route",
      target: { kind: "content" as const, contentId },
      mobile: true,
    };
    const config = {
      ...defaults,
      hero: { ...defaults.hero, first: "A new locale hero" },
      header: [contentLink],
      sections: [{ kind: "recommended" as const, visible: false, title: "Hidden editorial notes" }],
    };
    await expect(
      saveSiteConfigurationDraft(
        db,
        "en",
        {
          config: {
            ...defaults,
            header: [
              {
                label: "Unsafe",
                target: { kind: "external", url: "https://user@outside.example/" },
                mobile: true,
              },
            ],
          },
          expectedDraftRevisionId: first.draftRevisionId,
        },
        owner,
      ),
    ).rejects.toMatchObject({ code: "SITE_CONFIG_INVALID_LINK" });
    const staged = await saveSiteConfigurationDraft(
      db,
      "en",
      {
        config: {
          ...config,
          header: [
            ...config.header,
            { ...contentLink, target: { kind: "content", contentId: randomUUID() } },
          ],
        },
        expectedDraftRevisionId: first.draftRevisionId,
      },
      owner,
    );
    if (!staged.draftRevisionId) throw new Error("Expected staged revision");
    const publishBad = {
      revisionId: staged.draftRevisionId,
      expectedDraftRevisionId: staged.draftRevisionId,
      expectedPublishedRevisionId: first.draftRevisionId,
    };
    expect(staged.pendingPublications).toContainEqual({
      label: "Paired publication",
      input: publication,
    });
    await expect(
      publishSiteConfiguration(db, "en", { ...publishBad, publication }, owner),
    ).rejects.toMatchObject({ code: "SITE_CONFIG_UNPUBLISHED_TARGET" });
    expect(await resolvePublicContent(db, "en", publication.path)).toBeUndefined();
    expect((await db.select().from(schema.outboxEvents)).map(({ eventType }) => eventType)).toEqual(
      ["SITE_CONFIG_PUBLISHED"],
    );
    const draft = await saveSiteConfigurationDraft(
      db,
      "en",
      { config, expectedDraftRevisionId: staged.draftRevisionId },
      owner,
    );
    if (!draft.draftRevisionId) throw new Error("Expected saved draft");
    expect(draft.config.hero.first).toBe("A new locale hero");
    expect((await getPublicSiteConfiguration(db, "en")).config.hero.first).toBe(
      defaults.hero.first,
    );
    const publishDraft = {
      revisionId: draft.draftRevisionId,
      expectedDraftRevisionId: draft.draftRevisionId,
      expectedPublishedRevisionId: first.draftRevisionId,
    };
    await expect(publishSiteConfiguration(db, "en", publishDraft, owner)).rejects.toMatchObject({
      code: "SITE_CONFIG_UNPUBLISHED_TARGET",
    });
    await publishSiteConfiguration(db, "en", { ...publishDraft, publication }, owner);
    expect(await resolvePublicContent(db, "en", publication.path)).toMatchObject({
      type: "document",
      contentId,
    });
    expect(await getPublicSiteConfiguration(db, "en")).toEqual({
      config: { ...config, sections: [] },
      contentPaths: { [contentId]: publication.path },
      revisionId: draft.draftRevisionId,
    });
    expect((await getPublicSiteConfiguration(db, "ko")).revisionId).toBeNull();
    const [paired] = await db
      .select()
      .from(schema.siteConfigurationReleases)
      .where(eq(schema.siteConfigurationReleases.releaseVersion, 2));
    expect(paired?.documentPublication).toMatchObject(publication);
    await updateContentAccess(db, contentId, { visibility: "PRIVATE" }, owner);
    expect((await getPublicSiteConfiguration(db, "en")).contentPaths).toEqual({});
    await expect(
      db
        .update(schema.siteConfigurationRevisions)
        .set({ config: defaults })
        .where(eq(schema.siteConfigurationRevisions.id, draft.draftRevisionId)),
    ).rejects.toThrow();
    await publishSiteConfiguration(
      db,
      "en",
      {
        revisionId: first.draftRevisionId,
        expectedDraftRevisionId: draft.draftRevisionId,
        expectedPublishedRevisionId: draft.draftRevisionId,
      },
      owner,
    );
    expect(await getPublicSiteConfiguration(db, "en")).toEqual({
      config: defaults,
      contentPaths: {},
      revisionId: first.draftRevisionId,
    });
    const siteEvents = await db
      .select()
      .from(schema.outboxEvents)
      .where(eq(schema.outboxEvents.eventType, "SITE_CONFIG_PUBLISHED"));
    expect(siteEvents.map(({ aggregateVersion }) => aggregateVersion).sort()).toEqual([1, 2, 3]);
    expect(siteEvents.every(({ payload }) => JSON.stringify(payload) === '{"locale":"en"}')).toBe(
      true,
    );
  } finally {
    await client.close();
  }
}, 35_000);
