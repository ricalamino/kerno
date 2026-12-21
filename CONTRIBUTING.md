# Contributing to Kerno

Thanks for your interest. **Kerno is currently RFC v0.1**—there is no compiler, runtime, or CLI yet. This repo is a design proposal; contributions that keep that honesty front and center are the most valuable.

## Where to start

| Audience | Read first |
| :--- | :--- |
| Everyone | [`RFC-0001.md`](./RFC-0001.md) — the specification |
| AI coding agents | [`AGENTS.md`](./AGENTS.md) — agent workflows, diagnostic contract, pre-PR checklist |

Using a coding agent? The README has a [copy-pasteable prompt](./README.md#try-contributing-with-your-coding-agent) to get it started.

## How to contribute right now

### 1. Refine or critique the spec

Propose focused changes to [`RFC-0001.md`](./RFC-0001.md): one topic per issue or PR. Document trade-offs (agent benefit vs. complexity). Open questions already tracked:

- [#1](https://github.com/ricalamino/kerno/issues/1) — `db.read` / `db.write`, target-aware JSON diagnostics, safe fix suggestions
- [#2](https://github.com/ricalamino/kerno/issues/2) — client/server split manifest and ambiguity diagnostics
- [#3](https://github.com/ricalamino/kerno/issues/3) — PostgreSQL migration risk classification
- [#4](https://github.com/ricalamino/kerno/issues/4) — Phase 0 / Phase 3 benchmarks (failure paths, concurrency)

### 2. Build a Phase 1 vertical slice

Prototype a minimal `kerno check --json` path under `prototypes/<short-name>/` (lexer/parser → boundary + effect checker → compact JSON diagnostics, with passing and failing `.krn` fixtures). See the starter issue:

- [#6](https://github.com/ricalamino/kerno/issues/6) — Phase 1 starter: parser, effect checker, and fixtures

Details and the diagnostic contract live in [`AGENTS.md`](./AGENTS.md).

### 3. Add Phase 0 side-by-side examples

Under `examples/`, compare realistic features (`Next.js + Prisma` vs. draft `.krn`): include failure paths and report file count, line/token counts, and end-to-end edit radius. Tracked in [#4](https://github.com/ricalamino/kerno/issues/4).

## License

Contributions are under the [MIT License](./LICENSE) (`Copyright (c) 2026 Ricardo Alamino`).

## Pre-PR checklist

- [ ] Change maps to a pillar, open question, or Phase 0/1 item
- [ ] Claims match what you actually ran (no fake benchmarks; label drafts clearly)
- [ ] PR says **what changed**, **why it helps agents**, and **what is left out**
