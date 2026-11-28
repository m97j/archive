import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

import { databaseInventory, inventoryMismatch, snapshotInventory } from "./backup.mjs";

test("restore fingerprints ignore session formatting and retain actual row and RLS checks", async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE public.inventory_test (
      label text, occurred_at timestamptz, duration interval, payload bytea, ratio float8
    );
    ALTER TABLE public.inventory_test ENABLE ROW LEVEL SECURITY;
    INSERT INTO public.inventory_test VALUES
      ('z', '2026-11-28 13:00:00+09', '1 day 2 hours', decode('00ff', 'hex'), 1.2345678901234567),
      (chr(44544), '2026-09-01 01:02:03+00', '7 seconds', decode('deadbeef', 'hex'), 5.25);
  `);
  await db.exec(`SET TimeZone TO 'Asia/Seoul';
    SET DateStyle TO 'SQL, DMY'; SET IntervalStyle TO 'sql_standard';
    SET extra_float_digits TO 0; SET bytea_output TO 'escape';`);
  const original = await db.transaction(databaseInventory);
  await db.exec(`SET TimeZone TO 'America/Los_Angeles';
    SET DateStyle TO 'ISO, YMD'; SET IntervalStyle TO 'iso_8601';
    SET extra_float_digits TO 3; SET bytea_output TO 'hex';`);
  assert.deepEqual(await db.transaction(databaseInventory), original);
  const zone = (await db.query("SHOW TimeZone")).rows[0];
  assert.equal(Object.values(zone)[0], "America/Los_Angeles");

  await db.exec(`
    UPDATE public.inventory_test SET ratio = 2.25 WHERE label = 'z';
    ALTER TABLE public.inventory_test DISABLE ROW LEVEL SECURITY;
  `);
  const changed = await db.transaction(databaseInventory);
  assert.deepEqual(inventoryMismatch(original, changed), {
    missing: 0,
    unexpected: 0,
    rowCount: 0,
    rowContent: 1,
    rls: 1,
  });
});

test("mismatch diagnostics contain counts without table names, hashes or rows", () => {
  const table = { schema: "public", name: "example_table", rows: 1, rls: true, sha256: "one" };
  const result = inventoryMismatch(
    [table, { ...table, name: "missing_table" }],
    [
      { ...table, rows: 2, sha256: "two" },
      { ...table, name: "extra_table" },
    ],
  );
  assert.deepEqual(result, { missing: 1, unexpected: 1, rowCount: 1, rowContent: 1, rls: 0 });
});

test("the inventory uses one read-only connection and drops it if rollback fails", async () => {
  for (const rollbackFails of [false, true]) {
    const calls = [];
    const releases = [];
    const client = {
      async query(sql) {
        calls.push(sql);
        if (sql === "ROLLBACK" && rollbackFails) throw new Error("rollback failed");
        return { rows: [] };
      },
      release(destroy = false) {
        releases.push(destroy);
      },
    };
    const run = snapshotInventory({ connect: async () => client });
    if (rollbackFails) await assert.rejects(run, /rollback failed/);
    else assert.deepEqual(await run, []);
    assert.equal(calls[0], "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    assert.equal(calls.at(-1), "ROLLBACK");
    assert.deepEqual(releases, [rollbackFails]);
  }
});
