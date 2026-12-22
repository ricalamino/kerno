# Checker prototype (Phase 1)

A small, runnable slice of `kerno check --json`: it parses one `.krn` file, checks types and
effects, and prints compact JSON diagnostics. It addresses
[issue #6](https://github.com/ricalamino/kerno/issues/6).

> **This is an experiment, not a Kerno toolchain.** Kerno is still RFC v0.1. This prototype cannot
> run, compile or transpile anything, and the syntax below may change.

## Run it

Requires Node 22.18 or later, which runs the TypeScript sources directly. There is no build step
and there are no runtime dependencies.

```bash
npm install
npm test
npm run typecheck
node src/cli.ts check --json fixtures/fail/hidden_write.krn
```

| Exit code | Meaning |
| :--- | :--- |
| `0` | No diagnostics |
| `1` | Diagnostics reported |
| `2` | Bad usage or unreadable file (message on stderr) |

Without `--json`, the same diagnostics are printed as text.

## The motivating case

From [issue #1](https://github.com/ricalamino/kerno/issues/1): `seat_map_view` declares
`! [db.read]`, but a helper it calls expires stale holds, which is a write. This is the actual output
for [`hidden_write.krn`](./fixtures/fail/hidden_write.krn), formatted here for reading:

```json
{
  "ok": false,
  "diagnostics": [
    {
      "file": "fixtures/fail/hidden_write.krn",
      "line": 19,
      "col": 10,
      "code": "E_EFFECT_MISSING",
      "expected": "! [db.read]",
      "received": "! [db.read, db.write]",
      "cause": "seat_map_view() writes Holds via db.update through expire_stale_holds(), but does not declare db.write.",
      "target": "Holds",
      "call_chain": ["seat_map_view", "available_seats", "expire_stale_holds", "db.update"],
      "fix": "Move the expire_stale_holds() call out of available_seats(), then drop db.write from available_seats(); keep seat_map_view() as ! [db.read]."
    }
  ]
}
```

[`seat_map.krn`](./fixtures/pass/seat_map.krn) is the same file with that fix applied, and it passes.

## Supported subset

- **Declarations:** `table` and `fn`, in any order.
- **Statements:** `let`, `return`, calls, `if`/`else`, and `match` on a `Result`. Every path must return, and
  nothing may follow a statement that always returns.
- **Expressions:** integer, text and boolean literals, names, calls, `Ok(...)`, `Err(...)`, `db.select` and
  `db.update`.
- **Types:** `Int`, `Text`, `Bool`, `List<T>`, `Result<T, E>` and table names, which stand for a row.
- **Effects:** `db.read`, `db.write`, `net`, `fs` and `clock`. `db` is shorthand for both `db.*` effects.

### Syntax the RFC does not define

RFC-0001 only shows a function signature. Everything else here is provisional:

- `table Name:` with one `column: Type` per line, and a `:` before every indented block.
- `let` for local variables and `#` for comments.
- `db.select(Table, column: value)` returns `List<Table>`. `db.update(Table, column: value)` returns the
  affected row count as `Int`. Whether an `update` argument filters or assigns is **not** settled; the
  checker only validates column names and types.
- `if`/`else` is a statement whose condition is a `Bool`. There is no `else if`.
- `match` takes one `Ok(name):` and one `Err(name):` case. The body is an indented block, or one simple
  statement on the same line. `_` ignores the payload. The syntax comes from the
  [seat-booking draft](../../examples/seat-booking/kerno/seat_booking.krn).
- A name defined in a branch exists only there. Shadowing an outer name is an error.

## Design decisions

**Targets live in the diagnostic, not in the signature.** This is the prototype's stance on Open
Question 4. Signatures stay short (`! [db.write]`), and each effect error carries `target` and
`call_chain`. The cost is that a signature alone does not say which table is written.

**Each signature is checked once.** A function is checked against its own queries and what its callees
*declare*. A helper with a wrong signature gets the error itself, and its callers do not. The search for
`target` and `call_chain` follows function bodies, so a wrong signature further down cannot hide the table.

**One diagnostic per function, effect and table**, using the shortest call chain.

**`fix` does not widen permissions.** It suggests moving the offending call out of the deepest function
that also does permitted work. Declaring an effect is suggested only for a function's own `db.read` query.

**A `Result` cannot be dropped as a statement.** RFC-0001 makes `Result` mandatory so that failures stay
visible, so a bare `book(seat_id)` is an error, and `match` must name both cases. Ignoring a failure is
still possible, but it has to be written: `Err(_): ...`.

**`_` in a printed type is a side that is still open.** `Err("taken")` alone is `Result<_, Text>`.

### Differences from the contract in `AGENTS.md`

- `received` lists the effects found (`! [db.read, db.write]`). The `AGENTS.md` example shows
  `"pure"` for a function that writes, which contradicts its own `cause`.
- `target` and `call_chain` are present only on `E_EFFECT_MISSING`.
- `target` is `null` when a callee declares an effect but nothing in the file performs it. This is always
  the case for `net`, `fs` and `clock`, which have no native operations yet.

## Diagnostic codes

| Code | Reported when |
| :--- | :--- |
| `E_SYNTAX` | The file does not parse. Only the first syntax error is reported. |
| `E_UNKNOWN_NAME` | A type, table, column, function, variable or `db` operation does not exist. |
| `E_DUPLICATE_NAME` | A name is defined twice in the same scope. The body of a duplicate function is not checked. |
| `E_TYPE_MISMATCH` | An argument, column value or return value has the wrong type, a condition is not `Bool`, a `match` subject is not a `Result`, or a path does not return. |
| `E_ARG_COUNT` | A call or a type has the wrong number of arguments. |
| `E_MATCH_MISSING` | A `match` does not handle both `Ok` and `Err`. |
| `E_RESULT_UNHANDLED` | A statement discards a `Result`. |
| `E_EFFECT_UNKNOWN` | A signature names an effect that does not exist. |
| `E_EFFECT_MISSING` | A function performs an effect it does not declare. |

## Not implemented

- Running code or generating TypeScript, React, SQL or migrations.
- UI, routes, and the client/server split.
- Operators, field access, `enum`, `Option`, `let ... else`, `if` as an expression, and `match` on anything
  but a `Result`.
- Unused variables. A `Result` stored with `let` and never used is therefore not reported.
- `db` operations that can fail. They return plain values, unlike in the seat-booking draft.
- `db.insert`, `db.delete`, joins, and native `net`, `fs` or `clock` operations.
- Imports, multiple files and `kerno check --all`.
- Machine-applicable patches: `fix` is an instruction in prose, not a diff.
- Warnings for effects that are declared but never used.
- The issue #1 acceptance test with a real agent. Tests only assert that the JSON contains the table name
  and the call chain.
