# 0128 — The test class queue: the .NET suite's workers take classes as they finish

* Status: Accepted (builds on the sharding in [engineering standards §9.1](../engineering-standards.md#91-sharding-build-once-and-dont-assume-a-matrix-helps); the static shards stay as the rollback)
* Date: 2026-12-15

## Context

The `Api.Tests` suite runs as eight parallel processes in one job, each with its own
Postgres container. Which process runs which class is fixed ahead of time, in
`scripts/dotnet-shard-assignment.tsv`, packed from measured seconds. A fixed partition has
two costs:

- **It goes stale.** A class's cost changes when its tests change, and a class's line in the
  assignment starts as an estimate that only a later measurement replaces. The job takes as
  long as its slowest shard, so keeping the estimates and the measurements close is
  recurring maintenance.
- **Its balance is only as good as the estimate.** A shard that is slower than predicted
  on one run (a noisy machine, a class that got costlier) sets the whole job's length, with
  seven processes idle.

The alternative is dynamic: each process takes the next unclaimed class when it is free.
The job then costs about the total divided by the workers plus the last class, whatever the
estimates say. The cost is that the partition is no longer a list that can be proved total
by reading a filter: coverage has to be proved from what ran.

## Decision

### D1 — Workers claim a class by creating a file

Every worker is the same `dotnet test --no-build` process over the whole `Api.Tests`
partition (`QUEUE_FILTER`: everything but `Integration.Stress`). An xunit test framework
hook in the test assembly (`tests/Api.Tests/Integration/Infra/ClassClaimQueue.cs` and
`QueueTestFramework.cs`) wraps the run of test classes:

- A worker claims a class by creating `<queue>/<class>.claim` with `FileMode.CreateNew`.
  Exactly one creator wins; every other worker skips the class. The claim holds the worker,
  process id, run id and a UTC time.
- When a class has run to its end, and the run was not cancelled, the worker writes
  `<class>.done` with the number of results and the number that failed. A class cut short
  leaves a claim and no marker.
- At start each worker writes `discovered-<worker>`: the classes it found, with each one's
  case count. The file is created with `CreateNew`, so a second writer fails instead of
  merging.
- A queue file that cannot be written or read fails the run: the error is reported as a
  test-collection cleanup failure after the fixtures are disposed (so their own end-of-run
  checks still happen), and the process exits non-zero. Only losing the race for a claim
  means "skip"; a failure after winning it does not. Two discovered classes whose names
  differ only by case are refused, since claim file names would collide on a
  case-insensitive file system.
- A failure before any class runs (the discovery file, a case collision) is also written to
  `error-<worker>`, which the job prints and the reconciliation reports: a worker's own log
  shows such a crash without its message.
- A worker whose collection fixture failed to start claims nothing from that collection. Each
  class in it would fail at once, so the broken worker would drain the shared queue of them
  in moments and hide the real results. The classes stay for the workers whose fixture
  started, and the fixture's failure fails the run through the collection's cleanup.
- The hook is inert unless `COFFER_TEST_QUEUE_DIR` is set: a developer's `dotnet test`, the
  static shards and the public mirror's CI run exactly as before.

### D2 — The assignment's seconds are an order hint, not a partition

`scripts/dotnet-queue.sh` writes `<queue>/order.txt`: the classes in the assignment,
longest first (ties by name). A worker takes the first class it can claim in that order, so
the long classes start first and the short ones fill the tail. A class with no line there
is unlisted and runs first, ahead of the listed ones. Unlisted classes occur only while
`ShardAssignmentTests` is red (D6), and for them an unmeasured class is more likely a long
one than a short one, so starting it early costs nothing and starting it late would cost the
tail. A class that is placed but not yet measured runs at its placement estimate until a
later measurement replaces it. The order is a hint only; a wrong or missing order costs time
and never coverage.

### D3 — The run is reconciled, and reconciliation fails closed

A green exit from every worker no longer says the suite ran: a worker that dies mid-class,
a queue directory left over from an earlier run, or a class nobody claimed can all end in
exit 0 everywhere. `scripts/dotnet-queue-reconcile.sh` therefore reads what the workers
left and fails the job when any of these holds:

- a discovered class has no claim, or a claim has no `.done` (naming the worker); or a
  claim or `.done` exists for a class that was not discovered, or a `.done` has no claim;
- an expected worker wrote no discovered file, the discovered files disagree, a class the
  assignment lists was not discovered, or fewer classes were discovered than a floor (400,
  `COFFER_QUEUE_MIN_CLASSES`, a backstop for the case where there is no assignment to
  compare with), so a scan that found nothing cannot pass;
- a worker left an `error-<worker>` file (it failed before running anything);
- a result in a worker's trx file belongs to an undiscovered class, one class has results in
  two trx files (it ran twice), a class's trx result count differs from its `.done` total,
  or the trx files hold no result at all;
- the queue's run id, or a claim's, is not this run's (D4).

It does not compare trx counts with the discovered case counts: a theory's rows are expanded
when the tests run, so the two legitimately differ. A worker that ran no class is fine when
the totals reconcile. The script sorts and compares in one collation (`LC_ALL=C`), so the
caller's locale cannot put its lists out of step. The job's verdict is `ALL SHARDS OK` only
when every process and the reconciliation pass; `QUEUE RECONCILIATION FAILED: <reason>`
otherwise.

`QUEUE_FILTER` is defined beside the shard filters, and a coverage check proves it selects
exactly the tests the shards select together, so the two topologies cover the same set.

### D4 — A run id blocks a reused directory

The orchestrator makes a fresh, empty queue directory, and writes a run id to
`<queue>/run-id`. Each worker needs `COFFER_TEST_RUN_ID` equal to that file, and
`COFFER_TEST_WORKER_ID` non-blank; a missing directory, a missing or different run id and a
blank worker id each fail at startup, loudly. Without this, a directory left over from an
earlier run has every class already claimed, so every worker would skip everything and exit
0 having run no test.

### D5 — Eight workers (decided by the owner, 2026-12-15)

Eight `Api.Tests` workers, `w1` to `w8`, one per static shard they replace. Each worker has
its own restore staging directory, which is the one reason the static shards were separate
processes.

### D6 — An unplaced class still fails `ShardAssignmentTests` (decided by the owner, 2026-12-15)

The assignment still needs a line for every class, and `ShardAssignmentTests` still fails a
class without one. In queue mode that line supplies the class's seconds for D2, and the
static topology (the rollback, the public mirror) still needs the shard column. The
workflow is unchanged: the shard rebalance places a new class at an estimate in the change
that adds it, and later writes its measured seconds from a green run.

### D7 — A local full-suite gate runs the queue too (decided by the owner, 2026-12-15)

The `Api.Tests` stage of the local full-suite gate runs the same worker and reconciliation
functions as CI (`scripts/dotnet-queue.sh`), so what is run before a push is what CI runs.

### D8 — A crashed worker fails the job; nothing is requeued or retried (decided by the owner, 2026-12-15)

A claimed class with no `.done` fails the reconciliation and so the job. A claim is not
released or handed to another worker, and a failed worker is not restarted. A requeue would
make a crash invisible, and a class that kills its worker once is a defect to see, not to
absorb. The failed worker's whole log is printed.

### D9 — Calls settled by Claude, listed for override (2026-12-15)

- **Unlisted classes run first** (D2).
- **The importer project stays a separate static process, a ninth beside the eight workers**
  (D5): it is a different project, and the hook lives in `Api.Tests`.
- **The local gate's per-shard `Api.Tests` stages are replaced by one queue stage**, and its
  run narrowed to the classes a change touched keeps using the static shard filters: a
  narrowed run has no class list to queue, and the filters are already built for it (D7).
- **Reconciliation keys on class presence and on the `.done` totals**, compared with each
  class's trx results; it does not use discovered case counts (D3).
- **A worker that claims nothing is not an error**, and a worker whose `ApiCollection`
  classes were all claimed elsewhere still boots its fixture container before finding that
  out (a few seconds of wasted work, not wrong results).
- **Every worker runs with `DOTNET_JITMinOpts=1`**, as the static shards do in CI, the local
  gate's workers included. The local gate's earlier shards ran without it; the queue workers
  share one launch function with CI so that a slow test is slow in both places.
- **The job keeps its name** (`.NET test (build once + parallel shards)`): the rebalance
  script finds the job by its `.NET` prefix, and nothing needs the name to change.
- **`COFFER_CI_QUEUE_EXTRA_FILTER`**, a test seam for `--queue` only, narrows the workers
  and the importer so the real launch path can be exercised on a few classes. A run with it
  prints `SEAM RUN OK ... NOT a full run`, never `ALL SHARDS OK`, lowers the class floor and
  skips the assignment comparison. The CI script refuses it, and a floor override, under
  GitHub Actions.

### D10 — Rollback, and what stays static (decided by the owner, 2026-12-15)

Rollback is one line: drop `--queue` from the `scripts/ci-dotnet-shards.sh` call in
`.github/workflows/ci.yml`. The static shards are kept working for that: the filters, the
assignment's shard column, the shard coverage check and `ShardAssignmentTests` are all
still maintained. The public mirror's workflow stays static (`--shard <name>`, one per
runner): its runners are separate machines, so there is no shared directory to queue on and
nothing to gain from claiming.

## What is not proved

The first full CI run on Linux settled the first two of these (condition met), and the
`qdrill` stage of `preflight.sh` settled the crash (condition met) and most of the race; one
part of the race is still not shown (recorded in the backlog):

- **Linux and the CI machine's own build: settled by the first full CI run (condition
  met).** Path handling, file-creation semantics and the trx class naming for unusual
  classes (nested, generic) held there, and the reconciliation passed. It fails closed on a
  trx class name that is not a discovered class, so a naming mismatch would have shown as a
  failed run, not a silent pass.
