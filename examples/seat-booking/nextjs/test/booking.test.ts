// End-to-end tests over HTTP against `next start` and a real PostgreSQL database.
// They only insert rows of their own; nothing is deleted.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error("Set DATABASE_URL to a migrated PostgreSQL database.");

const LIVE = "http://127.0.0.1:3411";
const NO_DATABASE = "http://127.0.0.1:3412";
const db = new pg.Pool({ connectionString: DATABASE_URL });
const servers: ChildProcess[] = [];

async function serve(base: string, databaseUrl: string): Promise<void> {
  const port = new URL(base).port;
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", port], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "ignore",
  });
  servers.push(server);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) break;
    if (await fetch(base).then(() => true, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`next start did not come up on ${base}. Run npm run build first.`);
}

before(async () => {
  // Port 1 refuses connections, which stands in for a database outage.
  await Promise.all([serve(LIVE, DATABASE_URL), serve(NO_DATABASE, "postgresql://nobody@127.0.0.1:1/none")]);
});

after(async () => {
  for (const server of servers) server.kill();
  await db.end();
});

async function insert(sql: string, values: unknown[]): Promise<number> {
  return (await db.query(`${sql} RETURNING id`, values)).rows[0].id;
}

async function createShow(labels: string[], startsIn = "1 day") {
  const showId = await insert(`INSERT INTO "Show" (title, "startsAt") VALUES ('Hamlet', now() + $1::interval)`, [startsIn]);
  const seats: number[] = [];
  for (const label of labels) seats.push(await insert(`INSERT INTO "Seat" ("showId", label) VALUES ($1, $2)`, [showId, label]));
  return { showId, seats };
}

async function signIn(expiresIn = "1 hour") {
  const token = randomUUID();
  const userId = await insert(`INSERT INTO "User" (email) VALUES ($1)`, [`${token}@example.test`]);
  await db.query(`INSERT INTO "Session" (token, "userId", "expiresAt") VALUES ($1, $2, now() + $3::interval)`, [token, userId, expiresIn]);
  return { userId, token };
}

async function open(showId: number | string, token = "", base = LIVE) {
  const response = await fetch(`${base}/shows/${showId}`, { headers: { cookie: `session=${token}` } });
  return { status: response.status, html: (await response.text()).replaceAll("<!-- -->", "") };
}

function actionId(html: string): string {
  const id = /&quot;id&quot;:&quot;([0-9a-f]+)&quot;/.exec(html)?.[1];
  assert.ok(id, "the page renders the booking form");
  return id;
}

/** Sends what the browser sends when a seat button is clicked, and returns the action's result. */
async function book(page: { showId: number; action: string }, seatId: unknown, token = "", base = LIVE) {
  const body = new FormData();
  body.set("_1_seatId", String(seatId));
  body.set("0", '[null,"$K1"]');
  const response = await fetch(`${base}/shows/${page.showId}`, {
    method: "POST",
    headers: { "next-action": page.action, accept: "text/x-component", cookie: `session=${token}` },
    body,
  });
  const text = await response.text();
  const result = /\{"ok":(?:true|false)[^}]*\}/.exec(text)?.[0];
  assert.ok(result, `no action result in: ${text.slice(0, 300)}`);
  return JSON.parse(result);
}

async function bookers(seatId: number): Promise<number[]> {
  return (await db.query(`SELECT "userId" FROM "Booking" WHERE "seatId" = $1`, [seatId])).rows.map((row) => row.userId);
}

test("a signed-in user books a free seat and sees it as theirs", async () => {
  const { showId, seats: [seat] } = await createShow(["A1"]);
  const { userId, token } = await signIn();
  const page = await open(showId, token);
  assert.match(page.html, /A1 \(free\)/);

  assert.deepEqual(await book({ showId, action: actionId(page.html) }, seat, token), { ok: true, label: "A1" });
  assert.deepEqual(await bookers(seat!), [userId]);
  assert.match((await open(showId, token)).html, /A1 \(yours\)/);
  assert.match((await open(showId)).html, /A1 \(taken\)/);
});

test("Bob clicks a stale page after Alice booked: he gets a conflict and Alice keeps the seat", async () => {
  const { showId, seats: [seat] } = await createShow(["A1"]);
  const [alice, bob] = await Promise.all([signIn(), signIn()]);
  const bobPage = await open(showId, bob.token);
  assert.match(bobPage.html, /A1 \(free\)/);
  const page = { showId, action: actionId(bobPage.html) };

  assert.equal((await book(page, seat, alice.token)).ok, true);
  assert.deepEqual(await book(page, seat, bob.token), { ok: false, error: "seat_taken" });
  assert.deepEqual(await bookers(seat!), [alice.userId]);
});

test("simultaneous requests for a seat produce exactly one booking, owned by the winner", async () => {
  const { showId, seats } = await createShow(Array.from({ length: 20 }, (_, i) => `R${i}`));
  const users = await Promise.all(Array.from({ length: 5 }, () => signIn()));
  const page = { showId, action: actionId((await open(showId)).html) };

  for (const seat of seats) {
    const results = await Promise.all(users.map((user) => book(page, seat, user.token)));
    const winners = users.filter((_, i) => results[i].ok);
    assert.equal(winners.length, 1);
    assert.deepEqual(await bookers(seat), [winners[0]!.userId]);
    assert.equal(results.filter((result) => result.error === "seat_taken").length, users.length - 1);
  }
});

test("booking failures are explicit and write nothing", async () => {
  const open1 = await createShow(["A1"]);
  const started = await createShow(["A1"], "-1 minute");
  const { token } = await signIn();
  const expired = await signIn("-1 minute");
  const page = { showId: open1.showId, action: actionId((await open(open1.showId)).html) };
  const seat = open1.seats[0]!;

  assert.deepEqual(await book(page, seat), { ok: false, error: "sign_in_required" });
  assert.deepEqual(await book(page, seat, "forged"), { ok: false, error: "sign_in_required" });
  assert.deepEqual(await book(page, seat, expired.token), { ok: false, error: "sign_in_required" });
  assert.deepEqual(await book(page, 2147483647, token), { ok: false, error: "seat_not_found" });
  assert.deepEqual(await book(page, "abc", token), { ok: false, error: "seat_not_found" });
  assert.deepEqual(await book(page, started.seats[0], token), { ok: false, error: "show_started" });
  assert.deepEqual([...(await bookers(seat)), ...(await bookers(started.seats[0]!))], []);
});

test("unknown and malformed show ids are 404", async () => {
  for (const id of [2147483647, 99999999999, "abc", "-1", "1.5"]) {
    const page = await open(id);
    assert.equal(page.status, 404, String(id));
    assert.match(page.html, /Show not found/);
  }
});

test("a database outage is a visible error on the page and in the action", async () => {
  const { showId, seats: [seat] } = await createShow(["A1"]);
  const { token } = await signIn();
  const page = { showId, action: actionId((await open(showId)).html) };

  assert.equal((await open(showId, token, NO_DATABASE)).status, 500);
  assert.deepEqual(await book(page, seat, token, NO_DATABASE), { ok: false, error: "unavailable" });
  assert.deepEqual(await bookers(seat!), []);
});
