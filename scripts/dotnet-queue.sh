#!/usr/bin/env bash
# =============================================================================
# dotnet-queue.sh — the QUEUE topology of the .NET test run. Sourced; not executable.
# =============================================================================
#
# Sourced by scripts/ci-dotnet-shards.sh (--queue) and by a local full-suite gate, so
# the two start workers the same way. The static topology (one fixed list of
# classes per shard, scripts/dotnet-shard-filters.sh) is untouched and stays the
# rollback: it is what runs when --queue is not passed.
#
# HOW IT WORKS. Every worker is the same `dotnet test --no-build` process over the
# whole Api.Tests partition (QUEUE_FILTER: everything but Integration.Stress). The test
# assembly's xunit hook (tests/Api.Tests/Integration/Infra/ClassClaimQueue.cs and
# QueueTestFramework.cs) is inert unless COFFER_TEST_QUEUE_DIR is set. When it is, each
# worker claims a test class by creating <queue>/<class>.claim (exactly one creator
# wins), runs the classes it won, and writes <class>.done. Workers therefore take the
# next class as they finish, and the run costs the total divided by the workers plus
# the last class, rather than the slowest of eight fixed lists.
#
# THE CONTRACT with the hook (keep both sides in step):
#   COFFER_TEST_QUEUE_DIR  an existing directory made for THIS run
#   COFFER_TEST_WORKER_ID  required, unique per worker (w1..wN)
#   COFFER_TEST_RUN_ID     required, equal to the content of <queue>/run-id, which this
#                          file writes before any worker starts: a reused directory
#                          (every class already claimed) is refused, not run as empty
#   <queue>/order.txt      longest class first, from the assignment's seconds; a class
#                          with no line there is unlisted and runs FIRST
#
# WHICH STATIC SHARDS FOLD INTO THE QUEUE. All eight Api.Tests shards (trx_a, trx_b,
# trx_c, feeds, accounts, backup, ingest, rest): together they are exactly the
# Api.Tests partition minus Stress, which is QUEUE_FILTER, and none of them needs a
# process of its own: the one reason for separate processes, the restore-staging
# singleton, is met by a staging directory per worker. The importer stays a separate
# static process: it is a different PROJECT (a worker runs Api.Tests only) and the
# claim hook lives in Api.Tests. The public mirror's workflow stays static.
#
# Needs: QUEUE_FILTER (scripts/dotnet-shard-filters.sh, sourced first), $repo_root.
# =============================================================================

QUEUE_WORKER_COUNT=8
QUEUE_WORKER_NAMES=''
for ((_q_i = 1; _q_i <= QUEUE_WORKER_COUNT; _q_i++)); do
    QUEUE_WORKER_NAMES+="${QUEUE_WORKER_NAMES:+ }w$_q_i"
done
unset _q_i

# queue_prepare <parent-dir>
#   Makes a FRESH queue directory under <parent-dir>, asserts it is empty, writes run-id
#   and order.txt. Sets QUEUE_DIR and QUEUE_RUN_ID. Returns 2 on any setup problem.
queue_prepare() {
    local parent="$1" assignment="$repo_root/scripts/dotnet-shard-assignment.tsv"
    QUEUE_DIR="$(mktemp -d "$parent/queue.XXXXXX")" || { echo "dotnet-queue: cannot create a queue directory under $parent" >&2; return 2; }
    if [[ -n "$(ls -A "$QUEUE_DIR")" ]]; then
        echo "dotnet-queue: $QUEUE_DIR is not empty; refusing to reuse a queue directory" >&2
        return 2
    fi
    QUEUE_RUN_ID="$(date +%s)-$$-${RANDOM}${RANDOM}"
    printf '%s\n' "$QUEUE_RUN_ID" >"$QUEUE_DIR/run-id" || return 2
    [[ -s "$assignment" ]] || { echo "dotnet-queue: missing or empty $assignment" >&2; return 2; }
    # Longest first, ties by class name so the order is the same on every machine. The
    # assignment's shard column is a hint at most here: only the seconds are used.
    LC_ALL=C awk -F'\t' '$1 != "" && $1 !~ /^#/ && $3 != "" { printf "%s\t%s\n", $2, $3 }' "$assignment" \
        | LC_ALL=C sort -t$'\t' -k1,1nr -k2,2 | cut -f2 >"$QUEUE_DIR/order.txt" || return 2
    [[ -s "$QUEUE_DIR/order.txt" ]] || { echo "dotnet-queue: order.txt came out empty" >&2; return 2; }
    export QUEUE_DIR QUEUE_RUN_ID
}

# queue_worker <worker-id> <logdir> <filter>
#   One worker: the static shard's process (own restore staging directory, own trx) with
#   the queue environment. A worker that finishes having claimed nothing is fine.
queue_worker() {
    local id="$1" logdir="$2" filter="$3"
    # DOTNET_JITMinOpts: the same setting the static shards run with (see api_shard in
    # scripts/ci-dotnet-shards.sh). Every caller gets it, a local full-suite gate
    # included: parity with CI, a deliberate choice (ADR-0128 D9), not an accident of sharing
    # this function.
    DOTNET_JITMinOpts=1 \
    COFFER_TEST_QUEUE_DIR="$QUEUE_DIR" \
    COFFER_TEST_WORKER_ID="$id" \
    COFFER_TEST_RUN_ID="$QUEUE_RUN_ID" \
    COFFER_RESTORE_STAGING_DIR="$logdir/staging-$id" \
    dotnet test "$repo_root/tests/Api.Tests/Api.Tests.csproj" --configuration Release --no-build \
        --filter "$filter" --logger "console;verbosity=minimal" \
        --results-directory "$logdir" --logger "trx;LogFileName=$id.trx"
}

# queue_reconcile <logdir>
#   Proves the workers together ran every discovered class exactly once. Prints its own
#   verdict line (QUEUE RECONCILIATION OK / FAILED: <reason>); returns its exit code.
queue_reconcile() {
    local logdir="$1" trx=() assignment=(--assignment "$repo_root/scripts/dotnet-shard-assignment.tsv")
    # A seam run is narrowed on purpose, so the assignment's classes are not all discovered.
    [[ -z "${COFFER_CI_QUEUE_EXTRA_FILTER:-}" ]] || assignment=()
    shopt -s nullglob
    trx=("$logdir"/w*.trx)
    shopt -u nullglob
    bash "$repo_root/scripts/dotnet-queue-reconcile.sh" --expect-workers "$QUEUE_WORKER_NAMES" \
        "${assignment[@]}" "$QUEUE_DIR" "$QUEUE_RUN_ID" "${trx[@]}"
}
