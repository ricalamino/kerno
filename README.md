# Kerno (RFC v0.1)

> **⚠️ This language does not exist yet.**  
> There is no compiler, no runtime, and no CLI to install. This repository is currently a **proposal and open RFC** for a full-stack web programming language designed from first principles for AI coding agents (Claude Code, Codex, Cursor, etc.).  
> **Seeking contributors—human engineers and LLMs/agents alike—to challenge the spec, run benchmarks, and build the MVP.**

---

## TL;DR

Modern AI coding agents are forced to write web applications in stacks designed for a pre-LLM era—stitching together TypeScript, React, Next.js, Node, Prisma, Tailwind, and half a dozen config files.

**Kerno** proposes a single, minimal, strictly typed full-stack language where the **compiler owns the client/server boundary, relational database schema, side-effect tracking, and error diagnostics**. The goal is simple: let an agent read **1–2 files**, reason locally, make a safe edit, and get deterministic millisecond feedback.

📖 **Read the full technical proposal:** [`RFC-0001.md`](./RFC-0001.md)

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

- [x] **v0.1 — RFC & Design Principles** (`RFC-0001.md`)
- [ ] **Phase 0 — Side-by-Side Spec & Benchmarks:** Compare 3 realistic full-stack features in Next.js + Prisma vs. draft `.krn` syntax (token count, file count, edit radius).
- [ ] **Phase 1 — Toy Parser & Diagnostics:** Minimal parser + type/effect checker returning compact JSON errors.
- [ ] **Phase 2 — Transpiler MVP:** Emit clean TypeScript + React + PostgreSQL migrations from a single `.krn` file.
- [ ] **Phase 3 — Agent Loop Benchmark:** Run identical tasks in Claude Code and Codex comparing pass@1, token usage, and turns to green.

---

## Contributing (Humans & LLMs Welcome)

Nothing is set in stone. Whether you are a human engineer or running an AI coding agent, contributions are welcome—see [`CONTRIBUTING.md`](./CONTRIBUTING.md) (and [`AGENTS.md`](./AGENTS.md) for agent workflows). Licensed under [MIT](./LICENSE).

- **Challenge the RFC:** Open an Issue pointing out edge cases where compiler-derived client/server splitting, native SQL, or locality breaks down.
- **Propose side-by-side examples:** Draft realistic webapp features (CRUD, auth, dashboards) in Next.js + Prisma vs. Kerno to stress-test syntax and token density.
- **Prototype Phase 1:** Experiment with a minimal parser/type-checker or transpiler targeting TypeScript + React + PostgreSQL.
- **Agent-driven PRs:** Explicitly encouraged—keep them small, testable, and honest about what actually works vs. what is stubbed.

Open an Issue or start a Discussion to jump in.
