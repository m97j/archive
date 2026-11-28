import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { URL } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const applicationTables = [
  "agent_authoring_grants",
  "agent_draft_receipts",
  "assets",
  "claims",
  "content_relations",
  "content_revisions",
  "content_tags",
  "contents",
  "definition_ledger",
  "evidence",
  "experiment_profiles",
  "hypotheses",
  "interactive_artifacts",
  "interactive_publications",
  "interactive_revisions",
  "interactive_standalone_publications",
  "jobs",
  "localized_revisions",
  "navigation_spaces",
  "outbox_events",
  "publication_embeddings",
  "publication_pointers",
  "redirect_history",
  "render_artifacts",
  "research_programs",
  "revision_status_events",
  "site_configuration_releases",
  "site_configuration_revisions",
  "site_configurations",
  "tag_labels",
  "tags",
  "taxonomy_closure",
  "taxonomy_node_labels",
  "taxonomy_nodes",
  "taxonomy_placements",
  "translation_status_events",
];
const legacyTables = ["Post", "Tag", "TagOnPost", "_prisma_migrations"];
const quote = (name) => `"${name.replaceAll('"', '""')}"`;

for (const mode of ["legacy-auto-grants", "october-30-defaults", "no-auto-grants"]) {
  test(
    `full migration replay preserves server access and denies browser roles: ${mode}`,
    {
      timeout: 60000,
    },
    async () => {
      const db = new PGlite(); // Disposable database; never loads a production URL or credentials.
      try {
        await db.exec(`
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
      `);
        if (mode !== "no-auto-grants") {
          await db.exec(`
          ALTER DEFAULT PRIVILEGES IN SCHEMA public
            GRANT ALL ON TABLES TO anon, authenticated, service_role;
          ALTER DEFAULT PRIVILEGES IN SCHEMA public
            GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
        `);
        }
        for (const name of legacyTables) {
          await db.exec(`CREATE TABLE public.${quote(name)} (id integer PRIMARY KEY)`);
        }
        await db.exec(`INSERT INTO public."Post" VALUES (1);
        CREATE SCHEMA drizzle;
        CREATE TABLE drizzle.__drizzle_migrations (id integer PRIMARY KEY);
        GRANT ALL ON drizzle.__drizzle_migrations TO anon, authenticated;`);
        if (mode === "october-30-defaults") {
          // Matches the announced table/sequence change, retaining non-CRUD defaults.
          // Pre-existing legacy tables deliberately retain their old grants here.
          await db.exec(`
          ALTER DEFAULT PRIVILEGES IN SCHEMA public
            REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES
            FROM anon, authenticated, service_role;
          ALTER DEFAULT PRIVILEGES IN SCHEMA public
            REVOKE USAGE, SELECT ON SEQUENCES FROM anon, authenticated, service_role;
        `);
        }
        const journal = JSON.parse(readFileSync(new URL("meta/_journal.json", migrations), "utf8"));
        for (const entry of journal.entries) {
          await db.exec(readFileSync(new URL(`${entry.tag}.sql`, migrations), "utf8"));
        }
        const tables = (
          await db.query(`
        SELECT c.relname, c.relrowsecurity FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname
      `)
        ).rows;
        assert.deepEqual(
          tables.map((row) => row.relname).sort(),
          [...applicationTables, ...legacyTables].sort(),
        );
        assert.ok(tables.every((row) => row.relrowsecurity === true));
        assert.equal((await db.query('SELECT count(*)::int AS n FROM public."Post"')).rows[0].n, 1);
        // Current runtime uses the owner through pg/Drizzle; RLS must not break that path.
        await db.exec(`INSERT INTO public.contents (kind, canonical_key)
        VALUES ('DOC', 'access-regression-fixture')`);
        assert.equal(
          (await db.query("SELECT count(*)::int AS n FROM public.contents")).rows[0].n,
          1,
        );
        const policyCount = (
          await db.query(`SELECT count(*)::int AS n FROM pg_catalog.pg_policies
        WHERE schemaname IN ('public', 'drizzle')`)
        ).rows[0].n;
        assert.equal(policyCount, 0); // No direct Data API access is intentionally authorized.
        const version = Number(
          (await db.query("SHOW server_version_num")).rows[0].server_version_num,
        );
        const privileges =
          "SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER" +
          (version >= 170000 ? ",MAINTAIN" : "");
        for (const role of ["anon", "authenticated"]) {
          const access = (
            await db.query(
              `SELECT n.nspname, c.relname,
          has_table_privilege($1, c.oid, $2) AS table_access,
          has_any_column_privilege($1, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES') AS column_access
          FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname IN ('public','drizzle') AND c.relkind IN ('r','p')`,
              [role, privileges],
            )
          ).rows;
          assert.ok(
            access.every((row) => !row.table_access && !row.column_access),
            `${role} unexpectedly has effective access: ${JSON.stringify(access)}`,
          );
          await db.exec(`SET ROLE ${role}`);
          for (const name of ["contents", "publication_embeddings", "Post"]) {
            await assert.rejects(
              db.query(`SELECT * FROM public.${quote(name)}`),
              (error) => error.code === "42501",
            );
          }
          await assert.rejects(
            db.exec(`INSERT INTO public.contents (kind, canonical_key)
          VALUES ('DOC', 'blocked')`),
            (error) => error.code === "42501",
          );
          await db.exec("RESET ROLE");
        }
        // A table grant and an RLS policy are distinct: a grant alone still reveals no rows.
        await db.exec("GRANT SELECT ON public.contents TO anon; SET ROLE anon");
        assert.deepEqual((await db.query("SELECT * FROM public.contents")).rows, []);
        await db.exec("RESET ROLE; REVOKE SELECT ON public.contents FROM anon");
      } finally {
        await db.close();
      }
    },
  );
}
