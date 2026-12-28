#!/usr/bin/env bash
# =============================================================================
# dotnet-shard-filters.sh — the SINGLE definition of the .NET test shards.
# =============================================================================
#
# Sourced by scripts/ci-dotnet-shards.sh (CI, including the public repo's own
# ci.yml) and by the maintainer's local pre-push gate. Not executable on its
# own.
#
# TWO TOPOLOGIES USE THIS FILE. The STATIC shards below are what the public mirror's CI
# runs (one shard per runner), what `ci-dotnet-shards.sh` with no --queue runs (the
# rollback for the queue), and what a run narrowed to a few changed classes uses. A full
# run on one machine can use the QUEUE instead (scripts/dotnet-queue.sh,
# docs/decisions/0128-the-test-class-queue.md): eight workers claim classes from one
# queue, and the only thing they take from here is QUEUE_FILTER, at the end of this file.
#
# WHY IT EXISTS. One definition for both callers: with a copy in each, narrowing
# a shard in one file and not the other drops tests from that run silently, and
# a green result then means less than it appears to.
#
# -----------------------------------------------------------------------------
# THE PARTITION
# -----------------------------------------------------------------------------
# The shards run in PARALLEL inside one job, so the job costs what the SLOWEST
# shard costs. Balancing them is the whole game; total test time is irrelevant. (In
# the queue topology the balance is dynamic and this partition only supplies the
# class costs; see the note at the top.)
#
# A class is the smallest unit a shard can be given, and what a class costs is
# only known by measuring it on the machine, under the load the shards run
# under, nine at a time. So the partition is DATA, not a hand-written list:
#
#   scripts/dotnet-shard-assignment.tsv    shard <TAB> seconds <TAB> class
#
# is written by the maintainer's rebalance script from the per-class table
# every CI run prints (ci-dotnet-shards.sh, between its CLASS TIMINGS markers),
# by packing the costliest classes first, each into the shard with the least so
# far. It is committed, so a rebalance is a reviewed change. The filters below are
# derived from it; nothing here names a namespace.
#
# To rebalance after tests have been added or have changed cost, the maintainer
# runs the rebalance script on a green CI run, then the shard coverage check, and
# commits the result.
#
# The shard NAMES (trx_a ... rest) are the public CI's matrix entries and are kept
# for that reason. They no longer say what a shard holds.
#
# -----------------------------------------------------------------------------
# THE COMPLEMENT PROPERTY — do not break this
# -----------------------------------------------------------------------------
# `rest` runs every class no OTHER shard names: it excludes by name what the other
# shards list, so its own assigned classes are in it, and a test class added after
# the last rebalance falls into it AUTOMATICALLY and can never be silently skipped.
# It runs until the next rebalance gives it a shard of its own, so a rebalance is a
# cost matter and never a coverage one. Its own classes are in the assignment for
# their cost, which the rebalance packs; its filter does not need to name them.
#
# ONE DELIBERATE CARVE-OUT: Integration.Stress is in no shard, so those tests run
# in no shard at all. That is intended. They are the cost/performance boundary
# tests and they have their own dedicated lane, deliberately outside the gate.
# Every shard's filter excludes the namespace, the named shards as well as `rest`.
#
# A class is matched by its own name between two dots: `.ShortName.`, the dot that
# ends its namespace and the dot that precedes the test method. So a class never
# matches another whose name merely starts or ends the same. The namespace is left
# out because the complement filter carries one clause per class the other shards
# hold, and only short clauses keep it within a command line (the limit below).
#
# A short name is only safe while it names ONE thing. So when two classes in the
# assignment share a short name, or a short name is also a namespace segment of any
# assigned class (`.Reports.` would match every test under a `Reports` namespace),
# each of those classes is matched by its namespace-qualified name instead, from the
# dot after the common root (`.Unit.Notifications.NotificationRoutingTests.`). That is
# decided here, from the assignment, every time. The assignment names every test
# class but the stress lane's (ShardAssignmentTests in Api.Tests fails until it
# does), so a clash between two classes is a clash inside it; Stress is excluded from
# every shard by namespace (below). A class added since, with no line yet, may share
# a short name with an assigned one: it then runs in that class's shard, which `rest`
# excludes along with it, so it still runs exactly once.
#
# VERIFY, DON'T TRUST. After ANY edit here or to the assignment, prove the union of
# these filters is every test exactly once (the maintainer's shard coverage check
# lists the tests each filter selects and diffs that against the full suite). A typo
# or a forgotten exclusion drops tests from every shard, and the run still reports
# green, which is the one thing a test gate must never do.
# =============================================================================

_sf_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_sf_assignment="$_sf_dir/dotnet-shard-assignment.tsv"
if [[ ! -s "$_sf_assignment" ]]; then
    echo "dotnet-shard-filters: missing or empty $_sf_assignment — cannot determine the" >&2
    echo "  shard partition, and running an arbitrary subset would report a green" >&2
    echo "  result for tests that never ran." >&2
    exit 2
fi

# Every class is under this root, so the qualified form drops it.
_sf_root='Coffer.Api.Tests.'

