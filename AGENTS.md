# AGENTS.md

Instructions for AI coding agents (Claude Code, Codex, Grok Build, etc.) contributing to **Kerno**.

## 1. Repository Reality Check

- **Kerno is paused since 2026-12-22**; the reasons are in `README.md`. Do not start new work, such as an open issue or a roadmap item, unless the person you work for asks for it.
- **You cannot build an app with Kerno yet.** There is no full compiler, no runtime, and no published package.
- Current state: **RFC v0.1** (`RFC-0001.md`), plus:
  - `prototypes/checker/`: a runnable Phase 1 prototype of `kerno check --json` for a small, single-file subset. Its `README.md` lists what is supported and what is not.
  - `prototypes/transpiler/`: a first slice of Phase 2. It turns the checker's subset into TypeScript and SQL. No UI, routes or migrations.
  - `examples/seat-booking/`: the first of three Phase 0 comparisons. The Next.js side runs; the `.krn` side is a draft that nothing can compile.
- **Never claim something runs or is implemented** unless you actually executed it and verified the output. Label drafts, pseudocode, and mocks explicitly.

## 2. Core Design Constraints (Read Before Editing)

Before proposing syntax, architecture, or code, check your change against the **Five Pillars** in `RFC-0001.md`:

1. **Minimalist syntax + strict boundary typing:** Python-like indentation, inferred locals, mandatory explicit types at schemas/signatures/APIs, one canonical way.
2. **Unified full-stack:** Zero manual `"use client"` / `"use server"` splits. Relational DB schemas and queries are first-class language constructs (PostgreSQL-first).
3. **Extreme locality:** 1–2 file edit radius. No hidden magic, decorators, or implicit DI. Explicit side-effect signatures (`! [db, net]`).
4. **LLM-native compiler feedback:** Deterministic, surgical diagnostics (compact JSON via `--json`) with location, contract mismatch, root cause, and minimal patch suggestion.
5. **Immutability by default & explicit errors:** Immutable data; `Result<T, E>` instead of silent `try/catch`.

**Hard non-goals for v0.1:** No custom LLVM/WASM/native backends, no macros/decorators, no drop-in npm framework compatibility.

## 3. Workflow A: Proposing Changes to `RFC-0001.md`

When asked to refine, critique, or expand the specification:

- **Keep PRs surgical:** One topic or open question per PR/proposal (e.g., styling model, effect granularity like `db.read`/`db.write`, indentation vs. minimal braces).
- **Document trade-offs explicitly:** Every proposed change must state:
  1. What problem it solves for **AI coding agents** (token cost, edit radius, hallucination risk, or check speed);
  2. What complexity or downside it introduces;
  3. Any impact on the **Non-Goals** or existing open questions.
- **Preserve honesty:** Keep speculative ideas clearly separated from decided v0.1 choices in Section 4 (*Key Architectural Decisions*).

## 4. Workflow B: Prototyping Phase 1 (Parser, Checker & JSON Diagnostics)

A first prototype already exists in `prototypes/checker/`. **Extend it by default**; start a new prototype only to test a different approach, and say why in its `README.md`. Before opening a PR, run `npm test` and `npm run typecheck` there (CI runs both). A change to the parser or the checker can also break `prototypes/transpiler/`, so run the same commands there.

When building Phase 1 prototypes:

- **Scope tightly:** Focus only on a **minimal, runnable vertical slice** from a single `.krn` file:
  - Lexer/Parser → AST;
  - Boundary type checker;
  - Lightweight effect checker (`! [db, net, fs, clock]`—or finer `db.read`/`db.write` if Open Question 4 is adopted);
  - Unified diagnostic output (`kerno check --json`).
- **Keep prototypes isolated:** Place experimental code under `prototypes/<short-name>/` with its own small `README.md` explaining how to run tests and what is *not* implemented yet.
- **Target pragmatic tooling:** Prefer languages/runtimes that compile fast and run easily in CI (e.g., TypeScript/Node, Go, or Rust) without adding heavy dependencies.
- **JSON diagnostic contract (keep compact and deterministic):**
  ```json
  {
    "ok": false,
    "diagnostics": [
      {
        "file": "app.krn",
        "line": 12,
        "col": 4,
        "code": "E_EFFECT_MISSING",
        "expected": "! [db.read]",
        "received": "pure",
        "cause": "availableSeats() writes Holds via db.update while called from a read-only view.",
        "target": "Holds",
        "call_chain": ["seat_map_view", "availableSeats", "db.update"],
        "fix": "Move expire_stale_holds() out of availableSeats(); keep seat_map_view as ! [db.read]."
      }
    ]
  }
  ```
  - **Target-aware acceptance test (proposed, issue #1):** Given only the `--json` diagnostic (source file hidden), a fresh agent should identify which table/entity a DB write may touch (`target` / equivalent field required for DB effect errors).
  - **Transitive helpers (open trade-off):** Propagate targets in effect signatures vs. attach the offending query site / `call_chain` in the diagnostic—pick one approach and document it in the prototype README.
  - **Non-escalating `fix` suggestions:** For effect mismatches, trace the call chain to the offending write. Do **not** default to suggesting permission escalation (e.g., adding `db.write` to a read-only view) when relocating or removing the hidden write is the safer fix.
- **Always include tests:** Every parser/checker feature needs at least one **passing** `.krn` fixture and one **failing** fixture asserting the exact diagnostic code and minimal diff suggestion.

## 5. Side-by-Side Examples & Benchmarks (`examples/`)

When adding comparison examples (`Next.js + Prisma` vs. `Kerno`):

- Model realistic webapp features (CRUD, auth mutation, analytics query)—not toy `hello world`.
- Keep both sides functionally equivalent (same validation, error handling, and database types).
- **Include explicit failure paths** in routing, authentication, and data fetching so comparisons verify that failure modes stay visible (Phase 0 criterion; issue #4).
- Report concrete metrics in the example `README.md`:
  - Total file count;
  - Total line count and approximate token count;
  - Number of files required to modify a single field end-to-end.
- **Phase 3 agent benchmarks (planned):** Measure behavioral / concurrency correctness—not only compile `pass@1`, tokens, and turns. Example scenario (issue #4): a seat-booking race where the fix must preserve the first booking and return a clean conflict to the second caller, rather than dropping the hard branch to satisfy the compiler. The draft rules are in `benchmarks/agent-loop/PROTOCOL.md`. Do not invent or publish benchmark numbers until they are actually run.

## 6. Do Not

- Do **not** silently invent syntax that contradicts `RFC-0001.md` without noting the deviation.
- Do **not** add large framework boilerplate, unnecessary abstractions, or speculative Phase 2/3 code inside a Phase 1 PR.
- Do **not** modify `README.md` or `RFC-0001.md` status claims to imply the language is usable in production.

## 7. Quick Pre-PR Checklist

- [ ] Change maps clearly to a pillar, open question, or Phase 1 scope item.
- [ ] All claims match actual executed tests/commands (no fake benchmarks).
- [ ] PR description states: **what changed**, **why it helps agents**, and **what is left out**.
