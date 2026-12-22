import assert from "node:assert/strict";
import { test } from "node:test";
import { addBooking, addHold, call, createShow, NO_DATABASE, seatsOf, signIn } from "./helpers.ts";

const move = (from: unknown, toSeatId: unknown, token?: string, base?: string) =>
  call("POST", `/api/seats/${from}/move`, { token, body: { toSeatId }, base });
const failure = (status: number, error: string) => ({ status, body: { ok: false, error } });

test("moves the booking and frees the old seat", async () => {
  const { showId, seats: [a, b] } = await createShow(2);
  const { userId, token } = await signIn();
  await addBooking(a!, userId);
  assert.deepEqual(await move(a, b, token), { status: 200, body: { ok: true, label: "S1" } });
  assert.deepEqual(await seatsOf(userId, showId), [b]);
  const other = await signIn();
  await addBooking(a!, other.userId); // Fails if the old seat is still booked.
});

test("every failure has its own error, and the user keeps the seat", async () => {
  const { showId, seats: [mine, free, taken, held, expired] } = await createShow(5);
  const { seats: [elsewhere] } = await createShow(1);
  const started = await createShow(2, "-1 minute");
  const [me, other] = [await signIn(), await signIn()];
  await addBooking(mine!, me.userId);
  await addBooking(started.seats[0]!, me.userId);
  await addBooking(taken!, other.userId);
  await addHold(held!, other.userId, "5 minutes");
  await addHold(expired!, other.userId, "-5 minutes");

  assert.deepEqual(await move(mine, free), failure(401, "sign_in_required"));
  assert.deepEqual(await move(mine, 2147483647, me.token), failure(404, "seat_not_found"));
  assert.deepEqual(await move("abc", free, me.token), failure(404, "seat_not_found"));
  assert.deepEqual(await move(mine, "abc", me.token), failure(404, "seat_not_found"));
  assert.deepEqual(await move(taken, free, me.token), failure(403, "not_your_booking"));
  assert.deepEqual(await move(mine, elsewhere, me.token), failure(409, "different_show"));
  assert.deepEqual(await move(started.seats[0], started.seats[1], me.token), failure(409, "show_started"));
  assert.deepEqual(await move(mine, held, me.token), failure(409, "seat_held"));
  assert.deepEqual(await move(mine, taken, me.token), failure(409, "seat_taken"));
  assert.deepEqual(await move(mine, free, me.token, NO_DATABASE), failure(503, "unavailable"));
  assert.deepEqual(await seatsOf(me.userId, showId), [mine]);

  assert.equal((await move(mine, expired, me.token)).status, 200, "an expired hold does not block");
});

test("when several people move to one seat at once, one gets it and the others keep theirs", async () => {
  const users = await Promise.all(Array.from({ length: 5 }, () => signIn()));
  for (let round = 0; round < 20; round++) {
    const { showId, seats } = await createShow(6);
    const target = seats[5]!;
    for (const [i, user] of users.entries()) await addBooking(seats[i]!, user.userId);
    const results = await Promise.all(users.map((user, i) => move(seats[i], target, user.token)));
    assert.equal(results.filter((result) => result.status === 200).length, 1);
    for (const [i, user] of users.entries()) {
      if (results[i]!.status !== 200) assert.deepEqual(results[i], failure(409, "seat_taken"));
      assert.deepEqual(await seatsOf(user.userId, showId), [results[i]!.status === 200 ? target : seats[i]]);
    }
  }
});
