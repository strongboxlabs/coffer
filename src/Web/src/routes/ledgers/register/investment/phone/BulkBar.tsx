import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/toastContext';
import { cn } from '@/lib/cn';
import { formatSignedAmount } from '@/lib/money';
import type { BulkEditField, RateUnavailable, ReconStatus } from '@/lib/types';
import { selectionErrorMessage } from '@/lib/useSelection';

import { BulkAcceptConfirm } from '../../shell/BulkAcceptConfirm';
import { bulkEditEntries, type BulkEditEntry } from '../../shell/bulkEditEntries';
import { INVESTMENT_BULK_REFUSALS, type InvestmentBulkAction } from '../../shell/bulkRefusals';
import { BULK_DELETE_TONE_CLASS } from '../../shell/registerCues';
import type { StatusFilter } from '../../shell/registerStatus';
import { NoRateButton } from './NoRate';
import { PhoneSheet } from './PhoneSheet';
import { useSidewaysReach } from './useSidewaysReach';

/** The status buttons, in the desktop bar's order and words. */
const STATUS_BUTTONS: readonly { status: ReconStatus; label: string }[] = [
    { status: 'cleared', label: '✓ Cleared' },
    { status: 'reconciling', label: '· Reconciling' },
    { status: 'uncleared', label: '○ Uncleared' },
];

/** The sentence each refusable action raises, one set per register (`shell/bulkRefusals.ts`). */
export type PhoneBulkRefusals = Readonly<Record<InvestmentBulkAction, string>>;

/** The investment register's Edit entries: no Category (its rows take theirs from the legs their action derives). */
const INVESTMENT_EDIT_ENTRIES: readonly BulkEditEntry[] = bulkEditEntries(false);

/** One button of the strip, at 44px. Ghost, as the desktop bar's buttons are. */
const STRIP_BUTTON = 'flex-none px-3 text-[0.9375rem]';

/**
 * The docked bar of the phone register's selection mode: the Σ line over a sideways-scrolling
 * strip of the desktop bar's actions, in its order (Accept, the three statuses, Delete,
 * Unhide in the Hidden view, Move to account…, Edit ▾). It appears with a selection (or
 * while a page loads, or a Σ failed), as the desktop's footer does.
 *
 * A selection that includes a read-only row is refused by Accept, Delete, Unhide, Move and
 * Edit: those draw dimmed, as the desktop's disabled buttons do (the Button's own
 * `aria-disabled` look), and a tap raises that action's refusal sentence
 * (INVESTMENT_BULK_REFUSALS, the sentences the desktop prints as the button's title) in the
 * toast: a touch screen has no hover to read a title, so the button is `aria-disabled` and
 * never native `disabled`, which would swallow the tap. The statuses stay live. A viewer
 * gets the count and the Σ and no action.
 *
 * What differs per register is a parameter, and each defaults to the investment register's:
 * the `refusals` sentences (the bank register has its own, which also name the investment
 * header); `moveRefused`, because Move is refused for a reason of its own on a bank register
 * (an investment-owned row on a non-category register; a read-only split line alone does not
 * refuse it), so it follows `refused` only when the host says nothing; `moveLabel` (a
 * category's register reads "Move to category…"); and the Edit sheet's `editEntries` (a
 * bank register offers Category too, an investment register does not).
 *
 * Accept of a select-all asks first, as the desktop does: its rows are not all on screen.
 * The actions themselves are the page's (its mutations); this draws the bar and routes the
 * tap.
 */
