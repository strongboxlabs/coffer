#!/usr/bin/env bash
# =============================================================================
# dotnet-queue-reconcile.sh — prove the queue workers ran every class exactly once.
# =============================================================================
#
# The queue topology (scripts/dotnet-queue.sh) has no fixed list of classes per
# process, so a green exit code from every worker no longer says that the whole suite
# ran: a worker that crashed mid-class, a directory left from an earlier run, or a
# class nobody claimed could all end in exit 0 from every process. This reads what the
# workers left behind and fails closed.
#
# Usage:  dotnet-queue-reconcile.sh [--expect-workers "w1 w2 ..."] [--assignment <tsv>] <queue-dir> <run-id> <trx-file>...
#
# Inputs: the queue directory (discovered-<worker>, <class>.claim, <class>.done, run-id)
#         and each worker's trx file. The contract is in scripts/dotnet-queue.sh.
#
# FAILS (exit 1, each problem listed, then one QUEUE RECONCILIATION FAILED line) when:
#   - the queue's run-id file, or a claim's run, is not <run-id>
#   - an expected worker wrote no discovered-<worker> file, or no discovered file exists
#   - two discovered-* files differ (workers saw different test sets)
#   - fewer classes were discovered than the floor (COFFER_QUEUE_MIN_CLASSES, default 400),
#     or, with --assignment <tsv>, a class the assignment lists was not discovered
#   - a worker left an error-<worker> file (its fixture failed, or it failed before running
#     anything); these are listed first and named first on the FAILED line
#   - a discovered class has no claim; or a claim but no .done (the worker named in the
#     claim crashed, or was cut short, mid-class)
#   - a .done or a claim exists for a class that was not discovered, or a .done has no claim
#   - a trx result belongs to a class that was not discovered, or one class has results
#     in two trx files (it ran twice)
#   - a class's result count in the trx differs from the total in its .done
#   - the trx files hold no result at all
# It does NOT compare trx counts with the discovered case counts: a theory's rows are
# expanded when the tests run, so the two legitimately differ. A worker that ran no
# class at all is fine when the totals reconcile.
#
# Exit: 0 reconciled · 1 not reconciled · 2 bad usage
# =============================================================================
set -uo pipefail
# One collation for every sort, comm, uniq and awk below: comm needs its inputs in the order
# it compares in, and a locale that ignores case and punctuation would disagree with the
# byte order the lists are sorted in.
export LC_ALL=C

expect_workers=''
assignment=''
while [[ "${1-}" == --* ]]; do
    case "$1" in
        --expect-workers) expect_workers="${2-}" ;;
        --assignment) assignment="${2-}" ;;
        *) echo "dotnet-queue-reconcile: unknown option '$1'" >&2; exit 2 ;;
    esac
    shift 2 || { echo "dotnet-queue-reconcile: $1 needs a value" >&2; exit 2; }
