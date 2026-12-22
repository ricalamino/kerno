import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { check } from "../../checker/src/check.ts";
import { parse } from "../../checker/src/parser.ts";
import { emit } from "../src/emit.ts";

const ROOT = join(import.meta.dirname, "..");
const CHECKER_FIXTURES = "../checker/fixtures";
const dir = mkdtempSync(join(tmpdir(), "kerno-build-"));
after(() => rmSync(dir, { recursive: true }));

function kerno(...args: string[]) {
  return spawnSync(process.execPath, ["src/cli.ts", ...args], { cwd: ROOT, encoding: "utf8" });
}

function build(source: string) {
  assert.deepEqual(check(source), []);
  return emit(parse(source), "test.krn");
}

test("everything the checker's passing fixtures use compiles to TypeScript that passes tsc --strict", () => {
  const files = ["fixtures", `${CHECKER_FIXTURES}/pass`].flatMap((from) =>
    readdirSync(join(ROOT, from)).filter((file) => file.endsWith(".krn")).map((file) => join(from, file)),
  );
  assert.ok(files.length > 2);
  const outputs = files.map((file, i) => {
    const target = join(dir, `${i}.ts`);
    const source = readFileSync(join(ROOT, file), "utf8");
    writeFileSync(target, build(source).ts);
    return target;
  });
  const { status, stdout } = spawnSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc", "--ignoreConfig", "--noEmit", "--strict", "--erasableSyntaxOnly", "--noImplicitReturns",
      "--target", "es2023", "--module", "nodenext", "--types", "", ...outputs,
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.equal(stdout, "");
  assert.equal(status, 0);
});

test("queries send values as parameters and quote every name", () => {
  const { ts } = build(`table user:
  id: Int
  name: Text
fn f(name: Text) -> Result<Int, DbError> ! [db]:
  let _ = db.select(user) else return Err(DbError)
  return db.update(user, name: name, id: 1, set name: "'; DROP TABLE x")
`);
  assert.ok(ts.includes(`'SELECT "id", "name" FROM "user"', []`));
  assert.ok(ts.includes(`'UPDATE "user" SET "name" = $3 WHERE "name" = $1 AND "id" = $2', [name, 1, "'; DROP TABLE x"]`));
});

test("only functions with a db effect take a connection and are async", () => {
  const { ts } = build(`table A:
  id: Int
fn pure() -> Int:
  return 1
fn net_only() -> Int ! [net]:
  return pure()
fn reads() -> Result<List<A>, DbError> ! [db.read]:
  return db.select(A, id: net())
fn net() -> Int:
  return 2
`);
  assert.ok(ts.includes("export function pure(): number"));
  assert.ok(ts.includes("export function net_only(): number"));
  assert.ok(ts.includes("export async function reads($db: $Db): Promise<Result<ReadonlyArray<A>, DbError>>"));
});

test("only enums that a column stores become PostgreSQL types", () => {
  const { sql } = build("enum E:\n  A\nenum F:\n  B\ntable T:\n  e: E");
  assert.ok(sql.includes(`CREATE TYPE "E" AS ENUM ('A');`));
  assert.ok(!sql.includes('"F"'));
});

test("a file with diagnostics writes nothing and reports them like kerno check", () => {
  const file = `${CHECKER_FIXTURES}/fail/hidden_write.krn`;
  const out = join(dir, "rejected");
  const { status, stdout } = kerno("build", "--json", file, out);
  assert.equal(status, 1);
  assert.equal(JSON.parse(stdout).diagnostics[0].code, "E_EFFECT_MISSING");
  assert.ok(!existsSync(out));
});

test("bad usage, unreadable files and names PostgreSQL would truncate exit with 2", () => {
  const long = join(dir, "long.krn");
  writeFileSync(long, `table ${"a".repeat(64)}:\n  id: Int\n`);
  const cases = [[], ["check", "a.krn", dir], ["build", "a.krn"], ["build", "a.ts", dir], ["build", "none.krn", dir], ["build", long, dir]];
  for (const args of cases) {
    const { status, stdout, stderr } = kerno(...args);
    assert.equal(status, 2, args.join(" "));
    assert.equal(stdout, "");
    assert.notEqual(stderr, "");
  }
  assert.ok(!existsSync(join(dir, "long.ts")));
});