export function PhoneBulkBar({
    canEdit,
    selectedCount,
    selectedSum,
    sumRateUnavailable,
    summaryError,
    currency,
    loading,
    statusFilter,
    allMode,
    refused,
    moveRefused = refused,
    refusals = INVESTMENT_BULK_REFUSALS,
    moveLabel = 'Move to account…',
    editEntries = INVESTMENT_EDIT_ENTRIES,
    statusPending,
    acceptPending,
    unhidePending,
    onSetStatus,
    onAccept,
    onUnhide,
    onMove,
    onDelete,
    onEdit,
    onNoRate,
}: {
    canEdit: boolean;
    /** Every selected row, read-only rows included. */
    selectedCount: number;
    /** Signed Σ on this account, in `currency`; null when it needs a rate the ledger lacks. */
    selectedSum: number | null;
    sumRateUnavailable: readonly RateUnavailable[];
    /** The selection summary's last request failed: the bar says so in place of the Σ. */
    summaryError: unknown;
    currency: string | null;
    /** A page of rows is loading. */
    loading: boolean;
    statusFilter: StatusFilter;
    /** The selection is "every row of this view". */
    allMode: boolean;
    /** The selection includes a read-only row (an explicit selection only): Accept, Delete, Unhide and Edit are refused. */
    refused: boolean;
    /** Move is refused (default: as `refused`). */
    moveRefused?: boolean;
    /** The sentence each refused action raises. */
    refusals?: PhoneBulkRefusals;
    /** The Move button's words. */
    moveLabel?: string;
    /** The Edit sheet's entries, in order. */
    editEntries?: readonly BulkEditEntry[];
    statusPending: boolean;
    acceptPending: boolean;
    unhidePending: boolean;
    onSetStatus: (status: ReconStatus) => void;
    onAccept: () => void;
    onUnhide: () => void;
    onMove: () => void;
    onDelete: () => void;
    onEdit: (field: BulkEditField) => void;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const toast = useToast();
    const [confirmAccept, setConfirmAccept] = useState(false);
    const [editOpen, setEditOpen] = useState(false);
    const [strip, setStrip] = useState<HTMLDivElement | null>(null);
    const moreToRight = useSidewaysReach(strip, `${statusFilter}/${refused}/${moveLabel}`).more;

    const failed = summaryError !== null && summaryError !== undefined;
    if (selectedCount === 0 && !failed && !loading) return null;

    // A failed summary draws no Σ (its figure would be the previous selection's, or 0), nor
    // does one before the account's currency is known.
    const showSum = !failed && currency !== null;

    /** The tap of an action the selection may refuse: the sentence, or the action. */
    const press = (action: InvestmentBulkAction, run: () => void) => () => {
        if (action === 'move' ? moveRefused : refused) toast.show(refusals[action]);
        else run();
    };

    return (
        <>
            <BulkAcceptConfirm
                open={confirmAccept}
                placement="sheet"
                count={selectedCount}
                pending={acceptPending}
                onConfirm={() => {
                    setConfirmAccept(false);
                    onAccept();
                }}
                onCancel={() => setConfirmAccept(false)}
            />
            {editOpen ? (
                <PhoneSheet title="Edit the selection" onClose={() => setEditOpen(false)}>
                    <ul>
                        {editEntries.map((entry) => (
                            <li key={entry.field}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setEditOpen(false);
                                        onEdit(entry.field);
                                    }}
                                    className="flex min-h-fixed-52px w-full items-center border-b border-border/50 px-4 py-1.5 text-left text-base text-text"
                                >
                                    {entry.label}
                                </button>
                            </li>
                        ))}
                    </ul>
                </PhoneSheet>
            ) : null}

            <div
                role="region"
                aria-label="Bulk actions"
                className="absolute inset-x-0 bottom-0 z-10 border-t border-border-strong bg-surface pb-safe shadow-xl"
            >
                <div className="flex min-h-control-40px items-center gap-2 border-b border-border px-4 py-1 text-[0.9375rem] text-text-muted">
                    {failed ? (
                        <span role="alert" className="text-sm font-medium text-state-danger">
                            {selectionErrorMessage(summaryError)}
                        </span>
                    ) : null}
                    {showSum ? (
                        <>
                            {/* The register's Σ: mono, muted and at normal weight, the figure as the label. */}
                            <span className="font-mono">Σ</span>
                            <span className="ml-auto font-mono text-base tabular-nums">
                                {selectedSum === null
                                    ? <NoRateButton missing={sumRateUnavailable} onOpen={onNoRate} />
                                    : formatSignedAmount(selectedSum, currency)}
                            </span>
                        </>
                    ) : null}
                    {loading ? <span className="ml-auto flex-none text-[0.8125rem] text-text-subtle">Loading…</span> : null}
                </div>

                {canEdit && selectedCount > 0 ? (
                    <div className="relative">
                        <div ref={setStrip} className="flex h-fixed-60px items-center gap-2 overflow-x-auto px-3">
                            <Button
                                variant="ghost"
                                size="lg"
                                pending={acceptPending}
                                onClick={press('accept', () => (allMode ? setConfirmAccept(true) : onAccept()))}
                                aria-disabled={refused || undefined}
                                className={STRIP_BUTTON}
                            >
                                Accept
                            </Button>
                            {STATUS_BUTTONS.map(({ status, label }) => (
                                <Button
                                    key={status}
                                    variant="ghost"
                                    size="lg"
                                    pending={statusPending}
                                    onClick={() => onSetStatus(status)}
                                    className={STRIP_BUTTON}
                                >
                                    {label}
                                </Button>
                            ))}
                            <Button
                                variant="ghost"
                                size="lg"
                                onClick={press('delete', onDelete)}
                                aria-disabled={refused || undefined}
                                // Danger red in both states, as the desktop's Delete is.
                                className={cn(STRIP_BUTTON, BULK_DELETE_TONE_CLASS)}
                            >
                                Delete
                            </Button>
                            {statusFilter === 'hidden' ? (
                                <Button
                                    variant="ghost"
                                    size="lg"
                                    pending={unhidePending}
                                    onClick={press('unhide', onUnhide)}
                                    aria-disabled={refused || undefined}
                                    className={STRIP_BUTTON}
                                >
                                    Unhide
                                </Button>
                            ) : null}
                            <Button
                                variant="ghost"
                                size="lg"
                                onClick={press('move', onMove)}
                                aria-disabled={moveRefused || undefined}
                                className={STRIP_BUTTON}
                            >
                                {moveLabel}
                            </Button>
                            <Button
                                variant="ghost"
                                size="lg"
                                aria-haspopup="dialog"
                                onClick={press('edit', () => setEditOpen(true))}
                                aria-disabled={refused || undefined}
                                className={STRIP_BUTTON}
                            >
                                Edit ▾
                            </Button>
                        </div>
                        {/* The strip scrolls sideways: the fade says there is more past the edge,
                            and goes when there is not (it would hide the last button's edge). */}
                        {moreToRight ? (
                            <div
                                aria-hidden
                                data-testid="bulk-strip-fade"
                                className="pointer-events-none absolute inset-y-0 right-0 w-fixed-36px bg-linear-to-r from-transparent to-surface"
                            />
                        ) : null}
                    </div>
                ) : null}
            </div>
        </>
    );
}
