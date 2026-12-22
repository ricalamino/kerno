import assert from "node:assert/strict";
import { test } from "node:test";
import { check } from "../src/check.ts";
import { lex } from "../src/lexer.ts";
import { parse } from "../src/parser.ts";

function syntaxError(source: string) {
  const [d, ...rest] = check(source);
  assert.equal(rest.length, 0);
  assert.equal(d?.code, "E_SYNTAX");
  return { at: `${d.line}:${d.col}`, expected: d.expected, received: d.received };
}

test("indentation becomes indent and dedent tokens, closed at end of file", () => {
  const kinds = lex("table A:\n  id: Int").map((token) => token.kind);
  assert.deepEqual(kinds, [
    "keyword", "ident", "symbol", "newline", "indent", "ident", "symbol", "ident", "newline", "dedent", "eof",
  ]);
});

test("blank lines, comments, CRLF and a BOM do not affect the result", () => {
  assert.deepEqual(check("\uFEFFfn f() -> Int:\r\n\r\n# note\r\n  return 1 # one\r\n"), []);
});

test("nodes keep 1-based positions", () => {
  const fn = parse("\nfn f(a: Int) -> Int:\n  return a\n").fns[0]!;
  assert.deepEqual(fn.name.pos, { line: 2, col: 4 });
  assert.deepEqual(fn.params[0]!.type.pos, { line: 2, col: 9 });
});

test("syntax errors point at the offending token", () => {
  const cases: [source: string, at: string, expected: string, received: string][] = [
    ["let a = 1", "1:1", "table, enum or fn", "let"],
    ["fn f():\n  return 1", "1:7", "->", ":"],
    ["fn f() -> Int:\nfn g() -> Int:\n  return 1", "2:1", "indented block", "fn"],
    ["fn f() -> Int:\n\treturn 1", "2:1", "spaces", "tab"],
    ["fn f() -> Int:\n    let a = 1\n  return a", "3:3", "0 spaces", "2 spaces"],
    ["fn f() -> Int:\n  return 1 2", "2:12", "end of line", "2"],
    ["fn f() -> Int:\n  return 1\n  f()", "3:3", "end of block", "statement"],
    ["fn f(a: Bool) -> Int:\n  if a:\n    return 1\n  else:\n    return 2\n  return 3", "6:3", "end of block", "statement"],
    ["fn f(a: Bool) -> Int:\n  if a:\n    return 1\n  else if a:\n    return 2", "4:8", ":", "if"],
    ["fn f(a: Bool) -> Int:\n  if a: return 1", "2:9", "end of line", "return"],
    ["fn f(a: Int) -> Int:\n  match a:\n    _: return 1", "3:5", "case name", "_"],
    ["enum E:\n  A, B", "2:4", "end of line", ","],
    ["enum E:\n  _", "2:3", "case name", "_"],
    ["enum E:\n  A\nfn f(e: E) -> Int:\n  match e:\n    A(x): return 1", "5:6", ":", "("],
    ["enum E:\n  A\nfn f(e: E) -> Int:\n  match e:\n    A: return 1\n  let b = 2\n  return b", "6:3", "end of block", "statement"],
    ["fn f(a: Int) -> Int:\n  match a:\n    Ok(b): if b:\n      return 1", "3:12", "expression", "if"],
    ["fn Ok() -> Int:\n  return 1", "1:4", "function name", "Ok"],
    ['fn f() -> Text:\n  return "a', "2:10", 'closing "', "end of line"],
    ["fn f() -> Int:\n  return 1 + 2", "2:12", "token", "+"],
    ["fn f() -> Int:\n  let a = f() else 1\n  return a", "2:20", "return", "1"],
    ["fn f() -> Int:\n  let a = f() else:\n    return 1", "2:19", "return", ":"],
    ["fn f() -> Int:\n  return f() else return 1", "2:14", "end of line", "else"],
    ["fn f() -> Int:\n  return f(1,)", "2:14", "expression", ")"],
    ["fn f() -> Int:\n  return f(", "2:12", "expression", "end of block"],
    ["fn f() -> Int:\n  return db.update(A, id: 1, set id: 2, id: 3)", "2:41", "set", "id"],
    ["fn f() -> Int:\n  return db.select(A, set id: 2)", "2:23", "column name", "set"],
    ['fn f() -> Text:\n  return "a\\q"', "2:12", '\\" \\\\ \\n or \\t', "\\q"],
  ];
  for (const [source, at, expected, received] of cases) {
    assert.deepEqual(syntaxError(source), { at, expected, received }, source);
  }
});

test("literals keep their value, with escapes decoded", () => {
  const body = parse('fn f() -> Int:\n  g("a\\"b\\\\n\\n", 42, true)\n  return 1').fns[0]!.body;
  const call = body[0]!;
  assert.ok(call.kind === "expr" && call.value.kind === "call");
  assert.deepEqual(call.value.args.map((arg) => arg.kind === "literal" && arg.value), ['a"b\\n\n', 42, true]);
});

test("set is an ordinary column name unless another name follows it", () => {
  assert.deepEqual(check("table A:\n  set: Int\nfn f() -> Result<Int, DbError> ! [db]:\n  let _ = db.select(A, set: 1) else return Err(DbError)\n  return db.update(A, set: 1, set set: 2)"), []);
});
