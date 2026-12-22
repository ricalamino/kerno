# Contributing to Kerno

> **Kerno is paused since 2026-12-22.** See [why](./README.md#why-kerno-is-paused). Please open an issue before working on a change.

Thanks for your interest. **Kerno is currently RFC v0.1**—there is no full compiler, runtime, or installable CLI yet. This repo is a design proposal with a small [checker prototype](./prototypes/checker/) and a first [side-by-side example](./examples/seat-booking/); contributions that keep that honesty front and center are the most valuable.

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

### 2. Extend the Phase 1 checker

[`prototypes/checker/`](./prototypes/checker/) runs a minimal `kerno check --json` on a single `.krn` file. Good starting points:

- Break it: write a `.krn` fixture within the [supported subset](./prototypes/checker/README.md#supported-subset) that gets a wrong or missing diagnostic, and fix it.
- Add one item from [Not implemented](./prototypes/checker/README.md#not-implemented) that belongs to the checker, with passing and failing fixtures.

Run `npm test` and `npm run typecheck` before opening a PR. The diagnostic contract lives in [`AGENTS.md`](./AGENTS.md).

### 3. Add Phase 0 side-by-side examples

One of three is done: [`examples/seat-booking/`](./examples/seat-booking/). Two more are needed. Under `examples/`, compare realistic features (`Next.js + Prisma` vs. draft `.krn`): include failure paths and report file count, line/token counts, and end-to-end edit radius. Tracked in [#4](https://github.com/ricalamino/kerno/issues/4).

## License

Contributions are under the [MIT License](./LICENSE) (`Copyright (c) 2026 Ricardo Alamino`).

## Pre-PR checklist

- [ ] Change maps to a pillar, open question, or Phase 0/1 item
- [ ] Claims match what you actually ran (no fake benchmarks; label drafts clearly)
- [ ] PR says **what changed**, **why it helps agents**, and **what is left out**
