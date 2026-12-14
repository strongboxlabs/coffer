import type { CsvMappingProblem } from '@/lib/types';

// Every problem a mapping document has, one line each, in the order the validator found
// them. One list for the three places that name them: Check, Save, and an upload that
// names a draft which does not validate (the refusal carries the same list).

export function CsvMappingProblemList({ problems }: { problems: readonly CsvMappingProblem[] }) {
    if (problems.length === 0) return null;
    return (
        <div
            role="alert"
            className="rounded border border-state-warning/40 bg-state-warning-soft px-3 py-2 text-xs text-state-warning"
        >
            <p className="font-medium">
                {problems.length} problem{problems.length === 1 ? '' : 's'}:
            </p>
            <ul className="mt-1 list-disc pl-4">
                {problems.map((p, i) => (
                    <li key={i}>
                        {p.line !== null ? `line ${p.line}: ` : ''}
                        <span className="font-mono">
                            {p.path === '' ? '(document)' : p.path}
                        </span>
                        {' — '}
                        {p.message}
                    </li>
                ))}
            </ul>
        </div>
    );
}
