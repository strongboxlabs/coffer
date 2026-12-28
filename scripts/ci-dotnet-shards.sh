#!/usr/bin/env bash
# =============================================================================
# ci-dotnet-shards.sh — build the solution ONCE, then run the .NET test suite as
# parallel sharded processes (each its own env-var space + its own
# Testcontainers Postgres), aggregate, and exit non-zero if any shard fails.
# =============================================================================
#
# Default mode suits ONE capable machine: a CI matrix would make the shards run
# sequentially there and each job would re-pay `dotnet build` (~90s per shard of
# redundant building). So: build once, then run the shards in parallel across the
# machine's cores.
#
# The partition is by test class and balanced by measured run time
# (scripts/dotnet-shard-assignment.tsv, written by the maintainer's rebalance script
# from the CLASS TIMINGS table this script prints). `rest` is the COMPLEMENT of the
# others, which is what makes the partition total: every Api.Tests test runs in
# exactly one shard, so adding a test class cannot silently leave tests unrun. Assumes a .NET SDK on PATH and the repo checked out.
#
# Two topologies. The default is the static partition above. With --queue the eight
# Api.Tests shards become eight workers (w1..w8) that claim test classes from a shared
# queue as they finish (scripts/dotnet-queue.sh; the claim hook is in tests/Api.Tests/
# Integration/Infra/), and scripts/dotnet-queue-reconcile.sh then proves every discovered
# class ran exactly once. The importer is a static process in both. Verdict lines, in
# either topology: ALL SHARDS OK (exit 0) · SHARDS FAILED: <names> (exit 1) · in queue
# mode also QUEUE RECONCILIATION FAILED: <reason> (exit 1), and, with the test seam
# COFFER_CI_QUEUE_EXTRA_FILTER set, SEAM RUN OK ... NOT a full run (exit 0). A setup
# problem exits 2. Dropping --queue from the caller is the whole rollback.
#
# After the shards, what the run cost, each between its own markers and none able
# to fail the job:
#   CLASS TIMINGS    seconds per test class, from the shards' or workers' trx files: what
#                    the rebalance packs (rebalance-shards.sh reads this block by name)
#   SLOWEST TESTS    the 50 slowest test cases, from the same trx files
#   HOST TIMINGS     per Api.Tests shard or queue worker, the test hosts it booted, the
#                    first requests they served and the factories it disposed, and the
#                    seconds each took in all, one line from each log
#   GUEST RESOURCES  nproc and memory at the start and end of the shards or workers, and
#                    a summary of vmstat sampled every 5 s while they ran
# =============================================================================
set -uo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

# --shard <name> runs exactly ONE shard and exits.
#
# For the opposite topology: several smaller machines, one shard each, run as a CI
# matrix. Duplicating the filter strings into a workflow to achieve that would
# guarantee drift the first time a namespace moves -- so a workflow passes a shard
# name and the filters stay defined here, once, for both modes.
SHARD=''
SHARD_NAMES='trx_a trx_b trx_c feeds accounts backup ingest rest importer'
if [[ "${1-}" == "--shard" ]]; then
    SHARD="${2:?--shard needs a name}"
    # Reject an unknown name loudly. Otherwise no shard matches, nothing runs, the
    # aggregation finds zero failures and the job reports success — a green build
    # that tested nothing, which is worse than a red one.
    [[ " $SHARD_NAMES " == *" $SHARD "* ]] \
        || { echo "ci-dotnet-shards: unknown shard '$SHARD' (have: $SHARD_NAMES)" >&2; exit 2; }
fi

