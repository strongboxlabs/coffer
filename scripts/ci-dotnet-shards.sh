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
# After the shards, what the run cost, each between its own markers and none able
# to fail the job:
#   CLASS TIMINGS    seconds per test class, from the shards' trx files: what the
#                    rebalance packs (rebalance-shards.sh reads this block by name)
#   SLOWEST TESTS    the 50 slowest test cases, from the same trx files
#   HOST TIMINGS     per Api.Tests shard, the test hosts it booted, the first requests
#                    they served and the factories it disposed, and the seconds each
#                    took in all, one line from each shard's log
#   GUEST RESOURCES  nproc and memory at the start and end of the shards, and a
#                    summary of vmstat sampled every 5 s while they ran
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
    dotnet test tests/Importer.Moneydance.Tests/Importer.Moneydance.Tests.csproj \
        --configuration Release --no-build --filter "$IMPORTER_FILTER" \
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

launch trx_a     api_shard "$SHARD_FILTER_trx_a" trx_a
launch trx_b     api_shard "$SHARD_FILTER_trx_b" trx_b
launch trx_c     api_shard "$SHARD_FILTER_trx_c" trx_c
launch feeds     api_shard "$SHARD_FILTER_feeds" feeds
launch accounts  api_shard "$SHARD_FILTER_accounts" accounts
launch backup    api_shard "$SHARD_FILTER_backup" backup
launch ingest    api_shard "$SHARD_FILTER_ingest" ingest
launch rest      api_shard "$SHARD_FILTER_rest" rest
# A DIFFERENT PROJECT (Importer.Moneydance.Tests), not part of the Api.Tests
# partition — check-shard-coverage.sh does not see it, so it must never be
# folded away on the assumption that coverage proved it redundant.
launch importer  importer_shard
failures=()
for name in "${!PID[@]}"; do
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
for name in trx_a trx_b trx_c feeds accounts backup ingest rest; do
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
if [[ "${#failures[@]}" -eq 0 ]]; then
    echo "ALL SHARDS OK"
    exit 0
fi
echo "SHARDS FAILED: ${failures[*]}"
exit 1
