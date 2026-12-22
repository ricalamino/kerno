# Seat booking: Next.js + Prisma vs. draft Kerno

The first Phase 0 comparison ([issue #4](https://github.com/ricalamino/kerno/issues/4)): one page that
shows a seat map and lets a signed-in user book a seat.

> **Only the Next.js side runs.** [`seat_booking.krn`](./kerno/seat_booking.krn) is a hand-written draft
> in proposed syntax. Nothing can compile it, and the Phase 1 checker rejects it. Its numbers show how
> the draft reads, not what a working language would need.

## Specification

- `/shows/{id}` lists the seats of a show, each marked `free`, `taken` or `yours`.
- Clicking a free seat books it for the user of the current session.
- Signing in is out of scope. A session is a cookie that matches an unexpired row.

| Failure | Result |
| :--- | :--- |
| Malformed or unknown show id | 404, "Show not found" |
| Database unavailable on page load | 500, "This show is unavailable" with a retry button |
| No session, unknown session or expired session | "Sign in to book a seat." |
| Unknown seat | "This seat does not exist." |
| Show already started | "This show has already started." |
| **Seat booked by someone else since the page loaded** | "Seat taken. Pick another one."; the first booking is kept and the map refreshes |
| Database unavailable while booking | "Booking is unavailable. Try again." |

## Results

Reproduce with `npm install && npm run measure` in this directory (add `-- --files` for a per-file list).

### Size

| Version | Part | Files | Non-blank lines | Tokens |
| :--- | :--- | ---: | ---: | ---: |
| Next.js + Prisma | feature | 10 | 190 | 1738 |
| Next.js + Prisma | config | 3 | 76 | 535 |
| Kerno (draft) | feature | 1 | 105 | 1042 |
| Kerno (draft) | config | 1 | 4 | 38 |

"Feature" is hand-written application code. "Config" is mostly a one-time cost per project, so it should
not be counted against every feature. Lockfiles, generated migrations and tests are excluded.

### Adding one field end to end

The change adds a required guest name: typed in the form, trimmed, limited to 80 characters, stored, and
shown in the confirmation. Both versions of it are in [`edits/`](./edits).

| Version | Files edited | Lines added | Lines removed | Tokens in edited files |
| :--- | ---: | ---: | ---: | ---: |
| Next.js + Prisma | 3 | 17 | 10 | 1028 |
| Kerno (draft) | 1 | 14 | 6 | 1042 |

## What this does and does not show

- The draft has **40% fewer feature tokens**, in one file instead of ten.
- **The edit does not get cheaper to read.** It touches one file instead of three, but that file has about as
  many tokens as the three together. Keeping a feature in one file means reading all of it.
- **The draft has an advantage that is not earned yet.** Its syntax was written for this example, by the same
  author as the Next.js version. A real compiler may need more annotations.
- Token counts use OpenAI's `o200k_base` encoding and will differ for other models.
- This is one feature. It says nothing about how reliably an agent edits either version; that is Phase 3.

Next.js could use fewer files by merging some of these. The layout follows its usual conventions, including
the files it requires by name (`page`, `layout`, `error`, `not-found`).

### Where failures were easy to miss

- **Conflict.** In Next.js, nothing forces the developer to handle the unique-constraint error (`P2002`).
  Without that branch, the code still compiles. The draft proposes that inserting into a table with a unique
  column makes the `Conflict` case mandatory.
- **Time zone.** While building this, valid sessions were treated as expired. `@prisma/adapter-pg` 7.10.1 drops
  the offset of `timestamptz` values, so results are wrong when the database time zone is not UTC. No error is
  raised. [`lib/db.ts`](./nextjs/lib/db.ts) works around it.

### Known differences

- The Next.js action receives the seat id as untrusted form data and answers "This seat does not exist." if it
  is malformed. The draft assumes that generated RPC code rejects it first, which the RFC does not specify.
- The Next.js action logs unexpected database errors. The draft discards them.

## Syntax the draft proposes

None of this is in RFC-0001, and some of it differs from the Phase 1 prototype:

| Proposal | Question it raises |
| :--- | :--- |
| `Seats.id` as a type, for keys and foreign keys | Does it replace `Int` for ids everywhere? |
| Database calls return `Result<_, DbError>` | Adopted by the prototype. This is explicit, but adds a line per query. |
| `let x = expr else return ...` | Unwraps one `Result` or `Option` layer. The prototype adopted it for `Result`, without `?`. |
| `db.find`, `db.insert`, `db.query(from ... select ...)` | Is `db.select` still needed next to `db.query`? |
| `request` effect, for cookies | A fifth effect. It also tells the compiler to keep a function on the server. |
| `enum`, `match`, `if`, anonymous record types | Needed by almost any real feature. |
| `page`, `view`, `state`, `set`, `on`, `reload()` | How does `state` fit with "immutable by default"? |
| A view calling `book_seat(...)` creates an RPC endpoint | **Security:** adding a call in a view silently publishes a function. This belongs in the split manifest of [issue #2](https://github.com/ricalamino/kerno/issues/2). |

## Run the Next.js version

Requires Node 22.18 or later and an empty PostgreSQL database. The tests insert rows and do not remove them.

```bash
cd nextjs
export DATABASE_URL=postgresql://user@localhost:5432/seats
npm install
npm run db:deploy
npm run build
npm test
```

The tests drive `next start` over HTTP, including 20 rounds of five users requesting the same seat at once and
a server whose database is unreachable. As a check on the tests themselves, replacing the insert with an
overwriting `upsert` made the two concurrency tests fail. The guest-name edit was also built and passed the
tests, as updated by its patch.

They call the server action directly and check the rendered HTML. They do not click through the page in a
browser. The error page is checked by status code only.
