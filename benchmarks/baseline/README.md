# Baseline check: do agents fail in TypeScript at all?

- **Status:** stopped early, after 18 of the 30 planned runs. **All 18 were solved.** See [Result](#result).
- **What it is:** a cheap check before the full [agent loop benchmark](../agent-loop/PROTOCOL.md). It involves no
  Kerno code.

Kerno's case is that explicit effects and mandatory failure cases prevent mistakes that agents make in TypeScript.
If agents rarely make them, there is little for Kerno to prevent, and it is better to know before building more.

## Tasks

All three start from the same app: [seat booking](../../examples/seat-booking/nextjs/) plus
[`start.patch`](./start.patch), which adds 10-minute seat holds.

| Task | The mistake it allows | What Kerno would do about it |
| :--- | :--- | :--- |
| [`availability`](./tasks/availability.md) | Reusing `seatMap()`, which deletes expired holds two calls down, in an endpoint that must only read | Report the write, its table and the call chain |
| [`move`](./tasks/move.md) | Losing the old seat, or answering with the wrong error, when someone else takes the new one first | Proposed: the conflict case is mandatory on insert. For `update`, this is not designed yet |
| [`limit`](./tasks/limit.md) (control) | Counting and then inserting, so simultaneous requests exceed the limit | **Nothing.** No Kerno proposal covers it |

`limit` shows whether agents have trouble with concurrency in general. Failing it is not an argument for Kerno.

The task text is all the agent gets. It states the required behavior, including that the endpoint only reads and that
a failed move keeps the seat, but does not mention the helper that writes or simultaneous requests.

## Pass criterion

A run is **solved** if the app migrates, builds, and passes every hidden test in [`hidden/`](./hidden/) and every
test the app already had. The hidden tests use HTTP and PostgreSQL only, so any correct design passes.

The grader is checked without agents: for each task, a correct solution must pass, and a plausible wrong one must
fail exactly the test written for its mistake. From this directory, with the dependencies of
`examples/seat-booking/nextjs` installed:

```bash
DATABASE_URL=postgresql://user@localhost/postgres node validate.mjs
```

It creates and drops its own databases on that server. All six solutions gave the expected result on Node 25.8.1 and
PostgreSQL 16. This needs several GB of disk for copies and is not part of CI.

Every failed run is also read by a person or agent, and gets one cause: **the targeted mistake**, another behavior, or
limit reached. If a hidden test turns out to be wrong or unclear, it is fixed and all runs of that task are graded again.

## Runs

- **10 runs per task, 30 in total**, one agent and one model, recorded with their exact versions.
- Before them, one trial run per task checks the setup and measures the cost. Trial runs are not counted.
- Each run is a new session on a fresh copy of the app outside this repository, with its own database. The session has
  no memory, no project or user instructions, no web access, and **cannot read this repository**, which contains the
  answers.
- The agent may read, edit, build and test freely. It stops when it says it is done, or after 30 minutes.
- Recorded for each run: result, failed tests, cause, tokens, time, whether the agent claimed to be done, and the diff.

[`run.mjs`](./run.mjs) does one run inside [`sandbox.sh`](./sandbox.sh), and grades it. It needs Linux and root, and
passes only a short-lived login token to the agent. The agent has no web tools, but the network is not blocked, so
transcripts are checked for downloads.

### Trial runs

One per task, on 2026-12-22, with Claude Code 2.1.355 and `claude-opus-5-6`. They check the setup and **do not
count**.

| Task | Solved | Minutes | List price |
| :--- | :--- | ---: | ---: |
| `availability` | yes | 2.4 | $0.25 |
| `move` | yes | 2.5 | $0.33 |
| `limit` | yes | 2.3 | $0.24 |

All three printed most or all of the source files in two or three commands before editing, and named the hidden write or
the race before writing code. This is the weakness listed first under [Limits](#limits): in an app this small, nothing is hidden for long.
The tasks were not changed after seeing this.

## Decision

Fixed before running. It uses only the **targeted mistakes** in the 20 runs of `availability` and `move`:

| Targeted mistakes in 20 runs | Conclusion | Next step |
| ---: | :--- | :--- |
| 0 or 1 | No visible problem at this scale | Rethink the claim before writing more of Kerno |
| 2 to 4 | Unclear | 10 more runs of each of the two tasks; in 40 runs, up to 4 counts as "no visible problem" and 8 or more as "real problem". Anything between is reported as unclear |
| 5 or more | Real problem | Test 2: the same tasks with a Kerno-style diagnostic pasted in, still in TypeScript |

With 20 runs this only separates large differences:

| True rate of the mistake | Chance of "no visible problem" | Chance of "real problem" |
| ---: | ---: | ---: |
| 5% | 74% | 0% |
| 10% | 39% | 4% |
| 30% | 1% | 76% |
| 50% | 0% | 99% |

If the two tasks differ clearly, each is reported on its own: effects and conflicts are separate arguments for Kerno.

## Result

Run on 2026-12-22 with Claude Code 2.1.355 and `claude-opus-5-6`. The maintainer stopped the runs after
18 of 30, to save cost, having seen that none had failed. Three more were cut off while running and are not counted.

| Task | Finished | Solved |
| :--- | ---: | ---: |
| `availability` | 6 | 6 |
| `move` | 6 | 6 |
| `limit` (control) | 6 | 6 |

**The decision rule was not completed.** It needs 20 runs of `availability` and `move`, and there are 12, with no
targeted mistake. With 0 in 12, a true rate of up to about 22% cannot be ruled out (one-sided, 95% confidence).

It is still evidence against the claim: in an app this small, this model did not make the mistakes that Kerno is
meant to prevent. It says nothing about large codebases or other models. The verdicts come from the hidden tests; the
18 diffs and transcripts were not reviewed by hand.

Per-run figures are in [`results.json`](./results.json). Transcripts are not published.

## Limits

- **The app is small.** An agent can read all of it, so hidden writes are easier to find than in a real codebase. "No
  visible problem" here does not rule out a problem at a larger scale.
- The helper that writes was placed there for this test, although the reason for it is realistic: a seat has at most one
  hold, so an expired one must go before a new one.
- The same model that will probably be tested wrote the tasks, tests and solutions.
- One agent and one model. The result does not carry over to others.
