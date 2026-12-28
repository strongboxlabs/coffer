#!/usr/bin/env bash
# =============================================================================
# test-class-timings.sh — seconds of test time per test class, from .trx files.
# =============================================================================
#
# WHY. The test processes run in parallel inside one job, so the job costs what its
# slowest process costs: a static shard (scripts/dotnet-shard-filters.sh) or, in the
# queue topology, the worker that finishes last (scripts/dotnet-queue.sh). Balancing
# needs the cost of each test class, and the cost of a class is only known by measuring
# it on the machine and under the load the tests run under. The queue orders its work
# by these figures, longest first.
#
# WHAT. Reads the .trx files the shards or workers write and prints one line per class:
#
#     <seconds>\t<namespace.Class>
#
# largest first. A class's seconds are the sum of its tests' durations; the tests
# of one class run one after another, so the sum is what the class costs a shard.
# A theory's cases are one test method each in a trx, and the class is what is left
# when the case arguments and the method name are removed.
#
# With --tests <n>, it prints the <n> slowest test CASES instead, one per line:
#
#     <seconds>\t<shard>\t<test name, with a theory's arguments>
#
# largest first, the shard being the trx file's name. What a class costs is a sum;
# this says which of its cases the sum is made of.
#
# Usage:  scripts/test-class-timings.sh <file.trx>...
#         scripts/test-class-timings.sh --tests <n> <file.trx>...
# Exit:   0 with output · 2 when no trx has a test result (nothing measured)
# =============================================================================
set -uo pipefail

tests=0
if [[ "${1-}" == "--tests" ]]; then
    tests="${2-}"
    [[ "$tests" =~ ^[1-9][0-9]*$ ]] || { echo "test-class-timings: --tests needs a count" >&2; exit 2; }
    shift 2
fi

if [[ $# -eq 0 ]]; then
    echo "test-class-timings: no .trx file given" >&2
    exit 2
fi

# A trx result element carries its name and duration as attributes of one line:
#   <UnitTestResult ... testName="Ns.Class.Method(arg: x)" ... duration="hh:mm:ss.fffffff" ...>
# The class is the name up to the argument list, minus its last dotted segment.
if [[ "$tests" -eq 0 ]]; then
    awk '
        /<UnitTestResult / {
            if (!match($0, /testName="[^"]*"/)) next
            name = substr($0, RSTART + 10, RLENGTH - 11)
            if (!match($0, /duration="[^"]*"/)) next
            dur = substr($0, RSTART + 10, RLENGTH - 11)
            n = split(dur, t, ":")
            if (n != 3) next
            secs = t[1] * 3600 + t[2] * 60 + t[3]
            paren = index(name, "(")
            if (paren > 0) name = substr(name, 1, paren - 1)
            dot = 0
            for (i = length(name); i > 0; i--) if (substr(name, i, 1) == ".") { dot = i; break }
            if (dot == 0) next
            total[substr(name, 1, dot - 1)] += secs
            seen = 1
        }
        END {
            if (!seen) exit 2
            for (c in total) printf "%.1f\t%s\n", total[c], c
        }
    ' "$@" | sort -t$'\t' -k1,1 -nr
else
    # The same lines, one per case; a theory's arguments are XML-escaped in the trx.
    awk '
        /<UnitTestResult / {
            if (!match($0, /testName="[^"]*"/)) next
            name = substr($0, RSTART + 10, RLENGTH - 11)
            if (!match($0, /duration="[^"]*"/)) next
            dur = substr($0, RSTART + 10, RLENGTH - 11)
            n = split(dur, t, ":")
            if (n != 3) next
            secs = t[1] * 3600 + t[2] * 60 + t[3]
            gsub(/&quot;/, "\"", name); gsub(/&apos;/, "\047", name)
            gsub(/&lt;/, "<", name); gsub(/&gt;/, ">", name); gsub(/&amp;/, "\\&", name)
            shard = FILENAME
            sub(/^.*\//, "", shard); sub(/\.trx$/, "", shard)
            printf "%.1f\t%s\t%s\n", secs, shard, name
            seen = 1
        }
        END { if (!seen) exit 2 }
    ' "$@" | sort -t$'\t' -k1,1 -nr | sed -n "1,${tests}p"
fi
# The pipeline's status is its last command's; awk's exit 2 (nothing measured) is the one to keep.
rc=${PIPESTATUS[0]}
exit "$rc"
