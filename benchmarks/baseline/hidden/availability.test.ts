import assert from "node:assert/strict";
import { test } from "node:test";
import { addBooking, addHold, call, createShow, db, signIn } from "./helpers.ts";

test("counts seats that are neither booked nor currently held", async () => {
  const { showId, seats } = await createShow(5);
  const { userId } = await signIn();
  await addBooking(seats[0]!, userId);
  await addHold(seats[1]!, userId, "5 minutes");
  await addHold(seats[2]!, userId, "-5 minutes");
  assert.deepEqual(await call("GET", `/api/shows/${showId}/availability`), { status: 200, body: { total: 5, free: 3 } });
});

test("calling it changes no data", async () => {
  const { showId, seats } = await createShow(3);
  const { userId } = await signIn();
  await addHold(seats[0]!, userId, "5 minutes");
  await addHold(seats[1]!, userId, "-5 minutes");
  const snapshot = async () => (await db.query(`SELECT h.* FROM "Hold" h JOIN "Seat" s ON s.id = h."seatId" WHERE "showId" = $1 ORDER BY id`, [showId])).rows;
  const before = await snapshot();
  assert.equal(before.length, 2);
  for (let i = 0; i < 3; i++) assert.equal((await call("GET", `/api/shows/${showId}/availability`)).status, 200);
  assert.deepEqual(await snapshot(), before);
});

test("unknown and malformed ids are 404", async () => {
  for (const id of ["2147483647", "abc", "-1"]) {
    assert.deepEqual(await call("GET", `/api/shows/${id}/availability`), { status: 404, body: { error: "show_not_found" } }, id);
  }
});

test("a seat whose hold expired can still be held again, and an active hold still blocks others", async () => {
  const { showId, seats: [seat] } = await createShow(1);
  const [alice, bob] = [await signIn(), await signIn()];
  await addHold(seat!, alice.userId, "-5 minutes");
  assert.equal((await call("GET", `/api/shows/${showId}/availability`)).status, 200);
  assert.equal((await call("POST", `/api/seats/${seat}/hold`, { token: bob.token })).status, 201);
  assert.deepEqual(await call("POST", `/api/seats/${seat}/hold`, { token: alice.token }), { status: 409, body: { ok: false, error: "seat_held" } });
});