# First pass: how many assigned classes carry each short name, and every namespace
# segment of every assigned class. A short name counted twice, or found among the
# segments, is not unique, and its classes keep the qualified form. Both are keyed by
# the LOWER-CASED name: the filter's `~` compares ignoring case, so two names that
# differ only in case match each other's tests.
declare -A _sf_names=() _sf_segments=()
while IFS=$'\t' read -r _sf_shard _sf_secs _sf_class; do
    [[ -n "$_sf_shard" && -n "$_sf_class" && "$_sf_shard" != \#* ]] || continue
    _sf_short="${_sf_class##*.}"
    _sf_key="${_sf_short,,}"
    _sf_names[$_sf_key]=$(( ${_sf_names[$_sf_key]:-0} + 1 ))
    IFS=. read -r -a _sf_ns <<<"${_sf_class%.*}"
    for _sf_seg in "${_sf_ns[@]}"; do _sf_segments[${_sf_seg,,}]=1; done
done <"$_sf_assignment"

declare -A _sf_own=()
_sf_not=''
while IFS=$'\t' read -r _sf_shard _sf_secs _sf_class; do
    [[ -n "$_sf_shard" && -n "$_sf_class" && "$_sf_shard" != \#* ]] || continue
    _sf_short="${_sf_class##*.}"
    _sf_key="${_sf_short,,}"
    if [[ "${_sf_names[$_sf_key]:-0}" -eq 1 && -z "${_sf_segments[$_sf_key]:-}" ]]; then
        _sf_match=".${_sf_short}."
    elif [[ "$_sf_class" == "$_sf_root"* ]]; then
        # From a segment boundary: the dot that ends the root.
        _sf_match=".${_sf_class#"$_sf_root"}."
    else
        _sf_match="${_sf_class}."
    fi
    _sf_own[$_sf_shard]+="${_sf_own[$_sf_shard]:+|}FullyQualifiedName~${_sf_match}"
    [[ "$_sf_shard" == rest ]] || _sf_not+="${_sf_not:+&}FullyQualifiedName!~${_sf_match}"
done <"$_sf_assignment"

for _sf_name in trx_a trx_b trx_c feeds accounts backup ingest; do
    if [[ -z "${_sf_own[$_sf_name]:-}" ]]; then
        echo "dotnet-shard-filters: shard '$_sf_name' has no class in $_sf_assignment" >&2
        exit 2
    fi
    # Stress is excluded here too, not only from `rest`: its classes are in no line, so
    # the uniqueness rule above cannot see them, and a short name they share would
    # otherwise pull a Stress test into this shard.
    printf -v "SHARD_FILTER_$_sf_name" '%s' "(${_sf_own[$_sf_name]})&FullyQualifiedName!~.Integration.Stress."
done

# The complement shard: anything no other shard names, but Stress, which is never
# assigned. The namespace is matched between its dots, as ShardAssignmentTests and the
# rebalance script name it, so a class whose name merely starts with "Stress" stays in.
SHARD_FILTER_rest="${_sf_not}&FullyQualifiedName!~.Integration.Stress."

# A filter is one command-line argument, and a Windows command line has a fixed
# length (_sf_windows_max), all arguments together. Past that, a local run cannot
# start the test process, and a listing of the shard comes back empty. So a partition
# whose filter cannot fit, with room left for the rest of the dotnet test invocation
# (_sf_limit), stops here, by name. The complement is the longest filter, one clause
# per class the other shards hold, and its clauses are already the shortest that name
# one class each (`.ShortName.`, above). When this trips, it needs a decision about the
# scheme (fewer classes outside `rest`, or the filter carried another way), never a
# quiet narrowing of the partition.
_sf_windows_max=32767
_sf_limit=$(( _sf_windows_max - 2767 ))
for _sf_name in trx_a trx_b trx_c feeds accounts backup ingest rest; do
    _sf_var="SHARD_FILTER_$_sf_name"
    _sf_value="${!_sf_var}"
    if (( ${#_sf_value} > _sf_limit )); then
        echo "dotnet-shard-filters: shard '$_sf_name' filter is ${#_sf_value} characters," >&2
        echo "  over $_sf_limit, so a Windows command line cannot carry it with the rest of" >&2
        echo "  the dotnet test invocation, and the shard would list no tests." >&2
        exit 2
    fi
done

# The importer shard: the whole Importer.Moneydance.Tests project but its own Stress
# namespace, the same carve-out, and run by the same lane. It is a different project, so
# a namespace is the only partition it needs. Deliberately NOT a SHARD_FILTER_* name:
# every SHARD_FILTER_* is an Api.Tests filter, and the shard coverage check and the
# pre-push changed stage apply each of them to that project.
IMPORTER_FILTER='FullyQualifiedName!~Coffer.Importer.Moneydance.Tests.Stress.'

# The QUEUE topology (scripts/dotnet-queue.sh): every worker runs this one filter, the whole
# Api.Tests partition, and the classes are split between them at run time. It is the union of
# the shard filters above by construction: each of them is its own classes AND the Stress
# exclusion, and `rest` is everything else AND the same exclusion, so what the shards run
# together is exactly "everything but Stress". The maintainer's shard coverage check proves that
# by listing the tests this filter selects against the full suite. The Stress carve-out is the only
# exclusion, written here beside the shard filters it must stay equal to. Like the importer
# filter it is deliberately NOT a SHARD_FILTER_* name: the coverage check treats every
# SHARD_FILTER_* as one shard of the partition and requires each test in exactly one.
QUEUE_FILTER='FullyQualifiedName!~.Integration.Stress.'

unset _sf_dir _sf_assignment _sf_root _sf_names _sf_segments _sf_ns _sf_seg _sf_key _sf_match _sf_own _sf_not \
    _sf_shard _sf_secs _sf_class _sf_short _sf_name _sf_windows_max _sf_limit _sf_var _sf_value
