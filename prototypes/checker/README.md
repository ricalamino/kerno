# Checker prototype (Phase 1)

A small, runnable slice of `kerno check --json`: it parses one `.krn` file, checks types and
effects, and prints compact JSON diagnostics. It addresses
[issue #6](https://github.com/ricalamino/kerno/issues/6).

> **This is an experiment, not a Kerno toolchain.** Kerno is still RFC v0.1. This prototype only checks
> code; the [transpiler prototype](../transpiler/) runs the same subset. The syntax below may change.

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
      "line": 20,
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

- **Declarations:** `table`, `enum` and `fn`, in any order.
- **Statements:** `let`, `let ... else return ...`, `return`, calls, `if`/`else`, and `match` on a `Result` or an enum. Every path
  must return, and nothing may follow a statement that always returns.
- **Expressions:** integer, text and boolean literals, names, enum cases, calls, `Ok(...)`, `Err(...)`,
  `db.select` and `db.update`.
- **Types:** `Int`, `Text`, `Bool`, `List<T>`, `Result<T, E>`, `DbError`, enum names, and table names, which stand for a row.
- **Effects:** `db.read`, `db.write`, `net`, `fs` and `clock`. `db` is shorthand for both `db.*` effects.

### Syntax the RFC does not define

RFC-0001 only shows a function signature. Everything else here is provisional:

- `table Name:` with one `column: Type` per line, and a `:` before every indented block.
- `let` for local variables and `#` for comments.
- `db.select(Table, column: value)` returns `Result<List<Table>, DbError>`: the rows where every column equals its value.
- `db.update(Table, column: value, set column: value)` returns the affected row count, as
  `Result<Int, DbError>`. As in `db.select`, `column: value` chooses rows; `set column: value` assigns. Filters come first.
- Text literals support the escapes `\"`, `\\`, `\n` and `\t`. `Int` is a 32-bit integer.
- `DbError` is built in. It has one value, also written `DbError`, and works like an enum with that single case.
- `let name = value else return other` needs a `Result`. It binds the `Ok` value, or returns `other` if it failed.
  The syntax comes from the seat-booking draft. `let _ = ...` ignores the value.
- `if`/`else` is a statement whose condition is a `Bool`. There is no `else if`.
- `enum Name:` with one case per line. Cases have no payload and are written without a prefix
  (`Err(SeatTaken)`), so a case name can appear in only one enum per file.
- `match` takes `Ok(name):` and `Err(name):` for a `Result`, or `CaseName:` for an enum. The body is an indented block, or one simple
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

**`set` marks every assignment in `db.update`.** `column: value` means the same in every `db` operation, and a
reader never has to guess which columns change. The cost is one more token per assigned column, and code that
forgets `set` once is an error rather than a wider or narrower update.

**`db.update` needs a filter.** Forgetting one would change every row without any sign of it. The cost is that
updating a whole table on purpose cannot be written yet.

**A column stores one value:** `Int`, `Text`, `Bool` or an enum. `List`, `Result` and other rows are errors.

**Every `db` operation returns a `Result`.** RFC-0001 wants failures as values, and any query can fail. The cost is
that a function which queries can no longer return a plain `List`: it returns a `Result` or handles the failure.

**`DbError` does not say what went wrong.** A program can rarely do more than report that the database is
unavailable, and the details belong in a log. The cost is that nothing can react to a specific failure, such as a
timeout. Unique conflicts are different, and need their own case once `db.insert` exists.

**`let ... else` only allows `return`**, on the same line. It is the short form for the most common case: stop here
with another error. It does not give access to the original error; `match` does. There is no `?` operator, so that
turning one error into another is always visible.

**A `Result` cannot be dropped as a statement.** RFC-0001 makes `Result` mandatory so that failures stay
visible, so a bare `book(seat_id)` is an error, and `match` must name both cases. Ignoring a failure is
still possible, but it has to be written: `Err(_): ...`.

**A `Result` stored with `let` must be used on every path** until its block ends. Otherwise
`let r = book(seat_id)` would silence the error above. Using it means mentioning it: in `match`, `return`,
a call argument or any other expression. Storing it under another name moves the duty to that name. If only
some branches use it, the diagnostic names a path that does not. The cost is that an early `return` between
the `let` and its `match` is an error too, even when dropping the failure there was intended.

**`match` has no wildcard.** With `_:`, a case added to an enum later would be handled silently. Without it,
the checker lists every `match` that needs the new case. The cost is repetition when many cases share a
result. The seat-booking draft does use `_:`, but only to match `Text`, which is not supported here.

**`Err(SeatTaken):` is an error.** It looks like a nested pattern, but these are not supported, and reading
`SeatTaken` as a variable name would make the case match every failure. Match on the payload inside the case.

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
| `E_UNKNOWN_NAME` | A type, table, column, function, variable, enum case or `db` operation does not exist. |
| `E_DUPLICATE_NAME` | A name is defined twice in the same scope, a `match` repeats a case, or a variable has the name of an enum case. The body of a duplicate function is not checked. |
| `E_TYPE_MISMATCH` | An argument, column value or return value has the wrong type, a condition is not `Bool`, a column has a type that cannot be stored, an `Int` literal is too large, a `let ... else` has a value that cannot fail, a `match` subject is not a `Result` or an enum, or a path does not return. |
| `E_ARG_COUNT` | A call or a type has the wrong number of arguments, or a `db.update` has no filter or no `set`. |
| `E_MATCH_MISSING` | A `match` does not handle every case. |
| `E_RESULT_UNHANDLED` | A statement discards a `Result`, or a `let` stores one that some path never uses. |
| `E_EFFECT_UNKNOWN` | A signature names an effect that does not exist. |
| `E_EFFECT_MISSING` | A function performs an effect it does not declare. |

## Not implemented

- Running code or generating TypeScript and SQL; see the [transpiler prototype](../transpiler/).
- UI, routes, and the client/server split.
- Operators, field access, `Option`, and `if` as an expression.
- Enum cases with payloads, nested patterns, and `match` on `Text`, `Int` or `Bool`.
- Unused variables that are not a `Result`. A `Result` that a function receives as a parameter, unpacks in a
  `match` case or stores in a `List` is not tracked either, so passing one to a function that ignores it is
  not reported.
- `db.insert`, `db.delete`, joins, and native `net`, `fs` or `clock` operations.
- Imports, multiple files and `kerno check --all`.
- Machine-applicable patches: `fix` is an instruction in prose, not a diff.
- Warnings for effects that are declared but never used.
- The issue #1 acceptance test with a real agent. Tests only assert that the JSON contains the table name
  and the call chain.
