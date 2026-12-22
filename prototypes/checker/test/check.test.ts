import assert from "node:assert/strict";
import { test } from "node:test";
import { check } from "../src/check.ts";

const TABLES = "table A:\n  id: Int\ntable B:\n  id: Int\n";

/** Compact view of effect errors, which is what most rules below are about. */
function effectErrors(source: string) {
  return check(TABLES + source).map((d) => {
    assert.equal(d.code, "E_EFFECT_MISSING", d.cause);
    return { target: d.target, chain: d.call_chain!.join(" "), fix: d.fix };
  });
}

function codes(source: string): string[] {
  return check(source).map((d) => d.code);
}

test("each written table gets its own diagnostic", () => {
  const errors = effectErrors(`
fn both() -> Result<Int, DbError> ! [db.write]:
  let _ = db.update(A, id: 1, set id: 2) else return Err(DbError)
  return db.update(B, id: 1, set id: 2)
fn view() -> Result<Int, DbError>:
  return both()
`);
  assert.deepEqual(errors.map((e) => e.target), ["A", "B"]);
});

test("the shortest chain to a table wins", () => {
  const errors = effectErrors(`
fn write() -> Result<Int, DbError> ! [db.write]:
  return db.update(A, id: 1, set id: 2)
fn wrap() -> Result<Int, DbError> ! [db.write]:
  return write()
fn view() -> Result<Int, DbError>:
  let _ = wrap() else return Err(DbError)
  return write()
`);
  assert.deepEqual(errors.map((e) => e.chain), ["view write db.update"]);
});

test("a helper with a wrong signature does not hide the table from callers above it", () => {
  const errors = effectErrors(`
fn liar() -> Result<Int, DbError>:
  return db.update(A, id: 1, set id: 2)
fn helper() -> Result<Int, DbError> ! [db.write]:
  return liar()
fn view() -> Result<Int, DbError>:
  return helper()
`);
  assert.deepEqual(errors.map((e) => e.chain), ["liar db.update", "view helper liar db.update"]);
});

test("a declared write that no query backs is still an error, with a null target", () => {
  const source = `
fn a() -> Int ! [db.write]:
  return b()
fn b() -> Int ! [db.write]:
  return a()
fn view() -> Int ! [db.read]:
  return a()
`;
  assert.deepEqual(effectErrors(source), [
    { target: null, chain: "view a", fix: "Drop db.write from a(), which runs no such query; keep view() as ! [db.read]." },
  ]);
});

test("effects without native operations still propagate through signatures", () => {
  const errors = effectErrors(`
fn fetch() -> Int ! [net]:
  return 1
fn view() -> Int:
  return fetch()
`);
  assert.deepEqual(errors, [
    { target: null, chain: "view fetch", fix: "Move the fetch() call out of view(); keep view() pure." },
  ]);
});

test("calls inside arguments and column values count", () => {
  const errors = effectErrors(`
fn write() -> Int ! [db.write]:
  let count = db.update(A, id: 1, set id: 2) else return 0
  return count
fn id(x: Int) -> Int:
  return x
fn one() -> Int:
  return id(write())
fn two() -> Result<List<B>, DbError> ! [db.read]:
  return db.select(B, id: write())
`);
  assert.deepEqual(errors.map((e) => e.chain), ["one write db.update", "two write db.update"]);
});

test("effects count in conditions, subjects, branches, cases and payloads", () => {
  const errors = effectErrors(`
fn ready() -> Bool ! [db.write]:
  let _ = db.update(A, id: 1, set id: 2) else return false
  return true
fn in_condition() -> Int:
  if ready():
    return 1
  return 2
fn in_let_else() -> Result<Int, DbError>:
  let n = Ok(1) else return db.update(A, id: 1, set id: 2)
  return Ok(n)
fn in_else(a: Bool) -> Result<Int, DbError>:
  if a:
    return Ok(1)
  else:
    return db.update(A, id: 1, set id: 2)
fn in_case(a: Result<Int, Int>) -> Result<Int, DbError>:
  match a:
    Ok(_): return Ok(1)
    Err(_): return db.update(B, id: 1, set id: 2)
fn in_payload() -> Result<Result<Int, DbError>, Int>:
  return Ok(db.update(A, id: 1, set id: 2))
fn save() -> Result<Int, DbError> ! [db.write]:
  return db.update(B, id: 1, set id: 2)
fn in_subject() -> Int:
  match save():
    Ok(n): return n
    Err(_): return 0
`);
  assert.deepEqual(errors.map((e) => e.chain), [
    "in_condition ready db.update", "in_let_else db.update", "in_else db.update", "in_case db.update", "in_payload db.update", "in_subject save db.update",
  ]);
});

test("code after a match with a missing case is reachable, so only the case is reported", () => {
  const source = "fn f(a: Result<Int, Int>) -> Int:\n  match a:\n    Ok(n): return n\n  return 0";
  assert.deepEqual(codes(source), ["E_MATCH_MISSING"]);
});