done
if [[ $# -lt 2 ]]; then
    echo "usage: dotnet-queue-reconcile.sh [--expect-workers \"w1 w2 ...\"] [--assignment <tsv>] <queue-dir> <run-id> <trx-file>..." >&2
    exit 2
fi
[[ -z "$assignment" || -f "$assignment" ]] || { echo "dotnet-queue-reconcile: no assignment file '$assignment'" >&2; exit 2; }
queue="$1" run_id="$2"
shift 2
trx_files=("$@")
[[ -d "$queue" ]] || { echo "dotnet-queue-reconcile: no queue directory '$queue'" >&2; exit 2; }
[[ -n "$run_id" ]] || { echo "dotnet-queue-reconcile: the run id is blank" >&2; exit 2; }
min_classes="${COFFER_QUEUE_MIN_CLASSES:-400}"
[[ "$min_classes" =~ ^[0-9]+$ ]] || { echo "dotnet-queue-reconcile: COFFER_QUEUE_MIN_CLASSES is not a number" >&2; exit 2; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
problems="$work/problems.txt"
: >"$problems"
problem() { printf '%s\n' "$1" >>"$problems"; }

# --- the run id ---------------------------------------------------------------
if [[ ! -f "$queue/run-id" ]]; then
    problem "the queue has no run-id file"
elif [[ "$(tr -d '\r\n' <"$queue/run-id")" != "$run_id" ]]; then
    problem "the queue's run-id file does not hold this run's id"
fi

# --- discovered-<worker>: every expected worker wrote one, and they agree ------------
shopt -s nullglob
disc_files=("$queue"/discovered-*)
shopt -u nullglob
if [[ "${#disc_files[@]}" -eq 0 ]]; then
    problem "no worker wrote a discovered file, so no test class was discovered"
fi
for w in $expect_workers; do
    [[ -f "$queue/discovered-$w" ]] || problem "worker $w wrote no discovered file (it did not start, or died before discovery)"
done
first=''
for f in "${disc_files[@]}"; do
    LC_ALL=C sort "$f" | tr -d '\r' >"$work/disc.$(basename "$f")"
    if [[ -z "$first" ]]; then
        first="$work/disc.$(basename "$f")"
    elif ! cmp -s "$first" "$work/disc.$(basename "$f")"; then
        problem "$(basename "$f") differs from $(basename "${first#"$work"/disc.}"): the workers discovered different tests"
    fi
done
: >"$work/disc.tsv"
[[ -n "$first" ]] && cp "$first" "$work/disc.tsv"
# count<TAB>class -> class list
awk -F'\t' 'NF >= 2 && $2 != "" { print $2 }' "$work/disc.tsv" | LC_ALL=C sort >"$work/classes.txt"
n_classes=$(wc -l <"$work/classes.txt")
if [[ -n "$(LC_ALL=C uniq -d "$work/classes.txt")" ]]; then
    problem "a class is listed twice in a discovered file: $(LC_ALL=C uniq -d "$work/classes.txt" | sed -n 1p)"
fi
if (( n_classes < min_classes )); then
    problem "only $n_classes test classes were discovered; the floor is $min_classes"
fi
# Every class the assignment lists must have been discovered: a set the workers agree on
# can still be short of the suite (the floor above is only a backstop). The assignment has
# no Stress lines, and a test places every class in it.
if [[ -n "$assignment" ]]; then
    awk -F'\t' '$1 != "" && $1 !~ /^#/ && $3 != "" { print $3 }' "$assignment" | tr -d '\r' | sort -u >"$work/assigned.txt"
    comm -13 "$work/classes.txt" "$work/assigned.txt" | while IFS= read -r c; do
        problem "class $c is in the assignment but was not discovered"
    done
fi
# A worker that failed (before it could run anything, because its fixture failed, or on a
# queue file) leaves the cause in error-<worker>. These are listed ahead of every other
# problem and are what the FAILED line names first: the duplicate, missing and count
# mismatches below are usually consequences of the error, not separate faults.
cause_problems="$work/cause-problems.txt"
: >"$cause_problems"
shopt -s nullglob
for f in "$queue"/error-*; do
    printf '%s\n' "worker ${f##*/error-} reported an error: $(tr -d '\r' <"$f" | sed -n 1p)" >>"$cause_problems"
done
shopt -u nullglob

# --- claims and done markers --------------------------------------------------------
# class <TAB> worker <TAB> run, one line per claim; class <TAB> total, per done marker.
# One grep over all files, so a full queue costs one process, not one per class.
grep -rH --include='*.claim' -E '^(worker|run)=' "$queue" 2>/dev/null | tr -d '\r' | awk -F: '
    {
        path = $1; for (i = 2; i < NF; i++) path = path ":" $i   # a path may hold a colon (a drive letter)
        kv = $NF
        sub(/^.*\//, "", path); sub(/\.claim$/, "", path)
        split(kv, p, "=")
        if (p[1] == "worker") w[path] = p[2]
        if (p[1] == "run") r[path] = p[2]
        seen[path] = 1
    }
    END { for (c in seen) printf "%s\t%s\t%s\n", c, w[c], r[c] }
' | LC_ALL=C sort >"$work/claims.tsv"
# Claims with no worker or run line (an empty claim file) still count as claims.
shopt -s nullglob
for p in "$queue"/*.claim; do
    b="${p##*/}"; b="${b%.claim}"
    printf '%s\n' "$b"
done | LC_ALL=C sort >"$work/claim-names.txt"
for p in "$queue"/*.done; do
    b="${p##*/}"; b="${b%.done}"
    printf '%s\n' "$b"
done | LC_ALL=C sort >"$work/done-names.txt"
shopt -u nullglob

grep -rH --include='*.done' -E '^total=' "$queue" 2>/dev/null | tr -d '\r' | awk '
    {
        i = index($0, ":total=")
        path = substr($0, 1, i - 1); total = substr($0, i + 7)
        sub(/^.*\//, "", path); sub(/\.done$/, "", path)
        printf "%s\t%s\n", path, total
    }
' | LC_ALL=C sort >"$work/done.tsv"

# --- the trx results: class <TAB> trx file <TAB> count -----------------------------------
# The class is derived as scripts/test-class-timings.sh derives it: the test name up to
# its argument list, less its last dotted segment.
: >"$work/trx.tsv"
total_results=0
if [[ "${#trx_files[@]}" -gt 0 ]]; then
    awk '
        /<UnitTestResult / {
            if (!match($0, /testName="[^"]*"/)) next
            name = substr($0, RSTART + 10, RLENGTH - 11)
            paren = index(name, "(")
            if (paren > 0) name = substr(name, 1, paren - 1)
            dot = 0
            for (i = length(name); i > 0; i--) if (substr(name, i, 1) == ".") { dot = i; break }
            if (dot == 0) next
            f = FILENAME; sub(/^.*\//, "", f)
            n[substr(name, 1, dot - 1) "\t" f]++
        }
        END { for (k in n) printf "%s\t%d\n", k, n[k] }
    ' "${trx_files[@]}" | LC_ALL=C sort >"$work/trx.tsv"
    total_results="$(awk -F'\t' '{ s += $3 } END { print s + 0 }' "$work/trx.tsv")"
fi
if [[ "$total_results" -eq 0 ]]; then
    problem "the trx files hold no test result at all"
fi

# --- the joins ----------------------------------------------------------------------
# Each check prints one problem per line; $work/*.txt are sorted class lists.
# A claim file that names no worker or no run was not written by a worker.
cut -f1 "$work/claims.tsv" | LC_ALL=C sort >"$work/claim-described.txt"
comm -23 "$work/claim-names.txt" "$work/claim-described.txt" | while IFS= read -r c; do
    problem "class $c has a claim file with no worker or run line"
done
comm -23 "$work/classes.txt" "$work/claim-names.txt" | while IFS= read -r c; do
    problem "class $c was discovered but no worker claimed it, so it never ran"
done
# A claim with no .done: name the worker that took it.
comm -23 "$work/claim-names.txt" "$work/done-names.txt" | while IFS= read -r c; do
    w="$(awk -F'\t' -v c="$c" '$1 == c { print $2 }' "$work/claims.tsv")"
    problem "class $c was claimed by ${w:-an unknown worker} but has no .done marker: that worker crashed or was cut short"
done
comm -13 "$work/claim-names.txt" "$work/done-names.txt" | while IFS= read -r c; do
    problem "class $c has a .done marker but no claim"
done
comm -13 "$work/classes.txt" "$work/claim-names.txt" | while IFS= read -r c; do
    problem "class $c was claimed but was not discovered"
done
comm -13 "$work/classes.txt" "$work/done-names.txt" | while IFS= read -r c; do
    problem "class $c has a .done marker but was not discovered"
done
awk -F'\t' -v id="$run_id" '$3 != id { printf "class %s was claimed by %s under run id \"%s\", not this run\x27s\n", $1, ($2 == "" ? "an unknown worker" : $2), $3 }' \
    "$work/claims.tsv" >>"$problems"

# trx: a class that was not discovered, a class in two trx files, and the count per class
# against the .done total.
awk -F'\t' '
    FILENAME == ARGV[1] { disc[$1] = 1; next }
    FILENAME == ARGV[2] { done[$1] = $2; next }
    {
        c = $1; f = $2; k = $3
        files[c]++
        count[c] += k
        names[c] = names[c] (names[c] == "" ? "" : ", ") f
    }
    END {
        for (c in files) {
            if (!(c in disc)) { printf "trx holds results for class %s, which was not discovered\n", c; continue }
            if (files[c] > 1) printf "class %s has results in %d trx files (%s): it ran more than once\n", c, files[c], names[c]
        }
        for (c in disc) {
            if (!(c in done)) continue
            got = (c in count) ? count[c] : 0
            if (got != done[c] + 0) printf "class %s: the trx holds %d results but its .done marker says %d\n", c, got, done[c]
        }
    }
' "$work/classes.txt" "$work/done.tsv" "$work/trx.tsv" >>"$problems"

# --- verdict ------------------------------------------------------------------------
n_problems=$(( $(wc -l <"$problems") + $(wc -l <"$cause_problems") ))
if (( n_problems == 0 )); then
    n_workers=0
    [[ "${#disc_files[@]}" -gt 0 ]] && n_workers="${#disc_files[@]}"
    echo "QUEUE RECONCILIATION OK: $n_classes classes, $total_results results, $n_workers workers"
    exit 0
fi
{ LC_ALL=C sort -u "$cause_problems"; LC_ALL=C sort -u "$problems"; } >"$work/problems.sorted"
echo "queue reconciliation problems ($n_problems):"
sed -n '1,40p' "$work/problems.sorted" | sed 's/^/  - /'
(( n_problems > 40 )) && echo "  ... and $(( n_problems - 40 )) more"
echo "QUEUE RECONCILIATION FAILED: $(sed -n 1p "$work/problems.sorted")$( (( n_problems > 1 )) && echo " (and $(( n_problems - 1 )) more)")"
exit 1
