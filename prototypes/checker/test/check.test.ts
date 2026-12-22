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
fn both() -> Int ! [db.write]:
  db.update(A)
  return db.update(B)
fn view() -> Int:
  return both()
`);
  assert.deepEqual(errors.map((e) => e.target), ["A", "B"]);
});

test("the shortest chain to a table wins", () => {
  const errors = effectErrors(`
fn write() -> Int ! [db.write]:
  return db.update(A)
fn wrap() -> Int ! [db.write]:
  return write()
fn view() -> Int:
  wrap()
  return write()
`);
  assert.deepEqual(errors.map((e) => e.chain), ["view write db.update"]);
});

test("a helper with a wrong signature does not hide the table from callers above it", () => {
  const errors = effectErrors(`
fn liar() -> Int:
  return db.update(A)
fn helper() -> Int ! [db.write]:
  return liar()
fn view() -> Int:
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
  return db.update(A)
fn id(x: Int) -> Int:
  return x
fn one() -> Int:
  return id(write())
fn two() -> List<B> ! [db.read]:
  return db.select(B, id: write())
`);
  assert.deepEqual(errors.map((e) => e.chain), ["one write db.update", "two write db.update"]);
});

test("effects count in conditions, subjects, branches, cases and payloads", () => {
  const errors = effectErrors(`
fn ready() -> Bool ! [db.write]:
  db.update(A)
  return true
fn in_condition() -> Int:
  if ready():
    return 1
  return 2
fn in_else(a: Bool) -> Int:
  if a:
    return 1
  else:
    return db.update(A)
fn in_case(a: Result<Int, Int>) -> Int:
  match a:
    Ok(_): return 1
    Err(_): return db.update(B)
fn in_payload() -> Result<Int, Int>:
  return Ok(db.update(A))
fn save() -> Result<Int, Int> ! [db.write]:
  return Ok(db.update(B))
fn in_subject() -> Int:
  match save():
    Ok(n): return n
    Err(n): return n
`);
  assert.deepEqual(errors.map((e) => e.chain), [
    "in_condition ready db.update", "in_else db.update", "in_case db.update", "in_payload db.update", "in_subject save db.update",
  ]);
});

test("code after a match with a missing case is reachable, so only the case is reported", () => {
  const source = "fn f(a: Result<Int, Int>) -> Int:\n  match a:\n    Ok(n): return n\n  return 0";
  assert.deepEqual(codes(source), ["E_MATCH_MISSING"]);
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

test("db covers reads and writes", () => {
  assert.deepEqual(effectErrors("fn f() -> List<A> ! [db]:\n  db.update(A)\n  return db.select(A)\n"), []);
});

test("no fix for a write proposes adding db.write", () => {
  const errors = effectErrors(`
fn direct() -> Int:
  return db.update(A)
fn mixed() -> List<A> ! [db]:
  db.update(A)
  return db.select(A)
fn view() -> List<A> ! [db.read]:
  return mixed()
`);
  assert.deepEqual(errors.map((e) => e.fix), [
    "Move db.update(A, ...) out of direct(); keep direct() pure.",
    "Move db.update(A, ...) out of mixed(), then drop db.write from mixed(); keep view() as ! [db.read].",
  ]);
});

test("a misspelled effect is reported once, without a missing-effect error", () => {
  assert.deepEqual(codes(`${TABLES}fn f() -> Int ! [db.wrte]:\n  return db.update(A)\n`), ["E_EFFECT_UNKNOWN"]);
});

test("one mistake produces one type error", () => {
  const cases: [source: string, code: string][] = [
    ["fn f(a: Nope) -> Int:\n  return a", "E_UNKNOWN_NAME"],
    ["fn f(a: List) -> Int:\n  return a", "E_ARG_COUNT"],
    ["fn f(a: Int<Int>) -> Int:\n  return a", "E_ARG_COUNT"],
    ["fn f() -> Int:\n  let a = g()\n  return a", "E_UNKNOWN_NAME"],
    ["fn f() -> Int:\n  return f", "E_UNKNOWN_NAME"],
    ["fn f(a: List<Int>) -> List<Text>:\n  return a", "E_TYPE_MISMATCH"],
    ["fn f() -> Int ! [db]:\n  return db.update(Nope)", "E_UNKNOWN_NAME"],
    [`${TABLES}fn f() -> Int ! [db]:\n  return db.remove(A)`, "E_UNKNOWN_NAME"],
    [`${TABLES}fn f() -> Int ! [db]:\n  return db.update(A, id: 1, id: 2)`, "E_DUPLICATE_NAME"],
    ["fn f(a: Result<Int, Int>) -> Int:\n  a\n  return 1", "E_RESULT_UNHANDLED"],
    ["fn f(a: Result<Int, Int>) -> Int:\n  match a:\n    Ok(n): return n\n    Ok(m): return m\n    Err(n): return n", "E_DUPLICATE_NAME"],
    ["fn f() -> Int:\n  match nope:\n    Ok(n): return n\n    Err(n): return n", "E_UNKNOWN_NAME"],
    ["fn f(a: Result<Int, Int>) -> Int:\n  match a:\n    Ok(_): return _\n    Err(n): return n", "E_UNKNOWN_NAME"],
    ["table Int:\n  id: Int", "E_DUPLICATE_NAME"],
    ["fn constructor() -> Int:\n  return toString()", "E_UNKNOWN_NAME"],
  ];
  for (const [source, code] of cases) assert.deepEqual(codes(source), [code], source);
});
