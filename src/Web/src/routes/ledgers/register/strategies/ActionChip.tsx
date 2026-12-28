import { Chip } from '@/components/ui/Chip';

import type { ActionFact } from './investmentRowFacts';

/**
 * The chip an investment row's Action is drawn as: the action's word on a neutral chip; the
 * word sync detected, on an amber chip with its arrow, for a row not yet confirmed; and, for
 * a row with neither, the same neutral chip reading "—" (ADR-0028), so the chip line never
 * collapses. The register's row, the phone's card and the phone's row sheet draw this one
 * chip; `hintTitle` is the hover text of the amber one, which each says in its own words.
 */
export function ActionChip({
    action,
    hintTitle,
    className,
}: {
    action: ActionFact;
    hintTitle: string;
    className?: string;
}) {
    if (action.kind === 'action') {
        return (
            <Chip variant="default" className={className}>
                {action.word}
            </Chip>
        );
    }
    // A sync-imported row the user hasn't upgraded yet gets a distinct chip, so the
    // row is visibly "review me to turn this into a real investment transaction."
    // On editor open the action picker pre-fills from this hint.
    if (action.kind === 'hint') {
        return (
            <Chip variant="warn" className={className} title={hintTitle}>
                {'↗ '}{action.word}
            </Chip>
        );
    }
    return (
        <Chip variant="default" className={className} title="No action">
            —
        </Chip>
    );
}