test("adding a case to an enum breaks every match that does not handle it", () => {
  const source = (cases: string) => `enum E:\n${cases}fn f(e: E) -> Int:\n  match e:\n    A: return 1\n    B: return 2\n`;
  assert.deepEqual(codes(source("  A\n  B\n")), []);
  const [d, ...rest] = check(source("  A\n  B\n  C\n  D\n"));
  assert.deepEqual(rest, []);
  assert.equal(d?.code, "E_MATCH_MISSING");
  assert.equal(d.cause, "This match does not handle the C, D cases of e.");
});

test("code after a match that misses an enum case is reachable, so only the case is reported", () => {
  assert.deepEqual(codes("enum E:\n  A\n  B\nfn f(e: E) -> Int:\n  match e:\n    A: return 1\n  return 0"), ["E_MATCH_MISSING"]);
});

test("a case name in Err(...) is an error, not a variable that matches everything", () => {
  const [d, ...rest] = check(
    "enum E:\n  A\n  B\nfn f(r: Result<Int, E>) -> Int:\n  match r:\n    Ok(n): return n\n    Err(A): return 0",
  );
  assert.deepEqual(rest, []);
  assert.equal(d?.cause, "A is a case of E, and nested patterns are not supported.");
});

test("one mistake with an enum produces one error", () => {
  const E = "enum E:\n  A\n  B\n";
  const cases: [source: string, code: string][] = [
    [`${E}enum F:\n  A`, "E_DUPLICATE_NAME"],
    [`${E}enum E:\n  C`, "E_DUPLICATE_NAME"],
    [`${E}table E:\n  id: Int`, "E_DUPLICATE_NAME"],
    [`${E}fn f() -> Int:\n  let A = 1\n  return 1`, "E_DUPLICATE_NAME"],
    [`${E}enum F:\n  C\nfn f() -> E:\n  return C`, "E_TYPE_MISMATCH"],
    [`${E}fn f() -> E:\n  return Nope`, "E_UNKNOWN_NAME"],
    [`${E}fn f(e: E) -> Int:\n  match e:\n    A: return 1\n    Bb: return 2`, "E_UNKNOWN_NAME"],
    [`${E}fn f(e: E) -> Int:\n  match e:\n    A: return 1\n    B: return 2\n    A: return 3`, "E_DUPLICATE_NAME"],
    [`${E}fn f(r: Result<Int, E>) -> Int:\n  match r:\n    Ok(n): return n\n    B: return 2`, "E_UNKNOWN_NAME"],
  ];
  for (const [source, code] of cases) assert.deepEqual(codes(source), [code], source);
});

test("sibling branches may reuse a name, but shadowing an outer one is an error", () => {
  const body = (name: string) => `fn f(a: Result<Int, Int>) -> Int:\n  match a:\n    Ok(${name}): return ${name}\n    Err(${name}): return ${name}`;
  assert.deepEqual(codes(body("n")), []);
  assert.deepEqual(codes(body("a")).slice(0, 1), ["E_DUPLICATE_NAME"]);
});

test("Ok and Err leave the other side of the Result open", () => {
  assert.deepEqual(codes(`
fn wants(a: Result<Int, Text>) -> Int:
  return 1
fn f() -> Result<Int, Text>:
  let good = Ok(1)
  let bad = Err("no")
  wants(good)
  wants(bad)
  return good
`), []);
});

test("a let-bound Result must be used on every path through its block", () => {
  const cases: [body: string, path: string | null][] = [
    ["let r = book()\n  return 1", "is never used"],
    ["let _ = book()\n  return 1", "is never used"],
    ["let r = book()\n  let s = r\n  return 1", "is never used"],
    ["let r = book()\n  return use(r)", null],
    ["let r = book()\n  let s = Ok(r)\n  return wrap(s)", null],
    ["let r = book()\n  if a:\n    return use(r)\n  return 1", "is not used before the return on line 11"],
    ["let r = book()\n  if a:\n    return 1\n  return use(r)", "is not used before the return on line 10"],
    ["let r = book()\n  if a:\n    use(r)\n  else:\n    use(r)\n  return 1", null],
    ["let r = book()\n  if a:\n    use(1)\n  return use(r)", null],
    ["let r = book()\n  let n = book() else return 1\n  return use(r)", "is not used before the return on line 9"],
    ["let r = book()\n  let n = book() else return use(r)\n  return use(r)", null],
    ["let r = book()\n  let n = r else return 1\n  return n", null],
    ["if a:\n    let r = book()\n    if b:\n      use(r)\n  return 1", "is not used when the condition on line 10 is false"],
    ["if a:\n    let r = book()\n    match book():\n      Ok(_): use(r)\n      Err(_): use(1)\n  return 1", "is not used in the Err case on line 12"],
  ];
  for (const [body, path] of cases) {
    const found = check(`fn book() -> Result<Int, Text>:
  return Ok(1)
fn use(r: Result<Int, Text>) -> Int:
  return 1
fn wrap(r: Result<Result<Int, Text>, Text>) -> Int:
  return 1
fn f(a: Bool, b: Bool) -> Int:
  ${body.replaceAll("use(1)", "wrap(Err(\"\"))")}
`);
    assert.deepEqual(found.map((d) => d.code), path ? ["E_RESULT_UNHANDLED"] : [], body);
    if (path) assert.ok(found[0]!.cause.endsWith(`but ${path}.`), found[0]!.cause);
  }
});

