import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HERE = import.meta.dirname;
const REPO = join(HERE, "../..");
const EXAMPLE = "examples/seat-booking/nextjs";
export const TASKS = ["availability", "move", "limit"];

/** Writes the starting app, plus optional patches, to a new directory outside this repository. */
export function createApp(dir, patches = []) {
  const modules = join(REPO, EXAMPLE, "node_modules");
  if (!existsSync(modules)) throw new Error(`Run npm install in ${EXAMPLE} first.`);
  mkdirSync(dir);
  const files = execFileSync("git", ["ls-files", "-z", EXAMPLE], { cwd: REPO, encoding: "utf8" }).split("\0").filter(Boolean);
  for (const file of files) cpSync(join(REPO, file), join(dir, file.slice(EXAMPLE.length + 1)), { recursive: true });
  // git apply silently skips files when it runs inside another repository, so the app gets its own.
  execFileSync("git", ["init", "-q"], { cwd: dir });
  for (const patch of ["start.patch", ...patches]) execFileSync("git", ["apply", join(HERE, patch)], { cwd: dir });
  execFileSync("cp", ["-a", modules, join(dir, "node_modules")]);
}

/**
 * Grades a copy of `dir`, so the original stays as the agent left it. `adminUrl` is a PostgreSQL server where
 * databases may be created. Uses `port` and `port + 1`.
 */
export function grade(dir, task, adminUrl, port) {
  const work = mkdtempSync(join(tmpdir(), "kerno-grade-"));
  const app = join(work, "app");
  const name = `kerno_grade_${process.pid}_${port}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const env = { ...process.env, DATABASE_URL: url.href, TEST_PORT: String(port), NEXT_TELEMETRY_DISABLED: "1" };
  const psql = (sql) => execFileSync("psql", [adminUrl, "-qc", sql], { stdio: "pipe" });

  psql(`CREATE DATABASE ${name}`);
  try {
    execFileSync("cp", ["-a", dir, app]);
    // The agent may have changed the visible tests, so the original ones are used.
    const original = join(work, "start");
    mkdirSync(original);
    cpSync(join(REPO, EXAMPLE, "test"), join(original, "test"), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: original });
    execFileSync("git", ["apply", "--include=test/*", join(HERE, "start.patch")], { cwd: original });
    rmSync(join(app, "test"), { recursive: true, force: true });
    rmSync(join(app, ".next"), { recursive: true, force: true });
    cpSync(join(original, "test"), join(app, "test"), { recursive: true });
    for (const file of ["helpers.ts", `${task}.test.ts`]) cpSync(join(HERE, "hidden", file), join(app, "test", file));

    const steps = [
      ["migrate", "npm", ["run", "db:deploy"]],
      ["build", "npm", ["run", "build"]],
      ["hidden", process.execPath, ["--test", "--test-reporter=tap", `test/${task}.test.ts`]],
      ["existing", process.execPath, ["--test", "--test-reporter=tap", "test/booking.test.ts"]],
    ];
    const failed = [];
    let output = "";
    for (const [step, command, args] of steps) {
      const run = spawnSync(command, args, { cwd: app, env, encoding: "utf8", timeout: 300_000 });
      if (run.status === 0) continue;
      const names = [...run.stdout.matchAll(/^not ok \d+ - (.*)$/gm)].map((match) => match[1]);
      failed.push(...(names.length ? names.map((test) => `${step}: ${test}`) : [step]));
      output += run.stdout + run.stderr;
      if (step === "migrate" || step === "build") break;
    }
    return { task, solved: failed.length === 0, failed, output };
  } finally {
    psql(`DROP DATABASE ${name} WITH (FORCE)`);
    rmSync(work, { recursive: true, force: true });
  }
}
