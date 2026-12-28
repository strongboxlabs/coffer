import { Link } from '@tanstack/react-router';

import { FieldTextContext, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { RATES_LINK_CLASS } from '@/lib/conversion';

import { useLeaveSheets } from '../../phone/GoToLeave';
import { SHEET_ROW } from '../../register/investment/phone/editor/SheetSearch';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { PickedMark } from '../../register/shell/registerCues';
import {
    LOADING_BENCHMARKS_TEXT, NO_BENCHMARKS_TEXT, REMOVED_BENCHMARK_TEXT, benchmarkAddersText, useBenchmarkChoices,
} from '../benchmarkModel';

const ROW = cn(SHEET_ROW, 'border-b border-border/50');
const PICKED = 'bg-accent-soft text-accent';
const WHY = cn('block text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * The Benchmark control as a sheet over the Settings draft: "Compare with" None and the ledger's
 * benchmarks, each with its currency at the right, in benchmarkModel's order and words. A tap on
 * one stages it and returns to Settings. A benchmark that cannot be drawn is listed with its
 * reason under it and does nothing when tapped (aria-disabled, so the reason is heard), and a
 * pick the ledger no longer holds is listed last, disabled, with its own reason.
 */
export function BenchmarkSheet({ ledgerId, value, seriesCurrency, canEdit, onPick, onClose }: {
    ledgerId: string;
    /** The draft's benchmark symbol; undefined for None. */
    value: string | undefined;
    /** The currency of the line a benchmark is drawn against; undefined while unknown. */
    seriesCurrency: string | undefined;
    /** Whether the reader can manage the list: the empty list's pointer says who can. */
    canEdit: boolean;
    onPick: (symbol: string | undefined) => void;
    onClose: () => void;
}) {
    const { noneActive, choices, removed, list } = useBenchmarkChoices(ledgerId, value, seriesCurrency);
    const leave = useLeaveSheets();
    const pick = (symbol: string | undefined) => { onPick(symbol); onClose(); };

    return (
        <PhoneSheet picker title="Benchmark" onClose={onClose}>
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                <h3 className={cn('px-4 pb-1 pt-3 font-semibold uppercase tracking-wider text-text-muted', PHONE_FIELD_TEXT.label)}>
                    Compare with
                </h3>
                <ul aria-label="Benchmark">
                    <li>
                        <button
                            type="button"
                            aria-pressed={noneActive}
                            onClick={() => pick(undefined)}
                            className={cn(ROW, noneActive ? PICKED : 'active:bg-surface-hover')}
                        >
                            <span>None</span>
                            {noneActive ? <PickedMark /> : null}
                        </button>
                    </li>
                    {choices.map((b) => (
                        <li key={b.id}>
                            {b.unavailable !== null ? (
                                <button
                                    type="button"
                                    aria-pressed={b.active}
                                    aria-disabled
                                    aria-describedby={`benchmark-why-${b.id}`}
                                    // Disabled but focusable, so the reason is heard.
                                    onClick={() => undefined}
                                    className={cn(ROW, 'opacity-60', b.active && PICKED)}
                                >
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate">{b.label}</span>
                                        <span id={`benchmark-why-${b.id}`} className={WHY}>{b.unavailable}</span>
                                    </span>
                                    <span className="flex-none font-mono text-xs">{b.currencyCode}</span>
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    aria-pressed={b.active}
                                    onClick={() => pick(b.symbol)}
                                    className={cn(ROW, b.active ? PICKED : 'active:bg-surface-hover')}
                                >
                                    <span className="min-w-0 truncate">{b.label}</span>
                                    <span className="flex flex-none items-center gap-2">
                                        <span className={cn('font-mono text-xs', !b.active && 'text-text-subtle')}>
                                            {b.currencyCode}
                                        </span>
                                        {b.active ? <PickedMark /> : null}
                                    </span>
                                </button>
                            )}
                        </li>
                    ))}
                    {removed ? (
                        <li>
                            <button
                                type="button"
                                aria-pressed
                                aria-disabled
                                aria-describedby="benchmark-removed"
                                // Nothing to pick, and it is the pick already.
                                onClick={() => undefined}
                                className={cn(ROW, 'opacity-60')}
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate">{value}</span>
                                    <span id="benchmark-removed" className={WHY}>{REMOVED_BENCHMARK_TEXT}</span>
                                </span>
                            </button>
                        </li>
                    ) : null}
                </ul>
                {list.state === 'loading' ? (
                    <p className="px-4 py-3 text-sm text-text-muted">{LOADING_BENCHMARKS_TEXT}</p>
                ) : list.state === 'error' ? (
                    <p role="alert" className="px-4 py-3 text-sm text-state-danger">{list.message}</p>
                ) : list.state === 'empty' ? (
                    <p className={cn('px-4 py-3 text-text-muted', PHONE_FIELD_TEXT.note)}>
                        {NO_BENCHMARKS_TEXT}{' '}
                        {benchmarkAddersText(canEdit)}
                        <Link
                            to="/ledgers/$ledgerId/settings"
                            params={{ ledgerId }}
                            search={{ tab: 'quotes' }}
                            onClick={leave}
                            className={RATES_LINK_CLASS}
                        >
                            Settings → Quotes
                        </Link>
                        .
                    </p>
                ) : null}
            </FieldTextContext.Provider>
        </PhoneSheet>
    );
}
