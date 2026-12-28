import { useMemo, useState } from 'react';

import { cn } from '@/lib/cn';
import type { SecuritySummary } from '@/lib/types';

import {
    createSecurityRowLabel, rankSecurities, securityLabel,
} from '../../../../investment-edit/securityRanking';
import { PickedMark } from '../../../shell/registerCues';
import { PhoneSheet } from '../PhoneSheet';
import { SHEET_ROW, SheetSearch } from './SheetSearch';

/**
 * The Security picker as a sheet: a search over the ledger's whole catalogue (no row cap, the
 * sheet scrolls), the securities this brokerage holds first with a rule under them, and, while
 * something is typed, a last row that opens Add security with that text. The matching, the
 * order and the create row are the desktop typeahead's (`rankSecurities`). A tap on a row
 * picks it and closes the sheet; the picked row is marked.
 */
export function SecuritySheet({
    securities, holdingsSecurityIds, valueId, onPick, onCreate, onClose,
}: {
    securities: readonly SecuritySummary[];
    holdingsSecurityIds: ReadonlySet<string>;
    valueId: string | null;
    onPick: (securityId: string) => void;
    /** Add security, over this sheet, carrying the typed text. */
    onCreate: (typed: string) => void;
    onClose: () => void;
}) {
    const [query, setQuery] = useState('');
    const ranked = useMemo(
        () => rankSecurities({ securities, query, holdingsSecurityIds }),
        [securities, query, holdingsSecurityIds],
    );
    return (
        <PhoneSheet
            title="Security"
            picker
            aboveKeypad
            onClose={onClose}
            toolbar={(
                <SheetSearch
                    label="Search securities"
                    value={query}
                    onChange={setQuery}
                    placeholder="Ticker or name…"
                    focused
                />
            )}
        >
            <ul>
                {ranked.items.map((s, i) => {
                    const picked = s.id === valueId;
                    return (
                        <li
                            key={s.id}
                            className={cn(i === ranked.dividerIndex && 'border-t border-border/60')}
                        >
                            <button
                                type="button"
                                aria-pressed={picked}
                                onClick={() => onPick(s.id)}
                                className={cn(SHEET_ROW, 'border-b border-border', picked ? 'bg-accent-soft' : 'active:bg-surface-hover')}
                            >
                                <span className={cn('min-w-0 truncate', picked && 'font-medium text-accent')}>
                                    {securityLabel(s)}
                                </span>
                                {picked ? <PickedMark /> : null}
                            </button>
                        </li>
                    );
                })}
                {ranked.createQuery !== null ? (
                    <li>
                        <button
                            type="button"
                            onClick={() => onCreate(ranked.createQuery!)}
                            className={cn(SHEET_ROW, 'justify-start font-medium text-accent active:bg-surface-hover')}
                        >
                            <span className="min-w-0 truncate">{createSecurityRowLabel(ranked.createQuery)}</span>
                        </button>
                    </li>
                ) : null}
            </ul>
            {ranked.items.length === 0 && ranked.createQuery === null ? (
                <p className="px-4 py-4 text-base text-text-muted">No securities in this ledger yet.</p>
            ) : null}
        </PhoneSheet>
    );
}
