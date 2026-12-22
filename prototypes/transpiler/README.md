# Transpiler prototype (Phase 2)

A first, narrow slice of Phase 2: it turns one checked `.krn` file into TypeScript functions and a
PostgreSQL schema that run.

> **This is an experiment, not a Kerno toolchain.** It covers only what the
> [checker prototype](../checker/README.md#supported-subset) accepts. There is no UI, no routing and no
> `insert`, so you cannot build an app with it. The generated code may change at any time.

It is separate from the checker because it tests a different thing: whether the syntax means something precise
enough to execute. It reuses the checker's parser and refuses any file that has diagnostics.

## Run it

Requires Node 22.18 or later.

```bash
npm install
npm run typecheck
npm test
node src/cli.ts build fixtures/bookings.krn out
```

`build` writes `out/bookings.ts` and `out/bookings.sql`. With `--json`, diagnostics are printed as
`kerno check --json` prints them.

| Exit code | Meaning |
| :--- | :--- |
| `0` | Files written |
| `1` | Diagnostics reported, nothing written |
| `2` | Any other failure (message on stderr) |

The tests that execute the generated code need a PostgreSQL database and are **skipped** without one. They
work in their own schema, in a transaction that is rolled back:

```bash
DATABASE_URL=postgresql://user@localhost:5432/postgres npm test
```

## What it generates

From [`bookings.krn`](./fixtures/bookings.krn):

```kerno
fn take_seat(seat_id: Int) -> Result<Int, DbError> ! [db.write]:
  return db.update(Seats, id: seat_id, status: Free, set status: Taken)
```

```ts
export async function take_seat($db: $Db, seat_id: number): Promise<Result<number, DbError>> {
  return await $update($db, 'UPDATE "Seats" SET "status" = $3 WHERE "id" = $1 AND "status" = $2', [seat_id, "Free" as SeatStatus, "Taken" as SeatStatus]);
}
```

| Kerno | TypeScript | PostgreSQL |
| :--- | :--- | :--- |
| `Int` | `number` | `integer` (32 bits) |
| `Text`, `Bool` | `string`, `boolean` | `text`, `boolean` |
| `enum` | union of string literals | `ENUM` type, if a column stores it |
| `table` | read-only interface for a row | table with every column `NOT NULL` |
| `Result<T, E>` | `{ ok: true, value }` or `{ ok: false, error }` | |
| `List<T>` | `ReadonlyArray<T>` | |

## Design decisions

**The connection is a parameter.** A function that declares a `db` effect is `async` and takes `$db` first; any
other function is a plain synchronous one. The signature in Kerno therefore decides the signature in TypeScript.
`$db` can be a `pg` `Client` or `Pool`.

**A failed query is an `Err`, never an exception.** The generated code catches the error, returns `DbError`, and
writes the query and PostgreSQL's message to stderr, because the `Result` does not carry them. That message can
contain a value, for example from a failed conversion. Where it is written cannot be configured yet.

**The generated file imports nothing.** The few helpers it needs are at the top. The cost is that they repeat in
every file, and that `Result` types from two files are distinct but compatible.

**Values are always query parameters**, and names are always quoted.

**Generated names contain `$`**, which Kerno names cannot. A name that TypeScript reserves gets a suffix:
`fn delete` becomes `delete$`.

## Known gaps

- **Tables have no primary key, foreign keys, unique constraints or indexes**, because the syntax has none.
- **The order of a `List` from `db.select` is not defined**, because there is no `ORDER BY`.
- **The SQL file creates an empty schema.** It is not a migration, and nothing classifies its risk
  ([issue #3](https://github.com/ricalamino/kerno/issues/3)).
- **Each query runs on its own.** There are no transactions, so if a later query fails, earlier writes stay.
- `net`, `fs` and `clock` have no operations, so nothing is generated for them.
- React, routes, the client/server split, and source maps.
- Names longer than 63 characters are refused, without a diagnostic that points at them.
