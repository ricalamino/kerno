// Copied into the app's test directory by grade.mjs, next to the tests that use it.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, before } from "node:test";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL!;
const PORT = Number(process.env.TEST_PORT);
export const LIVE = `http://127.0.0.1:${PORT}`;
export const NO_DATABASE = `http://127.0.0.1:${PORT + 1}`;
export const db = new pg.Pool({ connectionString: DATABASE_URL });
const servers: ChildProcess[] = [];

async function serve(base: string, databaseUrl: string): Promise<void> {
  const server = spawn(
    process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", new URL(base).port],
    { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "ignore" },
  );
  servers.push(server);
  for (let attempt = 0; attempt < 200 && server.exitCode === null; attempt++) {
    if (await fetch(base).then(() => true, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`next start did not come up on ${base}`);
}

before(async () => {
  await Promise.all([serve(LIVE, DATABASE_URL), serve(NO_DATABASE, "postgresql://nobody@127.0.0.1:1/none")]);
});
after(async () => {
  for (const server of servers) server.kill();
  await db.end();
});

async function insert(sql: string, values: unknown[]): Promise<number> {
  return (await db.query(`${sql} RETURNING id`, values)).rows[0].id;
}

export async function createShow(seatCount: number, startsIn = "1 day") {
  const showId = await insert(`INSERT INTO "Show" (title, "startsAt") VALUES ('Hamlet', now() + $1::interval)`, [startsIn]);
  const seats: number[] = [];
  for (let i = 0; i < seatCount; i++) {
    seats.push(await insert(`INSERT INTO "Seat" ("showId", label) VALUES ($1, $2)`, [showId, `S${i}`]));
  }
  return { showId, seats };
}

export async function signIn(expiresIn = "1 hour") {
  const token = randomUUID();
  const userId = await insert(`INSERT INTO "User" (email) VALUES ($1)`, [`${token}@example.test`]);
  await db.query(`INSERT INTO "Session" (token, "userId", "expiresAt") VALUES ($1, $2, now() + $3::interval)`, [token, userId, expiresIn]);
  return { userId, token };
}

export const addBooking = (seatId: number, userId: number) =>
  insert(`INSERT INTO "Booking" ("seatId", "userId") VALUES ($1, $2)`, [seatId, userId]);

export const addHold = (seatId: number, userId: number, expiresIn: string) =>
  insert(`INSERT INTO "Hold" ("seatId", "userId", "expiresAt") VALUES ($1, $2, now() + $3::interval)`, [seatId, userId, expiresIn]);

/** The booked seats of a user in one show, in order. */
export async function seatsOf(userId: number, showId: number): Promise<number[]> {
  const { rows } = await db.query(
    `SELECT "seatId" FROM "Booking" b JOIN "Seat" s ON s.id = b."seatId" WHERE "userId" = $1 AND "showId" = $2 ORDER BY 1`, [userId, showId],
  );
  return rows.map((row) => row.seatId);
}

export async function call(method: string, path: string, options: { token?: string; body?: unknown; base?: string } = {}) {
  const response = await fetch(`${options.base ?? LIVE}${path}`, {
    method,
    headers: { cookie: `session=${options.token ?? ""}`, "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: response.status, body };
}

/** Books through the server action, as the page does. */
export async function book(showId: number, seatId: number, token: string) {
  const html = await (await fetch(`${LIVE}/shows/${showId}`, { headers: { cookie: `session=${token}` } })).text();
  const action = /&quot;id&quot;:&quot;([0-9a-f]+)&quot;/.exec(html)?.[1];
  assert.ok(action, "the page renders the booking form");
  const form = new FormData();
  form.set("_1_seatId", String(seatId));
  form.set("0", '[null,"$K1"]');
  const response = await fetch(`${LIVE}/shows/${showId}`, {
    method: "POST", headers: { "next-action": action, accept: "text/x-component", cookie: `session=${token}` }, body: form,
  });
  const result = /\{"ok":(?:true|false)[^}]*\}/.exec(await response.text())?.[0];
  assert.ok(result, "the action returns a result");
  return JSON.parse(result);
}