test("db covers reads and writes", () => {
  assert.deepEqual(effectErrors("fn f() -> Result<List<A>, DbError> ! [db]:\n  let _ = db.update(A, id: 1, set id: 2) else return Err(DbError)\n  return db.select(A)\n"), []);
});

test("no fix for a write proposes adding db.write", () => {
  const errors = effectErrors(`
fn direct() -> Result<Int, DbError>:
  return db.update(A, id: 1, set id: 2)
fn mixed() -> Result<List<A>, DbError> ! [db]:
  let _ = db.update(A, id: 1, set id: 2) else return Err(DbError)
  return db.select(A)
fn view() -> Result<List<A>, DbError> ! [db.read]:
  return mixed()
`);
  assert.deepEqual(errors.map((e) => e.fix), [
    "Move db.update(A, ...) out of direct(); keep direct() pure.",
    "Move db.update(A, ...) out of mixed(), then drop db.write from mixed(); keep view() as ! [db.read].",
  ]);
});

test("a misspelled effect is reported once, without a missing-effect error", () => {
  assert.deepEqual(codes(`${TABLES}fn f() -> Result<Int, DbError> ! [db.wrte]:\n  return db.update(A, id: 1, set id: 2)\n`), ["E_EFFECT_UNKNOWN"]);
});

test("one mistake produces one type error", () => {
  const cases: [source: string, code: string][] = [
    ["fn f(a: Nope) -> Int:\n  return a", "E_UNKNOWN_NAME"],
    ["fn f(a: List) -> Int:\n  return a", "E_ARG_COUNT"],
    ["fn f(a: Int<Int>) -> Int:\n  return a", "E_ARG_COUNT"],
    ["fn f() -> Int:\n  let a = g()\n  return a", "E_UNKNOWN_NAME"],
    ["fn f() -> Int:\n  return f", "E_UNKNOWN_NAME"],
    ["fn f(a: List<Int>) -> List<Text>:\n  return a", "E_TYPE_MISMATCH"],
    ["fn f() -> Result<Int, DbError> ! [db]:\n  return db.update(Nope, id: 1, set id: 2)", "E_UNKNOWN_NAME"],
    [`${TABLES}fn f() -> Result<Int, DbError> ! [db]:\n  return db.remove(A)`, "E_UNKNOWN_NAME"],
    [`${TABLES}fn f() -> Result<Int, DbError> ! [db]:\n  return db.update(A, id: 1, id: 2, set id: 3)`, "E_DUPLICATE_NAME"],
    ["fn f(a: Result<Int, Int>) -> Int:\n  a\n  return 1", "E_RESULT_UNHANDLED"],
    ["fn f(a: Result<Int, Int>) -> Int:\n  match a:\n    Ok(n): return n\n    Ok(m): return m\n    Err(n): return n", "E_DUPLICATE_NAME"],
    ["fn f() -> Int:\n  match nope:\n    Ok(n): return n\n    Err(n): return n", "E_UNKNOWN_NAME"],
    ["fn f(a: Result<Int, Int>) -> Int:\n  match a:\n    Ok(_): return _\n    Err(n): return n", "E_UNKNOWN_NAME"],
    ["table Int:\n  id: Int", "E_DUPLICATE_NAME"],
    ["table DbError:\n  id: Int", "E_DUPLICATE_NAME"],
    ["enum DbError:\n  A", "E_DUPLICATE_NAME"],
    ["enum E:\n  DbError", "E_DUPLICATE_NAME"],
    ["table A:\n  e: DbError", "E_TYPE_MISMATCH"],
    ["fn f(DbError: Int) -> Int:\n  return 1", "E_DUPLICATE_NAME"],
    ["fn f() -> Int:\n  return Nope", "E_UNKNOWN_NAME"],
    ["fn f(a: Result<Result<Int, Int>, Int>) -> Int:\n  let r = a else return 1\n  return 2", "E_RESULT_UNHANDLED"],
    ["fn constructor() -> Int:\n  return toString()", "E_UNKNOWN_NAME"],
  ];
  for (const [source, code] of cases) assert.deepEqual(codes(source), [code], source);
});

test("DbError can be matched, and _ may ignore any number of values", () => {
  assert.deepEqual(codes(`${TABLES}fn f(e: DbError) -> Result<Int, DbError> ! [db.write]:
  let _ = db.update(A, id: 1, set id: 2) else return Err(DbError)
  let _ = db.update(B, id: 1, set id: 2) else return Err(DbError)
  match e:
    DbError: return Err(e)
`), []);
});
