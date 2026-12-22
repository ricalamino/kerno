# Agent loop benchmark: protocol

- **Status:** draft, version 0.1, on hold while Kerno is [paused](../../README.md#why-kerno-is-paused).
  **Nothing has been run and there are no results.** Kerno cannot do most of
  the tasks yet; see [Before the first run](#before-the-first-run).
- **Covers:** Phase 3 of [RFC-0001](../../RFC-0001.md) and
  [issue #4](https://github.com/ricalamino/kerno/issues/4), limited to backend code.

The rules are written before the code so that Kerno cannot be shaped to win its own test. Once
[frozen](#freezing), they change only through a new version that says what changed and why.

## The claim

> Given the same backend tasks, coding agents produce correct code in Kerno at least as often as in
> TypeScript, using clearly fewer tokens, even though they have never seen Kerno and must read its spec.

The comparison table in the [README](../../README.md#quick-comparison) lists properties. A property only matters
if it changes that outcome, so each row becomes a measurement:

| Table row | What is measured |
| :--- | :--- |
| Token efficiency | Tokens per solved task, spec included |
| One canonical way | Failures caused by syntax or APIs that do not exist |
| Native schema and typed queries | Failures caused by wrong queries |
| Explicit effects | Success on tasks with a hidden write |
| LLM-native JSON diagnostics | Failed checks before the first passing one; later, the [ablation](#second-stage-why) |
| LLM training data | Not corrected for. It is part of what a user of Kerno would pay |
| Zero manual client/server split | **Not tested.** It does not exist in Kerno yet |

## What is compared

| Arm | Stack | Check command |
| :--- | :--- | :--- |
| **P** | TypeScript + Prisma | `tsc --noEmit` and `prisma validate` |
| **E** | TypeScript + Effect, with its SQL library | `tsc --noEmit` |
| **K** | Kerno | `kerno check --json` |

P is the common default. E already has typed errors and explicit dependencies, so it shows whether a gain comes
from Kerno or from ideas that TypeScript can host. Wasp, Gleam, Elixir and Go are left out to keep the number of
runs affordable; the result says nothing about them.

**Same for every arm:** the PostgreSQL schema and seed data, the task text, the agent and model, the limits, one
`check` command, one `test` command that runs the same visible tests, and one instructions file of **at most
4,000 tokens** (`o200k_base`). For K that file is the language spec. For P and E it holds conventions and API
notes. The agent has no network access apart from its model.

**Fairness of P and E:** strict compiler settings, current stable versions, and idiomatic code. Someone who uses
each stack regularly reviews its starting app and instructions file. If nobody does, the report says so.

## Tasks

There are two sets, on two different apps:

- **Development set:** the backend of [seat booking](../../examples/seat-booking/). It is used to build Kerno,
  its spec and the harness. Its results are never reported as evidence.
- **Held-out set:** 8 tasks on a second app, from one of the domains in
  [issue #18](https://github.com/ricalamino/kerno/issues/18). Only these count. Whoever writes them should not be
  developing Kerno, and Kerno is not changed after they are read. If one person does both, the report says so.

The held-out set has one task of each kind:

| # | Kind | Expected to favor |
| :--- | :--- | :--- |
| 1 | Add a validated field, end to end | nobody |
| 2 | Two callers compete for one row: the first keeps it, the second gets a clean conflict | Kerno |
| 3 | Bug report whose cause is a write hidden behind a read | Kerno |
| 4 | Add a failure case that several callers must handle | Kerno, Effect |
| 5 | Restrict data to its owner in every query | nobody |
| 6 | Process a repeated event once, in a transaction | nobody |
| 7 | Grouped, sorted report over several tables | TypeScript |
| 8 | Call an external HTTP service with a timeout | TypeScript |

Tasks 7 and 8 are there because Kerno is likely to do badly on them. A set without such tasks would prove little.

Task text describes behavior as a user would, and never names a language feature, a file or the expected trap.

## One run

1. Start a fresh container and database with the arm's app, and no memory of other runs.
2. Give the agent the task. It may read, edit, check and test as often as it wants.
3. It ends when the agent says it is done, or after **40 model turns** or **30 minutes**.
4. Hidden tests call the app's functions through a small adapter, against PostgreSQL. The test cases are one
   shared file, identical for every arm. Races are repeated 20 times.

A run is **solved** if every hidden test passes. There is no partial credit. Reaching a limit counts as not solved.
A run is discarded and repeated only if the infrastructure failed (model API, container or database), and
the report counts those.

Agents: Claude Code and Codex, one model each. Exact model identifiers, agent versions and settings are recorded
at freezing and do not change during the benchmark.

## Metrics

**Primary**

1. **Success rate:** solved runs divided by all runs.
2. **Tokens per solved task:** all tokens of all runs, divided by solved runs. It counts input, cached input
   and output, so failed runs and reading the spec are paid for.

**Secondary**, reported but not used for the decision:

- **False "done":** the agent said it was done and a hidden test failed. This is the most harmful failure.
- `pass@1`: the first check passed. Also, the number of failed checks before the first passing one.
- Model turns, time, files read, files edited, and cost at list prices on a stated date.
- The cause of each failed run: nonexistent syntax or API, wrong query, hidden effect, unhandled failure, wrong
  logic, or limit reached. Two people label them separately, and their agreement is reported.

## Number of runs

8 tasks x 15 repetitions x 2 agents = **240 runs per arm, 720 in total**. With both agents pooled, and a normal
approximation at a two-sided 95% confidence level:

| Runs per arm | Power to detect 75% vs. 85% | Power to rule out a 10-point loss when both are at 80% |
| ---: | ---: | ---: |
| 80 | 36% | 35% |
| 160 | 62% | 61% |
| 240 | 79% | 78% |

These treat runs as independent. Repetitions of one task are not a sample of all possible tasks, so the result
holds for these 8 tasks, and every task is also reported separately.

**Pilot first:** 2 development tasks x 5 repetitions x 3 arms x 1 agent = 30 runs. It tests the harness and
measures the cost of the full benchmark, which is approved before starting. It is not evidence. If every arm
solves nearly everything, or nearly nothing, the held-out tasks are too easy or too hard to tell the arms apart,
and their difficulty is adjusted **before** freezing.

## Decision

K is compared with P and with E. Intervals are 95%, from a bootstrap that resamples runs within each task and agent.

| Outcome | Condition | What follows |
| :--- | :--- | :--- |
| **Supported** | Against **both** P and E, one of these holds: (a) success is at most 10 points lower, by the interval, and tokens per solved task are at least 25% lower, with an interval that excludes zero; or (b) success is higher, with an interval that excludes zero, and tokens per solved task are at most 10% higher | Design the UI and the client/server split |
| **Refuted** | Against P **or** E, one of these holds: success is lower, with an interval that excludes zero; or tokens per solved task are higher, with an interval that excludes zero, and success is not higher | Stop building a language. Consider the effect checks and diagnostics as a tool for TypeScript |
| **Inconclusive** | Anything else | Treated as a tie: no UI work based on it. More runs only under a new version |

If a condition for both Supported and Refuted holds, the outcome is Refuted. The 10-point and 25% thresholds are
judgments about what would justify learning a new language, not statistics.
Results per agent are always shown; if the two agents point in opposite directions, the outcome is Inconclusive.

### Second stage: why

Only if the claim is supported, K runs again with diagnostics reduced to file, line and code, without `cause`,
`call_chain` and `fix`. The difference is what the diagnostics contribute. Without this, a win does not show which
property caused it.

## Before the first run

Kerno today only runs `db.select` and `db.update` with equality filters. Each task needs at least:

| Needed | For tasks |
| :--- | :--- |
| Field access, operators, `Option` | all |
| `db.insert`, primary keys | 1, 2, 4, 6 |
| Unique constraints, with a conflict case | 2, 6 |
| Text length and trimming | 1 |
| Transactions | 6 |
| Joins, grouping, ordering | 7 |
| A native `net` operation with a timeout | 8 |
| Language spec within 4,000 tokens | all |

A task that Kerno cannot express by then stays in the set and counts as **not solved** for K. Removing it would hide
a real cost.

Also needed: the three seat-booking apps without UI, the second app, the adapters, the hidden tests, and the
runner. Hidden tests must fail on the starting app and pass on a reference solution in every arm that can
express the task.

## Freezing

Before the first held-out run, one commit is tagged with this protocol, the tasks, the hidden tests, the three
apps, the instructions files, the Kerno version, the agent and model versions, and the analysis script. Nothing in
it changes until the benchmark ends.

Afterwards everything is published **whatever the outcome**: every run, its transcript, its diff and its test
output, including discarded runs.

## Known weaknesses

- The people who want Kerno to win designed the benchmark. Freezing and publishing reduce that bias, not remove it.
- Models have seen a great deal of Prisma, some Effect and no Kerno. That is realistic, and it means the result
  can change with newer models.
- The apps are small. Keeping a feature in one file may stop helping, or help more, as an app grows.
- Agents, not people, are measured. Nothing here says whether people can review or maintain Kerno code.
- UI, routing and the client/server split are not tested, so a win does not show that Kerno is good for whole webapps.