- **The full suite completing on eight workers, and eight Postgres containers fitting the
  machine: settled by the first full CI run (condition met).** The static topology ran the
  same nine processes (eight `Api.Tests` shards and the importer) on it, so the count is
  unchanged; the workers stayed busy until the tail. The job's wall time against the static
  shards was then measured back to back on the same machine and is no different beyond the
  run-to-run noise (see Consequences).
- **A worker crash on the real launch path: settled by `preflight.sh --only qdrill`
  (condition met).** It kills one real worker, tree and all, while it holds a class, and the
  reconciliation fails closed naming the worker and the class. The drill itself was shown to
  fail when the reconciliation's no-`.done` check is removed.
- **A simultaneous race on one claim between processes: mostly settled by the same drill.**
  Threads race the same `CreateNew` call in unit tests, and in the drill eight real processes
  started together claimed and ran every class exactly once, in each of three rounds, with the
  work shared. **Not shown:** two processes reaching one claim at the same instant, since the
  processes reach their first claim at different moments. The reconciliation fails closed on a
  class that ran twice, so a duplicate would not pass unnoticed.

## Consequences

- The job's length no longer follows the slowest of eight fixed lists; it follows the total
  and the last class. A stale assignment costs less, and a newly added class is claimed like
  any other.
- The assignment is read for its seconds in CI and for its shard column only by the rollback
  and the public mirror. The static partition's balance is therefore a hint in queue mode,
  and a drift report from the rebalance does not mean the queue run is unbalanced. The
  rollback and the public mirror still depend on that partition, so such a report still
  calls for a full rebalance in the change that gets it.
- Coverage is proved from what ran, so a change that breaks the hook, the contract or the
  reconciliation shows as a red job rather than a green one that ran less.
- The queue is not shown to be faster than the static shards. The first run's job was longer;
  a back-to-back repeat of two queue and two static runs on the same machine showed the
  first run's slowness was host noise, and the job time was the same to within the run-to-run
  spread. The machine is CPU-bound, so evening out the workers buys little; the
  measurements are in the closed-work log. The
  design's argument is robustness (a stale assignment no longer sets the job's length), not a
  measured gain.
- Two follow-ups remain in the backlog, both parked: the instant of a simultaneous claim race,
  and a lazy fixture so a worker with no `ApiCollection` class to run does not boot a
  container (no full run left a worker idle).
