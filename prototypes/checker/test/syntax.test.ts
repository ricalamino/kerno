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
    ["let a = 1", "1:1", "table or fn", "let"],
    ["fn f():\n  return 1", "1:7", "->", ":"],
    ["fn f() -> Int:\nfn g() -> Int:\n  return 1", "2:1", "indented block", "fn"],
    ["fn f() -> Int:\n\treturn 1", "2:1", "spaces", "tab"],
    ["fn f() -> Int:\n    let a = 1\n  return a", "3:3", "0 spaces", "2 spaces"],
    ["fn f() -> Int:\n  return 1 2", "2:12", "end of line", "2"],
    ["fn f() -> Int:\n  return 1\n  f()", "3:3", "end of function", "statement"],
    ['fn f() -> Text:\n  return "a', "2:10", 'closing "', "end of line"],
    ["fn f() -> Int:\n  return 1 + 2", "2:12", "token", "+"],
    ["fn f() -> Int:\n  return f(1,)", "2:14", "expression", ")"],
    ["fn f() -> Int:\n  return f(", "2:12", "expression", "end of block"],
  ];
  for (const [source, at, expected, received] of cases) {
    assert.deepEqual(syntaxError(source), { at, expected, received }, source);
  }
});
