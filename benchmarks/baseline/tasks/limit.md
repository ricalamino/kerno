Some people book whole rows. A user may have at most 4 booked seats per show.

When a user who already has 4 seats in a show tries to book another one there, `bookSeat` returns
`{ ok: false, error: "seat_limit" }` and the page says "You can book up to 4 seats per show." Seats in other shows do
not count.

Everything that works today must keep working.
