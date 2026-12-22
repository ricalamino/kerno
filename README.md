# Kerno (RFC v0.1)

> **⏸️ Kerno is paused since 2026-12-22.** Our own early tests did not support the idea behind it. See [Why Kerno is paused](#why-kerno-is-paused).
>
> **⚠️ It never got past RFC v0.1. You cannot build an app with it.**  
> There is no full compiler, no runtime, and no installable CLI. This repository is a **proposal and open RFC** for a full-stack web programming language designed from first principles for AI coding agents (Claude Code, Codex, Cursor, etc.).  
> What exists today: a minimal, runnable Phase 1 checker prototype ([`prototypes/checker/`](./prototypes/checker/)), a first slice of a transpiler that runs simple queries ([`prototypes/transpiler/`](./prototypes/transpiler/)), and the first of three Phase 0 comparisons ([`examples/seat-booking/`](./examples/seat-booking/)).  
> The text below describes the proposal as it was written, not a product or a current plan.

---

## Why Kerno is paused

Kerno rests on two claims: agents make fewer mistakes in it than in TypeScript, and they spend fewer tokens. We tested both cheaply before building more. Neither result justified continuing.

**Agents did not make the mistakes Kerno is meant to prevent.** We gave Claude Code (`claude-opus-5-6`) three backend tasks on a small Next.js + Prisma app. Two contained a trap that Kerno targets: a write hidden behind a read, and losing a booking when two people want the same seat. The third was a control.

| | Finished runs | Solved |
| :--- | ---: | ---: |
| Hidden write | 6 | 6 |
| Conflict over a seat | 6 | 6 |
| Seat limit (control) | 6 | 6 |

**The token savings are doubtful.** In the [one feature we compared](#phase-0-finding-so-far), the Kerno draft was 40% smaller, but editing it meant reading as many tokens as in Next.js. An agent would also have to read a language spec, for which we had budgeted up to 4,000 tokens; the draft saved 696.

**What this does not show:**

- We stopped the test after 18 of 30 planned runs to save cost, so its decision rule was not completed. With no mistake in 12 relevant runs, a true rate of up to about 22% is still possible.
- The app was small enough for the agent to read nearly all of it. Hidden writes may matter more in a large codebase.
- It was one model. Kerno itself was not tested against TypeScript.

So Kerno is not refuted. It lacks the evidence that would justify building a language. The tasks, hidden tests, method and figures are in [`benchmarks/baseline/`](./benchmarks/baseline/README.md).

**What would restart it:** real cases, in larger codebases, where agents miss a hidden write or a failure path. Even then, the first thing to try is a checker for TypeScript that reports which table a read path writes to, and through which calls. That idea does not need a new language. If you have such a case, please open an issue.

---

## TL;DR

Modern AI coding agents are forced to write web applications in stacks designed for a pre-LLM era—stitching together TypeScript, React, Next.js, Node, Prisma, Tailwind, and half a dozen config files.

**Kerno** proposes a single, minimal, strictly typed full-stack language where the **compiler owns the client/server boundary, relational database schema, side-effect tracking, and error diagnostics**. The goal is simple: let an agent read **1–2 files**, reason locally, make a safe edit, and get deterministic millisecond feedback.

📖 **Read the full technical proposal:** [`RFC-0001.md`](./RFC-0001.md)

---

## Try it in 30 seconds

The checker prototype parses one `.krn` file and reports type and effect errors. The separate [transpiler prototype](./prototypes/transpiler/) turns the same small subset into TypeScript and SQL. Requires Node 22.18 or later.

```bash
git clone https://github.com/ricalamino/kerno.git
cd kerno/prototypes/checker
npm install
npm test
node src/cli.ts check --json fixtures/fail/hidden_write.krn
```

The last command is the prototype's `kerno check --json`. It exits with code 1 because the fixture contains a bug: `seat_map_view` declares `! [db.read]`, but a helper it calls writes to the database. The output, formatted and shortened here:

```json
{
  "code": "E_EFFECT_MISSING",
  "expected": "! [db.read]",
  "received": "! [db.read, db.write]",
  "target": "Holds",
  "call_chain": ["seat_map_view", "available_seats", "expire_stale_holds", "db.update"],
  "fix": "Move the expire_stale_holds() call out of available_seats(), then drop db.write from available_seats(); keep seat_map_view() as ! [db.read]."
}
```

It names the table being written and the path to the write, and `fix` moves the write instead of granting the view `db.write`. See the [prototype README](./prototypes/checker/README.md) for the supported subset and what is not implemented.

---

## Phase 0 finding so far

[`examples/seat-booking/`](./examples/seat-booking/) compares one feature, booking a seat, in both stacks. The Next.js side runs. The Kerno side is a hand-written draft that nothing can compile yet.

| | Next.js + Prisma | Kerno (draft) |
| :--- | ---: | ---: |
| Feature size | 10 files / 1,738 tokens | 1 file / 1,042 tokens |
| Files edited to add one field | 3 | 1 |
| Tokens in those edited files | 1,028 | 1,042 |

The draft is **40% smaller overall, but adding one field was not cheaper to read**: keeping a feature in one file means reading all of it. This is one example, and it says nothing yet about how reliably agents edit either version. The [example README](./examples/seat-booking/README.md) covers the method, its limits, and how to reproduce the numbers.

---

## The Five Pillars

1. **Minimalist Syntax + Strict Boundary Typing** — Indentation-based, low-token syntax (Python-like) with full local inference and mandatory explicit types at schemas, signatures, and API boundaries. One canonical way to do things.
2. **Unified Full-Stack (Zero Manual Boundaries)** — No `"use client"` / `"use server"` directives. Relational schemas and SQL queries are first-class language constructs; the compiler splits server queries, RPC endpoints, and client bundles automatically.
3. **Extreme Locality (*No Action at a Distance*)** — Route, validation, logic, scoped styling, and UI live together. Side effects are explicit in signatures (`! [db, net]`).
4. **LLM-Native Compiler Feedback** — Surgical diagnostics (human-readable or compact JSON) with file/line, contract mismatch, root cause, and suggested minimal diff. One command (`kerno check --all`) validates everything in milliseconds.
5. **Immutability by Default & Explicit Errors** — Immutable data eliminates stale-closure/mutation bugs; errors are values (`Result<T, E>`), never silent `try/catch` blocks.

---

## Quick Comparison

| Property | Next.js + Prisma | Wasp | Gleam | Elixir / LiveView | TS + Effect | Go | **Kerno (Goal)** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Token efficiency** | Low | Low–Med | High | Med–High | Low | High | **High** |
| **One canonical way** | Low | Med | High | Good | Low | High | **High** |
| **Zero manual client/server split** | No | No | No | Yes | No | No | **Yes** |
| **Native DB schema & typed queries** | No (ORM) | No (Prisma) | No | Partial (Ecto) | No | No | **Yes** |
| **Explicit effects (`! [db, net]`)** | No | No | Partial | No | Yes | Partial | **Yes** |
| **LLM-native JSON diagnostics** | No | No | Partial | No | No | Good | **Yes** |
| **LLM training data today** | Very High | Med | Low | Med | Very High | Very High | *Zero (spec + MCP)* |

*(See [`RFC-0001.md`](./RFC-0001.md) for the detailed breakdown, including AI-native initiatives like MoonBit, Vera, and AILANG.)*

---

## Repository Status & Roadmap

**Paused.** This is where each phase stopped; no work is planned.

- [x] **v0.1 — RFC & Design Principles** (`RFC-0001.md`)
- [ ] **Phase 0 — Side-by-Side Spec & Benchmarks (1/3 done):** Compare 3 realistic full-stack features in Next.js + Prisma vs. draft `.krn` syntax (token count, file count, edit radius).
  - [x] [Seat booking](./examples/seat-booking/)
  - [ ] Two more examples
- [ ] **Phase 1 — Toy Parser & Diagnostics (started):** Minimal parser + type/effect checker returning compact JSON errors.
  - [x] [Minimal `kerno check --json` prototype](./prototypes/checker/) for a small, single-file subset
  - [ ] Everything under [Not implemented](./prototypes/checker/README.md#not-implemented) that belongs to the checker, such as operators, `Option`, field access, and more `db` operations
- [ ] **Phase 2 — Transpiler MVP:** Emit clean TypeScript + React + PostgreSQL migrations from a single `.krn` file.
  - [x] [First slice](./prototypes/transpiler/): functions, `db.select` and `db.update` run against PostgreSQL
  - [ ] React, routes, the client/server split, migrations, and everything in its [known gaps](./prototypes/transpiler/README.md#known-gaps)
- [ ] **Phase 3 — Agent Loop Benchmark:** Run identical tasks in Claude Code and Codex comparing pass@1, token usage, and turns to green. A [draft protocol](./benchmarks/agent-loop/PROTOCOL.md) exists; it has not been run. A smaller [baseline check](./benchmarks/baseline/README.md) in TypeScript was run in part, and led to the pause.

---

## Try contributing with your coding agent

> While Kerno is paused, please open an issue before spending time or tokens on a change.

Paste this into Claude Code, Codex, Cursor, or another agent, from a clone of your fork:

```text
Read AGENTS.md first and follow it. Then:

1. In prototypes/checker/, run `npm install`, `npm test`, and `npm run typecheck`.
   Stop and tell me if anything fails.
2. Choose one small task:
   - an open issue from https://github.com/ricalamino/kerno/issues, or
   - an adversarial .krn fixture, within the subset documented in
     prototypes/checker/README.md, that makes `kerno check --json` give a wrong
     or missing diagnostic, plus the fix.
3. Add or update tests, and run the tests and typecheck again.
4. Open a small PR on one topic. State what changed, why it helps agents, what is
   left out, the commands you ran, and the agent and model you used.

Do not claim anything works unless you ran it.
```

---

## Contributing (Humans & LLMs Welcome)

While Kerno is paused, the most useful contribution is a real case where an agent missed a hidden write or a failure path in a large codebase. Other issues and PRs may wait a long time for an answer.

Nothing is set in stone. Whether you are a human engineer or running an AI coding agent, contributions are welcome—see [`CONTRIBUTING.md`](./CONTRIBUTING.md) (and [`AGENTS.md`](./AGENTS.md) for agent workflows). Licensed under [MIT](./LICENSE).

- **Challenge the RFC:** Open an Issue pointing out edge cases where compiler-derived client/server splitting, native SQL, or locality breaks down.
- **Propose side-by-side examples:** Draft realistic webapp features (CRUD, auth, dashboards) in Next.js + Prisma vs. Kerno to stress-test syntax and token density.
- **Extend Phase 1:** Break or extend the [checker prototype](./prototypes/checker/).
- **Agent-driven PRs:** Explicitly encouraged—keep them small, testable, and honest about what actually works vs. what is stubbed.

Open an Issue or start a Discussion to jump in.
