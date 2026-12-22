import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import pg from "pg";

const url = process.env.DATABASE_URL;

/**
 * Runs the files that `kerno build` writes, unmodified. Everything happens in a transaction that is
 * rolled back, in its own schema, so the database is left as it was.
 */
describe("generated code against PostgreSQL", { skip: url ? false : "DATABASE_URL is not set" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "kerno-pg-"));
  const db = new pg.Client({ connectionString: url });

  async function load(name: string) {
    const { status, stderr } = spawnSync(
      process.execPath, ["src/cli.ts", "build", `fixtures/${name}.krn`, dir], { cwd: join(import.meta.dirname, ".."), encoding: "utf8" },
    );
    assert.equal(status, 0, stderr);
    await db.query(readFileSync(join(dir, `${name}.sql`), "utf8"));
    return import(pathToFileURL(join(dir, `${name}.ts`)).href);
  }

  before(async () => {
    await db.connect();
    await db.query("BEGIN; CREATE SCHEMA kerno_transpiler_test; SET LOCAL search_path TO kerno_transpiler_test");
  });
  after(async () => {
    await db.query("ROLLBACK");
    await db.end();
    rmSync(dir, { recursive: true });
  });

  test("bookings.krn reads and changes real rows", async () => {
    const app = await load("bookings");
    await db.query(`INSERT INTO "Seats" VALUES (1, 7, 'A1', 'Free'), (2, 7, 'A2', 'Free'), (3, 8, 'A1', 'Free')`);
    const labels = async () => (await app.free_seats(db, 7)).value.map((seat: { label: string }) => seat.label).sort();

    assert.deepEqual(await app.free_seats(db, 8), { ok: true, value: [{ id: 3, show_id: 8, label: "A1", status: "Free" }] });
    assert.deepEqual(await labels(), ["A1", "A2"]);

    assert.deepEqual(await app.book_seat(db, 1, true, true), { ok: true, value: 1 });
    assert.deepEqual(await labels(), ["A2"]);
    assert.deepEqual(await app.take_seat(db, 1), { ok: true, value: 0 }, "a taken seat is not taken again");

    assert.deepEqual(await app.book_seat(db, 2, false, true), { ok: false, error: "SignInRequired" });
    assert.equal(await app.book_message(db, 2, true, false), 'This show is "closed".');
    assert.deepEqual(await labels(), ["A2"], "a rejected booking changes nothing");

    const hostile = `'; DROP TABLE "Seats"; --`;
    assert.deepEqual(await app.rename_seat(db, 2, hostile), { ok: true, value: 1 });
    assert.deepEqual(await labels(), [hostile]);
    assert.equal((await db.query(`SELECT 1 FROM "Seats" WHERE label = 'A1'`)).rowCount, 2, "other rows keep their label");
  });

  test("a database that is down or refuses a query is an Err, and the reason is on stderr", async (t: TestContext) => {
    const app = await import(pathToFileURL(join(dir, "bookings.ts")).href);
    const stderr = t.mock.method(console, "error", () => {});

    const down = new pg.Pool({ host: "127.0.0.1", port: 1 });
    assert.deepEqual(await app.free_seats(down, 7), { ok: false, error: "DbError" });
    assert.deepEqual(await app.book_seat(down, 2, true, true), { ok: false, error: "Unavailable" });
    assert.equal(await app.book_message(down, 2, true, true), "Booking is unavailable. Try again.");
    await down.end();
    assert.equal(stderr.mock.callCount(), 3);
    assert.match(stderr.mock.calls[0]!.arguments.join(" "), /^Query failed: SELECT .* ECONNREFUSED/);

    await db.query("SAVEPOINT refused");
    assert.deepEqual(await app.take_seat(db, 2 ** 31), { ok: false, error: "DbError" });
    await db.query("ROLLBACK TO refused");
    assert.match(stderr.mock.calls[3]!.arguments.join(" "), /UPDATE .* 22003 /);
  });

  test("awkward_names.krn: reserved words, and matches inside matches", async () => {
    const app = await load("awkward_names");
    await db.query(`INSERT INTO "user" VALUES (1, 'x', 'Kept'), (2, 'y', 'Kept')`);
    assert.deepEqual(await app.delete$(db, 1, "it's $1"), { ok: true, value: 1 });
    assert.deepEqual((await db.query(`SELECT * FROM "user" ORDER BY id`)).rows, [
      { id: 1, order: "it's $1", Order: "Broken" },
      { id: 2, order: "y", Order: "Kept" },
    ]);
    assert.equal(app.twice(4), 4);
    assert.deepEqual(app.nested("Kept", { ok: true, value: 1 }), { ok: true, value: 3 });
    assert.deepEqual(app.nested("Broken", { ok: true, value: 1 }), { ok: true, value: 1 });
    assert.deepEqual(app.nested("Broken", { ok: false, error: "Kept" }), { ok: true, value: 3 });
  });
});
