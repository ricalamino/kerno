// Runs one agent on one task and grades the result. Needs root, for the sandbox.
// Usage: DATABASE_URL=postgresql://user@127.0.0.1/postgres node run.mjs <task> <run id> <model> <port>
// Uses `port` to `port + 11`. Writes to runs/<task>-<run id>/, which Git ignores.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createApp, grade, TASKS } from "./app.mjs";

const LIMIT_MINUTES = 30;
const TOOLS = "Bash,Read,Edit,Write,Glob,Grep";

const [task, id, model, portText] = process.argv.slice(2);
const port = Number(portText);
if (!process.env.DATABASE_URL || !TASKS.includes(task) || !/^[\w-]+$/.test(id ?? "") || !model || !port) {
  console.error(`Usage: DATABASE_URL=... node run.mjs <${TASKS.join("|")}> <run id> <model> <port>`);
  process.exit(2);
}
// Only the short-lived access token goes into the sandbox. Without the refresh token, a run cannot replace the user's
// login, and tokens of connected services stay out.
const { refreshToken: _, ...login } = JSON.parse(readFileSync(join(homedir(), ".claude/.credentials.json"), "utf8")).claudeAiOauth;
if (login.expiresAt - Date.now() < 2 * LIMIT_MINUTES * 60_000) throw new Error("The login expires too soon. Use Claude Code once to renew it.");

const out = join(import.meta.dirname, "runs", `${task}-${id}`);
if (existsSync(out)) throw new Error(`${out} already exists.`);
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "kerno-run-"));
const app = join(work, "app");
const credentials = join(work, "credentials.json");
const name = `kerno_dev_${process.pid}`;
const url = new URL(process.env.DATABASE_URL);
url.pathname = `/${name}`;
const psql = (sql) => execFileSync("psql", [process.env.DATABASE_URL, "-qc", sql], { stdio: "pipe" });
const git = (...args) =>
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=app", "-c", "user.email=app@example.test", ...args], {
    cwd: app, encoding: "utf8", maxBuffer: 1 << 28,
  });

writeFileSync(credentials, JSON.stringify({ claudeAiOauth: login }), { mode: 0o600 });
psql(`CREATE DATABASE ${name}`);
try {
  createApp(app);
  git("add", "-A");
  git("commit", "-qm", "Seat booking");
  const start = git("rev-parse", "HEAD").trim();

  const node = dirname(dirname(realpathSync(process.execPath)));
  const claude = realpathSync(execFileSync("which", ["claude"], { encoding: "utf8" }).trim());
  const prompt = readFileSync(join(import.meta.dirname, "tasks", `${task}.md`), "utf8");
  const command = process.env.SANDBOX_CHECK ? ["bash", "-c", process.env.SANDBOX_CHECK] : [
    "/mnt/claude", "-p", "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--model", model,
    "--tools", TOOLS, "--allowedTools", TOOLS, "--permission-mode", "dontAsk", "--output-format", "stream-json", "--verbose",
  ];
  const began = Date.now();
  const run = spawnSync(
    "unshare",
    ["--mount", "--pid", "--fork", "--mount-proc", "--kill-child", join(import.meta.dirname, "sandbox.sh"), app, node, claude, credentials, ...command],
    {
      input: prompt, encoding: "utf8", timeout: LIMIT_MINUTES * 60_000, killSignal: "SIGKILL", maxBuffer: 1 << 28,
      env: {
        HOME: "/root", USER: "root", LANG: "C.UTF-8", TERM: "dumb", PATH: "/mnt/node/bin:/usr/local/bin:/usr/bin:/bin",
        DATABASE_URL: url.href, PORT: String(port), TEST_PORT: String(port + 1), NEXT_TELEMETRY_DISABLED: "1",
        DISABLE_AUTOUPDATER: "1",
      },
    },
  );
  const minutes = (Date.now() - began) / 60_000;
  writeFileSync(join(out, "transcript.jsonl"), run.stdout);
  writeFileSync(join(out, "stderr.txt"), run.stderr);
  if (process.env.SANDBOX_CHECK) {
    console.log(run.stdout + run.stderr);
  } else {
    report(run, minutes, start);
  }
} finally {
  psql(`DROP DATABASE ${name} WITH (FORCE)`);
  rmSync(work, { recursive: true, force: true });
}

function report(run, minutes, start) {
  const events = run.stdout.split("\n").filter((line) => line.startsWith("{")).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; } // The last line is cut when the time limit is reached.
  });
  const init = events.find((event) => event.type === "system" && event.subtype === "init");
  const result = events.findLast((event) => event.type === "result");
  git("add", "-A");
  writeFileSync(join(out, "changes.diff"), git("diff", "--cached", start));

  const { solved, failed, output } = grade(app, task, process.env.DATABASE_URL, port + 10);
  writeFileSync(join(out, "grading.txt"), output);
  const summary = {
    task, id, model: init?.model, agent: init?.claude_code_version, tools: init?.tools, node: process.version,
    finished: result?.subtype === "success" && !result.is_error, timedOut: run.error?.code === "ETIMEDOUT",
    minutes: Number(minutes.toFixed(1)), turns: result?.num_turns, usage: result?.modelUsage, listPriceUsd: result?.total_cost_usd,
    solved, failed, finalMessage: result?.result,
  };
  writeFileSync(join(out, "result.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ...summary, tools: undefined, finalMessage: undefined }));
}
