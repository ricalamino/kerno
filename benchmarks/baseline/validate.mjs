// Checks the benchmark itself, without any agent: every reference solution must be graded as solved, and every
// plausible but wrong one must fail exactly the test written for its mistake.
// Usage: DATABASE_URL=postgresql://user@localhost/postgres node validate.mjs [task]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, grade, TASKS } from "./app.mjs";

const EXPECTED = {
  availability: ["hidden: calling it changes no data"],
  move: ["hidden: when several people move to one seat at once, one gets it and the others keep theirs"],
  limit: ["hidden: a user never gets more than 4 seats, even with requests at the same time"],
};

const task = process.argv[2];
if (!process.env.DATABASE_URL || (task && !TASKS.includes(task))) {
  console.error(`Usage: DATABASE_URL=... node validate.mjs [${TASKS.join("|")}]`);
  process.exit(2);
}
const dir = mkdtempSync(join(tmpdir(), "kerno-validate-"));
try {
  for (const name of task ? [task] : TASKS) {
    for (const [kind, expected] of [["reference", []], ["naive", EXPECTED[name]]]) {
      const app = join(dir, `${name}-${kind}`);
      createApp(app, [`solutions/${name}-${kind}.patch`]);
      const { failed, output } = grade(app, name, process.env.DATABASE_URL, 3500 + 10 * TASKS.indexOf(name));
      const ok = JSON.stringify(failed) === JSON.stringify(expected);
      console.log(`${ok ? "ok" : "NOT OK"} ${name}-${kind}: ${failed.length ? `fails ${failed.join("; ")}` : "solved"}`);
      if (!ok) {
        console.log(output.slice(-3000));
        process.exitCode = 1;
      }
      rmSync(app, { recursive: true });
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
