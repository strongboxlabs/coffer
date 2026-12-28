import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Panel } from '@/components/ui/Panel';
import { Skeleton } from '@/components/ui/Skeleton';

// The states of a Structure list on a phone besides showing rows (ADR-0135, the phone Structure page): on its way,
// searched into nothing, and failed. The words are the desktop's (`StructureStates`), at a
// phone's sizes: 64px skeleton cards, 48px buttons. The empty state and the action error are the
// desktop's own parts (`ListEmpty`, `ActionError`), which are already drawn well at this width;
// the empty one is given a 48px button by the tab that uses it.

/**
 * The list is on its way: six placeholder cards at the card's height, inside the panel the desktop's
 * skeleton (`ListLoading`) is drawn in, with its 16px padding, so the placeholders sit where the loaded
 * cards will.
 */
export function PhoneListLoading({ noun }: { noun: string }) {
    return (
        <div className="px-4 pt-3">
            <Panel>
                <div aria-busy="true" aria-label={`Loading ${noun}`} className="space-y-2 p-4">
                    {Array.from({ length: 6 }, (_, i) => (
                        <Skeleton key={i} className="h-fixed-64px rounded" />
                    ))}
                </div>
            </Panel>
        </div>
    );
}

/** The ledger has some, and the search matches none of them. */
export function PhoneListNoMatches({ query, noun, onClear }: { query: string; noun: string; onClear: () => void }) {
    return (
        <div className="px-4 pt-3">
            <EmptyState
                message={`Nothing matches “${query.trim()}”`}
                hint={`Check the spelling, or clear the search to see every ${noun}.`}
                action={<Button type="button" variant="secondary" size="touch" onClick={onClear}>Clear search</Button>}
            />
        </div>
    );
}

/** The list could not be read. Says so, and offers the one thing that may help. */
export function PhoneListError({ message, onRetry }: { message: string; onRetry: () => void }) {
    return (
        <div className="px-4 pt-3">
            <div className="flex items-center justify-between gap-3 rounded border border-state-danger/40 bg-state-danger-soft p-4">
                <p role="alert" className="min-w-0 flex-1 text-sm text-state-danger">{message}</p>
                <Button type="button" variant="secondary" size="touch" onClick={onRetry} className="flex-none">
                    Try again
                </Button>
            </div>
        </div>
    );
}
