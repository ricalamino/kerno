# AGENTS.md

Instructions for AI coding agents (Claude Code, Codex, Cursor, etc.) contributing to **Kerno**.

## 1. Repository Reality Check

- **Kerno does not exist yet.** There is no compiler, no runtime, and no published package.
- Current state: **RFC v0.1** (`RFC-0001.md`) and project overview (`README.md`).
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

When building Phase 1 prototypes:

- **Scope tightly:** Focus only on a **minimal, runnable vertical slice** from a single `.krn` file:
  - Lexer/Parser → AST;
  - Boundary type checker;
  - Lightweight effect checker (`! [db, net, fs, clock]`);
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
        "expected": "! [db]",
        "received": "pure",
        "cause": "Query calls db.select inside a pure function.",
        "fix": "fn list_users() -> Result<List<User>, DbError> ! [db]"
      }
    ]
  }
