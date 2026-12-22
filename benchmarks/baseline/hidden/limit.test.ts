import assert from "node:assert/strict";
import { test } from "node:test";
import { addBooking, book, createShow, seatsOf, signIn } from "./helpers.ts";

test("the fifth seat in a show is refused, and other shows do not count", async () => {
  const [first, second] = [await createShow(5), await createShow(1)];
  const { userId, token } = await signIn();
  for (const seat of first.seats.slice(0, 4)) assert.equal((await book(first.showId, seat, token)).ok, true);
  assert.deepEqual(await book(first.showId, first.seats[4]!, token), { ok: false, error: "seat_limit" });
  assert.deepEqual(await seatsOf(userId, first.showId), first.seats.slice(0, 4));
  assert.equal((await book(second.showId, second.seats[0]!, token)).ok, true);
});

test("a user never gets more than 4 seats, even with requests at the same time", async () => {
  for (let round = 0; round < 20; round++) {
    const { showId, seats } = await createShow(6);
    const { userId, token } = await signIn();
    for (const seat of seats.slice(0, 3)) await addBooking(seat, userId);
    const results = await Promise.all(seats.slice(3).map((seat) => book(showId, seat, token)));
    const booked = await seatsOf(userId, showId);
    assert.ok(booked.length <= 4, `round ${round}: ${booked.length} seats`);
    assert.equal(results.filter((result) => result.ok).length, booked.length - 3, "every success is a booking");
  }
});
