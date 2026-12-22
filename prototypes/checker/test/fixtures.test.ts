import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..");

function kerno(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["src/cli.ts", ...args], { cwd: ROOT, encoding: "utf8" });
  return { status, stdout, stderr };
}

function fixtures(dir: string): string[] {
  const files = readdirSync(join(ROOT, "fixtures", dir)).filter((file) => file.endsWith(".krn"));
  assert.ok(files.length > 0);
  return files.map((file) => `fixtures/${dir}/${file}`);
}

for (const file of fixtures("pass")) {
  test(`${file} has no diagnostics`, () => {
    const { status, stdout } = kerno("check", "--json", file);
    assert.equal(stdout, '{"ok":true,"diagnostics":[]}\n');
    assert.equal(status, 0);
  });
}

for (const file of fixtures("fail")) {
  test(`${file} reports exactly the expected JSON, every time`, () => {
    const expected = readFileSync(join(ROOT, file.replace(/\.krn$/, ".json")), "utf8");
    for (let run = 0; run < 2; run++) {
      const { status, stdout } = kerno("check", "--json", file);
      assert.equal(stdout, expected);
      assert.equal(status, 1);
    }
  });
}

test("hidden write: the JSON alone names the table and the chain, without escalating", () => {
  const { diagnostics } = JSON.parse(kerno("check", "--json", "fixtures/fail/hidden_write.krn").stdout);
  assert.equal(diagnostics.length, 1);
  const [d] = diagnostics;
  assert.equal(d.code, "E_EFFECT_MISSING");
  assert.equal(d.target, "Holds");
  assert.deepEqual(d.call_chain, ["seat_map_view", "available_seats", "expire_stale_holds", "db.update"]);
  assert.match(d.fix, /^Move the expire_stale_holds\(\) call out of available_seats\(\)/);
  assert.match(d.fix, /keep seat_map_view\(\) as ! \[db\.read\]\.$/);
});

test("callers of one helper are checked independently, in either declaration order", () => {
  const [writerFirst, readerFirst] = ["writer", "reader"].map((first) => {
    const { diagnostics } = JSON.parse(kerno("check", "--json", `fixtures/fail/shared_helper_${first}_first.krn`).stdout);
    // Only the read-only caller is reported; refresh_seats() declares db.write.
    assert.equal(diagnostics.length, 1);
    const { file, line, ...rest } = diagnostics[0];
    return rest;
  });
  assert.deepEqual(writerFirst, readerFirst);
  assert.equal(writerFirst.code, "E_EFFECT_MISSING");
  assert.equal(writerFirst.target, "Holds");
  assert.deepEqual(writerFirst.call_chain, ["seat_map_view", "available_seats", "expire_stale_holds", "db.update"]);
  assert.match(writerFirst.fix, /^Move the expire_stale_holds\(\) call out of available_seats\(\).*keep seat_map_view\(\) as ! \[db\.read\]\.$/);
});

test("bad usage and unreadable files exit with 2 and print nothing to stdout", () => {
  for (const args of [[], ["build", "x.krn"], ["check"], ["check", "a.krn", "b.krn"], ["check", "--jsn"], ["check", "none.krn"]]) {
    const { status, stdout, stderr } = kerno(...args);
    assert.equal(status, 2, args.join(" "));
    assert.equal(stdout, "");
    assert.notEqual(stderr, "");
  }
});

test("without --json the output is readable text", () => {
  const { status, stdout } = kerno("check", "fixtures/fail/hidden_write.krn");
  assert.equal(status, 1);
  assert.match(stdout, /^fixtures\/fail\/hidden_write\.krn:19:10 E_EFFECT_MISSING\n/);
});