# --queue: the Api.Tests shards are replaced by eight workers (w1..w8) that take test
# classes from a shared queue as they finish (scripts/dotnet-queue.sh), and the run is
# reconciled afterwards (scripts/dotnet-queue-reconcile.sh). The importer stays its own
# static process. Without --queue nothing here changes: the static shards below are the
# topology the public workflow runs and the rollback for this one.
QUEUE=0
if [[ "${1-}" == "--queue" ]]; then
    [[ $# -eq 1 ]] || { echo "ci-dotnet-shards: --queue takes no other argument" >&2; exit 2; }
    QUEUE=1
fi

# TEST SEAM, inert unless set, and only with --queue: an extra filter ANDed onto every
# worker's (and the importer's), so the real launch path can be exercised on a few classes.
# It narrows the run, so a run with it is never reported as a full one: the verdict line
# says so. COFFER_QUEUE_MIN_CLASSES (the reconciliation's floor) drops to 1 with it, unless
# set.
#
# Both are refused under GitHub Actions (GITHUB_ACTIONS=true): a runner environment, a
# workflow `env:` block or a repository variable that set either would turn a narrowed run
# into a green check.
EXTRA_FILTER="${COFFER_CI_QUEUE_EXTRA_FILTER:-}"
if [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
    if [[ -n "$EXTRA_FILTER" || -n "${COFFER_QUEUE_MIN_CLASSES:-}" ]]; then
        echo "ci-dotnet-shards: COFFER_CI_QUEUE_EXTRA_FILTER and COFFER_QUEUE_MIN_CLASSES narrow or loosen the run; refusing them under GitHub Actions" >&2
        exit 2
    fi
fi
if [[ -n "$EXTRA_FILTER" ]]; then
    [[ "$QUEUE" -eq 1 ]] || { echo "ci-dotnet-shards: COFFER_CI_QUEUE_EXTRA_FILTER is a test seam for --queue only" >&2; exit 2; }
    export COFFER_QUEUE_MIN_CLASSES="${COFFER_QUEUE_MIN_CLASSES:-1}"
    echo "==> TEST SEAM: COFFER_CI_QUEUE_EXTRA_FILTER is set. This is NOT a full run: $EXTRA_FILTER"
fi

logdir="$(mktemp -d)"
declare -A PID

# ---------------------------------------------------------------------------
# GUEST RESOURCES. What the machine had, and how busy it was, while the shards ran:
# nproc and `free -m` at the start and the end, and `vmstat 5` sampled in the
# background throughout, summarized at the end. A measurement only: nothing here
# can fail the job (every step tolerates a missing tool), and the sampler is
# stopped on every way out of this script.
# ---------------------------------------------------------------------------
sampler_pid=''
stop_sampler() {
    if [[ -n "$sampler_pid" ]]; then
        kill "$sampler_pid" 2>/dev/null || true
        wait "$sampler_pid" 2>/dev/null || true
        sampler_pid=''
    fi
}
trap stop_sampler EXIT

guest_snapshot() {
    echo "$1: nproc $(nproc 2>/dev/null || echo '?')"
    if command -v free >/dev/null 2>&1; then
        free -m 2>/dev/null | sed 's/^/  /' || true
    fi
}

start_sampler() {
    guest_snapshot start >"$logdir/guest-start.txt" 2>&1 || true
    command -v vmstat >/dev/null 2>&1 || return 0
    # Line-buffered where stdbuf exists, so a sample is in the file when it is taken.
    if command -v stdbuf >/dev/null 2>&1; then
        stdbuf -oL vmstat -n -S M 5 >"$logdir/vmstat.txt" 2>/dev/null &
    else
        vmstat -n -S M 5 >"$logdir/vmstat.txt" 2>/dev/null &
    fi
    sampler_pid=$!
}

# The vmstat columns by name, from its header. The first sample is the average since
# boot, not this run, so it is skipped.
summarize_vmstat() {
    awk -v nproc="$(nproc 2>/dev/null || echo '?')" '
        $1 == "r" { for (i = 1; i <= NF; i++) col[$i] = i; next }
        !("r" in col) || $1 !~ /^[0-9]+$/ { next }
        ++rows == 1 { next }
        {
            n++
            r = $(col["r"]) + 0; free = $(col["free"]) + 0
            if (n == 1 || free < minfree) minfree = free
            if (r > maxr) maxr = r
            # Swap: what is in use, and whether pages move. A page read back in (si) is a
            # wait the tests pay; swap that only fills (so) with free memory to spare is
            # idle pages, which costs nothing.
            swpd = ("swpd" in col) ? $(col["swpd"]) + 0 : 0
            si = ("si" in col) ? $(col["si"]) + 0 : 0
            so = ("so" in col) ? $(col["so"]) + 0 : 0
            if (swpd > maxswpd) maxswpd = swpd
            if (si > maxsi) maxsi = si
            if (so > maxso) maxso = so
            if (si > 0) nsi++
            if (so > 0) nso++
            split("us sy wa id", k, " ")
            for (j = 1; j <= 4; j++) {
                v = (k[j] in col) ? $(col[k[j]]) + 0 : 0
                sum[k[j]] += v
                if (n == 1 || v > max[k[j]]) max[k[j]] = v
            }
        }
        END {
            if (n == 0) { print "vmstat: no samples"; exit 0 }
            printf "vmstat: %d samples, 5 s apart\n", n
            printf "  free memory (MiB): min %d\n", minfree
            printf "  swap (MiB): in use max %d; swapped in max %d/s in %d samples, out max %d/s in %d samples\n",
                maxswpd, maxsi, nsi + 0, maxso, nso + 0
            printf "  run queue: max %d (nproc %s)\n", maxr, nproc
            printf "  cpu %%: us mean %.0f max %d, sy mean %.0f max %d, wa mean %.0f max %d, id mean %.0f max %d\n",
                sum["us"] / n, max["us"], sum["sy"] / n, max["sy"], sum["wa"] / n, max["wa"], sum["id"] / n, max["id"]
        }
    ' "$logdir/vmstat.txt"
}

launch() {
    local name="$1"; shift
    # Single-shard mode: run the one we were asked for in the FOREGROUND (so the
    # runner streams its output live) and exit with its status. Every other launch
    # call becomes a no-op, which is why the call sites below need no changes.
    if [[ -n "$SHARD" ]]; then
        [[ "$name" == "$SHARD" ]] || return 0
        echo "==> shard $name"
        "$@"
        exit $?
    fi
    ( s=$(date +%s); "$@"; rc=$?; echo "$(( $(date +%s) - s ))" > "$logdir/$name.time"; exit "$rc" ) \
        >"$logdir/$name.log" 2>&1 &
    PID[$name]=$!
}

# Restore staging is a filesystem SINGLETON keyed to the binary's location
# (src/Api/Backup/BootstrapRestoreStaging.cs), and every shard runs the same DLL
# out of one bin directory. Two shards that both touch it then race: one clears
# staging while the other is mid-restore. Give each its own directory — the app
# falls back to the production path when this is unset, which is everywhere
# except here.
api_shard() {
    # The trx is what the per-class timings below are read from; a shard's own
    # directory keeps one shard's results from overwriting another's.
    #
    # EXPERIMENT (one CI run, then kept or reverted): DOTNET_JITMinOpts=1 makes the
    # JIT compile every method of the test process without optimisation. A host's
    # boot is mostly JIT of request delegates, which are dynamic methods and so never
    # start in the quick tier: locally this cut boot_mean_ms from 965 to 286. Code
    # that runs hot is slower without optimisation (the full Demo seed went from
    # 20.4 s to 25.1 s), so it stays only if the job's wall time drops and nothing
    # new fails. Test processes only; production is never run this way.
    DOTNET_JITMinOpts=1 \
    COFFER_RESTORE_STAGING_DIR="$logdir/staging-${2:-shard}" \
    dotnet test tests/Api.Tests/Api.Tests.csproj --configuration Release --no-build \
        --filter "$1" --logger "console;verbosity=minimal" \
        --logger "trx;LogFileName=$logdir/${2:-shard}.trx"
}
importer_shard() {
    local filter="$IMPORTER_FILTER"
    [[ -z "$EXTRA_FILTER" ]] || filter="($filter)&($EXTRA_FILTER)"   # the test seam
    dotnet test tests/Importer.Moneydance.Tests/Importer.Moneydance.Tests.csproj \
        --configuration Release --no-build --filter "$filter" \
        --logger "console;verbosity=minimal"
}

wall_start=$(date +%s)

echo "==> dotnet build (Release) — shared by all shards"
if ! dotnet build Coffer.slnx --configuration Release -p:CofferDevAuth=true >"$logdir/build.log" 2>&1; then
    cat "$logdir/build.log"
    echo "BUILD FAILED"
    exit 1
fi

# Shard filters live in ONE file, sourced here and by the local pre-push gate. See
# scripts/dotnet-shard-filters.sh for the partition and the Stress carve-out.
filters="$repo_root/scripts/dotnet-shard-filters.sh"
if [[ ! -f "$filters" ]]; then
    echo "ci-dotnet-shards: missing $filters — cannot determine the shard" >&2
    echo "  partition, and running an arbitrary subset would report a green" >&2
    echo "  result for tests that never ran." >&2
    exit 2
fi
# shellcheck source=scripts/dotnet-shard-filters.sh
source "$filters"

# Only around the parallel shards: a single shard (--shard) exits inside its launch.
[[ -n "$SHARD" ]] || start_sampler

if [[ "$QUEUE" -eq 1 ]]; then
    queue_lib="$repo_root/scripts/dotnet-queue.sh"
    if [[ ! -f "$queue_lib" ]]; then
        echo "ci-dotnet-shards: missing $queue_lib — cannot start the queue workers" >&2
        exit 2
    fi
    # shellcheck source=scripts/dotnet-queue.sh
    source "$queue_lib"
    queue_prepare "$logdir" || { echo "ci-dotnet-shards: could not prepare the queue" >&2; exit 2; }
    worker_filter="$QUEUE_FILTER"
    [[ -z "$EXTRA_FILTER" ]] || worker_filter="($worker_filter)&($EXTRA_FILTER)"   # the test seam
    echo "==> queue mode: $QUEUE_WORKER_COUNT workers ($QUEUE_WORKER_NAMES), queue $QUEUE_DIR, run $QUEUE_RUN_ID"
    for worker in $QUEUE_WORKER_NAMES; do
        launch "$worker" queue_worker "$worker" "$logdir" "$worker_filter"
    done
else
    launch trx_a     api_shard "$SHARD_FILTER_trx_a" trx_a
    launch trx_b     api_shard "$SHARD_FILTER_trx_b" trx_b
    launch trx_c     api_shard "$SHARD_FILTER_trx_c" trx_c
    launch feeds     api_shard "$SHARD_FILTER_feeds" feeds
    launch accounts  api_shard "$SHARD_FILTER_accounts" accounts
    launch backup    api_shard "$SHARD_FILTER_backup" backup
    launch ingest    api_shard "$SHARD_FILTER_ingest" ingest
    launch rest      api_shard "$SHARD_FILTER_rest" rest
fi
# A DIFFERENT PROJECT (Importer.Moneydance.Tests), not part of the Api.Tests
# partition — check-shard-coverage.sh does not see it, so it must never be
# folded away on the assumption that coverage proved it redundant.
launch importer  importer_shard
failures=()
wait_names=("${!PID[@]}")
# Queue mode names the workers in a fixed order, so the lines and the failed logs below do
# not depend on how the shell orders an array's keys.
[[ "$QUEUE" -ne 1 ]] || mapfile -t wait_names < <(printf '%s\n' "${wait_names[@]}" | sort -V)
for name in "${wait_names[@]}"; do
    if wait "${PID[$name]}"; then
        printf '  %-10s ok    (%ss)\n' "$name" "$(cat "$logdir/$name.time" 2>/dev/null || echo '?')"
    else
        printf '  %-10s FAIL  (%ss)\n' "$name" "$(cat "$logdir/$name.time" 2>/dev/null || echo '?')"
        failures+=("$name")
    fi
done
stop_sampler
guest_snapshot end >"$logdir/guest-end.txt" 2>&1 || true

for name in "${failures[@]}"; do
    echo "================ $name.log ================"
    cat "$logdir/$name.log" 2>/dev/null || true
done
# A worker that failed before running anything (discovery) leaves the cause in
# <queue>/error-<worker>; its log says only that it crashed.
if [[ "$QUEUE" -eq 1 ]]; then
    shopt -s nullglob
    for f in "$QUEUE_DIR"/error-*; do
        echo "================ ${f##*/} ================"
        cat "$f" 2>/dev/null || true
    done
    shopt -u nullglob
fi

# Queue mode: did the workers together run every discovered class exactly once? A worker's
# exit code cannot say (a crash mid-class, a reused queue directory, an unclaimed class all
# end in exit 0 from every process), so this is its own check, and a failure is a failed job.
# Its verdict is held to the end, after the reports.
reconcile_rc=0
if [[ "$QUEUE" -eq 1 ]]; then
    echo
    echo "==== QUEUE RECONCILIATION ===="
    queue_reconcile "$logdir" >"$logdir/reconcile.out" 2>&1 || reconcile_rc=$?
    cat "$logdir/reconcile.out"
    # The classes with a failing test, sorted by name whichever worker ran them.
    failed_classes="$(grep -lE '^failed=[1-9]' "$QUEUE_DIR"/*.done 2>/dev/null | sed 's|.*/||; s|\.done$||' | LC_ALL=C sort)" || true
    if [[ -n "$failed_classes" ]]; then
        echo "failing classes:"
        printf '%s\n' "$failed_classes" | sed 's/^/  /'
    fi
    echo "==== END QUEUE RECONCILIATION ===="
fi

# What each test class cost, from this run: the figures the shard partition is
# balanced from (scripts/dotnet-shard-filters.sh). Read from the logs by whoever
# refreshes scripts/test-class-timings.tsv, and the slowest classes go to the job
# summary. Never fails the run: a report that could not be written is not a test
# failure.
shopt -s nullglob
trx_files=("$logdir"/*.trx)
shopt -u nullglob
if [[ "${#trx_files[@]}" -gt 0 ]]; then
    if timings="$(bash "$repo_root/scripts/test-class-timings.sh" "${trx_files[@]}")"; then
        echo
        echo "==== CLASS TIMINGS (seconds, class) ===="
        printf '%s\n' "$timings"
        echo "==== END CLASS TIMINGS ===="
        if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
            {
                echo "### Slowest test classes"
                echo
                echo "| seconds | class |"
                echo "|---:|---|"
                printf '%s\n' "$timings" | awk -F'\t' 'NR <= 25 { printf "| %s | %s |\n", $1, $2 }'
            } >>"$GITHUB_STEP_SUMMARY"
        fi
    else
        echo "class timings: none read from the trx files (not a test failure)"
    fi
    # The test cases the class figures are sums of: which cases a slow class's time is in.
    if slowest="$(bash "$repo_root/scripts/test-class-timings.sh" --tests 50 "${trx_files[@]}")"; then
        if [[ "$QUEUE" -eq 1 ]]; then
            # Which worker ran a class is arbitrary, so the shard column says "queue" and
            # equal times are ordered by test name: the list is the same however the
            # classes were dealt. (The 50 are cut before this; a tie at the cut can differ.)
            slowest="$(printf '%s\n' "$slowest" | awk -F'\t' -v OFS='\t' '{ $2 = "queue"; print }' \
                | LC_ALL=C sort -t$'\t' -k1,1nr -k3,3)"
        fi
        echo
        echo "==== SLOWEST TESTS (seconds, shard, test) ===="
        printf '%s\n' "$slowest"
        echo "==== END SLOWEST TESTS ===="
    else
        echo "slowest tests: none read from the trx files (not a test failure)"
    fi
fi

# What each shard's test hosts cost: one line per Api.Tests process, written by its
# fixture at the end of its run (HostTimings in tests/Api.Tests/Integration/Infra/
# ApiFactory.cs). Only this line is read from a shard's log; the logs themselves are
# printed above for failed shards only. Never fails the run.
echo
echo "==== HOST TIMINGS (shard: hosts booted, build-to-started seconds; first requests, seconds; factories disposed, seconds) ===="
host_names='trx_a trx_b trx_c feeds accounts backup ingest rest'
[[ "$QUEUE" -ne 1 ]] || host_names="$QUEUE_WORKER_NAMES"
for name in $host_names; do
    [[ -f "$logdir/$name.log" ]] || continue
    host_line="$(grep -F 'HOST TIMINGS:' "$logdir/$name.log" | sed -n '$p')" || true
    if [[ -n "$host_line" ]]; then
        # One line, its three groups apart: boots, first requests, disposes.
        fields="${host_line#*HOST TIMINGS: }"
        fields="${fields/ first_requests=/  |  first_requests=}"
        fields="${fields/ disposes=/  |  disposes=}"
        printf '  %-10s %s\n' "$name" "$fields"
    else
        printf '  %-10s %s\n' "$name" "(no line: no host in this process, or it did not finish)"
    fi
done
echo "==== END HOST TIMINGS ===="

echo
echo "==== GUEST RESOURCES ===="
cat "$logdir/guest-start.txt" "$logdir/guest-end.txt" 2>/dev/null || true
if [[ -s "$logdir/vmstat.txt" ]]; then
    summarize_vmstat || echo "vmstat: no summary (not a test failure)"
else
    echo "vmstat: not sampled (no vmstat on this machine, or it did not start)"
fi
echo "==== END GUEST RESOURCES ===="

echo
echo "dotnet shards wall-clock: $(( $(date +%s) - wall_start ))s"
if [[ "${#failures[@]}" -gt 0 ]]; then
    echo "SHARDS FAILED: ${failures[*]}"
    exit 1
fi
if [[ "$reconcile_rc" -ne 0 ]]; then
    # The reconciliation's own verdict line is its last line; usage errors (exit 2) have none.
    verdict="$(sed -n '$p' "$logdir/reconcile.out")"
    [[ "$verdict" == "QUEUE RECONCILIATION FAILED:"* ]] \
        || verdict="QUEUE RECONCILIATION FAILED: the reconciliation exited $reconcile_rc ($verdict)"
    echo "$verdict"
    exit 1
fi
if [[ -n "$EXTRA_FILTER" ]]; then
    # Never the line the CI reads as a full pass.
    echo "SEAM RUN OK -- narrowed by COFFER_CI_QUEUE_EXTRA_FILTER, NOT a full run"
    exit 0
fi
echo "ALL SHARDS OK"
exit 0
