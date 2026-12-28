import { memo } from 'react';
import { Check } from 'lucide-react';

import { InheritedText } from '@/components/register/InheritedMarker';
import { ProvenanceIcon } from '@/components/register/ProvenanceIcon';
import { Chip } from '@/components/ui/Chip';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TagLine } from '@/components/tags/TagLine';
import { cn } from '@/lib/cn';
import type { InvestmentRow, RateUnavailable, ReconStatus } from '@/lib/types';

import { registerRowChrome, registerRowStateClass } from '../../shell/registerRowChrome';
import { resolveRowStatus } from '../../shell/registerStatus';
import { isStatusStatic } from '../registerModel';
import {
    investmentRowFacts,
    type InvestmentRowFacts,
    type InvestmentRowFactsCtx,
} from '../../strategies/investmentRowFacts';
import { ActionChip } from '../../strategies/ActionChip';
import { ReadOnlyBadge } from '../../strategies/ReadOnlyBadge';
import { NoRateButton } from './NoRate';
import { useLongPress } from './useLongPress';

/** The sentence an overlay button names a card with: when, what and how much. */
function cardLabel(facts: InvestmentRowFacts, selecting: boolean): string {
    const action = facts.action.kind === 'unset' ? 'No action' : facts.action.word;
    return `${selecting ? 'Select transaction' : 'Actions for'} ${facts.date}, ${action}, ${facts.amount.text}`;
}

/** The checkbox a card shows in its gutter while the register selects: a drawing, the card is the control. */
function GutterBox({ selected }: { selected: boolean }) {
    return (
        <span
            aria-hidden
            className={cn(
                'flex size-control-24px items-center justify-center rounded border-2',
                selected ? 'border-accent bg-accent text-text-inverse' : 'border-text-subtle bg-surface',
            )}
        >
            {selected ? <Check className="size-icon-md" strokeWidth={3} /> : null}
        </span>
    );
}

/**
 * One investment event as a phone card: the status glyph in a 44px gutter, then the
 * action, the security and the signed Amount; the shares at price and the fee or settled
 * line; the payee and memo; the account chips and tags; and the date beside the running
 * Balance. Every word and flag is `investmentRowFacts`'; this draws them.
 *
 * The whole card is one button (an overlay, so the content keeps its own layout and the
 * "no rate" figure inside can be a control of its own). Tapping it opens the row's
 * sheet, or, while the register selects, toggles the row; holding it starts selecting
 * with this row. `ringed` is the row the arrival landed on, or the one whose sheet is open.
 *
 * The status glyph is a 44px button of its own that cycles the status, as the desktop's
 * badge does, unless the row's status is static (a scheduled or pending row, or a viewer).
 * While selecting the gutter holds the checkbox and the glyph moves inline, untappable.
 */
export const TransactionCard = memo(function TransactionCard({
    txn,
    ctx,
    ringed,
    canEdit,
    selecting,
    selected,
    onOpen,
    onToggleSelected,
    onLongPress,
    onCycleStatus,
    onNoRate,
}: {
    txn: InvestmentRow;
    ctx: InvestmentRowFactsCtx;
    ringed: boolean;
    /** The reader may change the ledger: without it the glyph is static. */
    canEdit: boolean;
    selecting: boolean;
    selected: boolean;
    onOpen: (txn: InvestmentRow) => void;
    onToggleSelected: (txn: InvestmentRow) => void;
    /** A hold on the card: the page starts selecting with this row. */
    onLongPress: (txn: InvestmentRow) => void;
    onCycleStatus: (headerId: string, current: ReconStatus) => void;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const facts = investmentRowFacts(txn, ctx);
    const status = resolveRowStatus(txn, ctx.today);
    const chrome = registerRowChrome({ focused: ringed, selected, needsReview: facts.needsReview });
    const hold = useLongPress<HTMLButtonElement>(() => onLongPress(txn), !selecting);
    const accounts = facts.accounts;
    const hasChips = accounts !== null
        && (accounts.category !== null || accounts.transfer !== null || accounts.fee !== null);

    return (
        <div
            data-headerid={txn.headerId}
            data-needs-review={facts.needsReview ? 'true' : undefined}
            data-scheduled={facts.scheduled ? 'true' : undefined}
            data-hidden={txn.isHidden ? 'true' : undefined}
            style={{ boxShadow: chrome.boxShadow }}
            className={cn(
                // A held card must not start a text selection.
                'relative flex select-none border-b border-border text-base',
                chrome.bgClass,
                // The register's row state, on the whole card: a hidden one is subtle and
                // faded, a scheduled one subtle and italic; a part with a colour of its own
                // keeps it and takes the italic.
                registerRowStateClass({ hidden: txn.isHidden, scheduled: facts.scheduled }),
            )}
        >
            <button
                type="button"
                {...(selecting
                    ? { role: 'checkbox', 'aria-checked': selected }
                    : {})}
                aria-label={cardLabel(facts, selecting)}
                onClick={() => (selecting ? onToggleSelected(txn) : onOpen(txn))}
                {...hold}
                className="absolute inset-0 z-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            />
            <div className="pointer-events-none relative z-10 flex min-w-0 flex-1">
                <div className="flex w-fixed-52px flex-none justify-center">
                    {selecting ? (
                        <span className="flex size-control-44px items-center justify-center">
                            <GutterBox selected={selected} />
                        </span>
                    ) : isStatusStatic(txn, ctx.today, canEdit) ? (
                        <span className="flex size-control-44px items-center justify-center">
                            <StatusBadge status={status} size="phone" />
                        </span>
                    ) : (
                        <button
                            type="button"
                            onClick={() => onCycleStatus(txn.headerId, txn.status)}
                            aria-label={`Cycle reconciliation status (currently ${txn.status})`}
                            className="pointer-events-auto flex size-control-44px items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                            <StatusBadge status={status} size="phone" />
                        </button>
                    )}
                </div>
                <div className="min-w-0 flex-1 py-2.5 pr-4">
                    {facts.readOnlyBadge !== null ? (
                        <span className="mb-1 block">
                            <ReadOnlyBadge words={facts.readOnlyBadge} />
                        </span>
                    ) : null}
                    {/* The desktop's warning fill and bar (registerRowChrome, above) mark this
                        state; the words are the phone's addition, for the input method. The desktop
                        names the state only in its Needs review view and its right-click Accept, and
                        the phone has neither right-click nor hover, so the words are its only way to
                        name the fill. */}
                    {facts.needsReview ? (
                        <span className="mb-1 block text-[0.8125rem] font-semibold text-state-warning">
                            Needs review
                        </span>
                    ) : null}

                    <div className="flex min-h-control-24px items-center gap-2">
                        <ActionChip
                            action={facts.action}
                            hintTitle={facts.action.kind === 'hint' ? facts.action.detectedText : ''}
                            className="flex-none font-sans text-[0.8125rem]"
                        />
                        {facts.checkMarker !== null ? (
                            <span className="flex-none font-mono text-[0.8125rem] text-text-muted">
                                {facts.checkMarker}
                            </span>
                        ) : null}
                        {/* `pr-0.5` on each cut text: a scheduled card is italic, and the box that
                            cuts a long name would also cut the slant of its last letter. */}
                        <span className="min-w-0 flex-1 truncate pr-0.5 font-medium">
                            {facts.security?.label ?? ''}
                        </span>
                        <span
                            className={cn(
                                'flex-none font-mono tabular-nums',
                                // A debit is red, a credit plain, and a scheduled row drops the
                                // colour to the card's own muting, as the register's Amount does.
                                facts.scheduled ? null : facts.amount.negative ? 'text-state-danger' : 'text-text',
                            )}
                        >
                            {facts.amount.text}
                        </span>
                    </div>

                    {facts.security?.sharesAtPrice != null || facts.amount.subtitle !== null ? (
                        <div className="mt-0.5 flex min-h-control-22px flex-wrap items-center gap-x-2 text-[0.8125rem] text-text-muted">
                            {facts.security?.sharesAtPrice != null ? (
                                <span className="min-w-0 break-words text-sm text-text-muted">
                                    {facts.security.sharesAtPrice}
                                </span>
                            ) : null}
                            {facts.amount.subtitle !== null ? (
                                <span className="ml-auto flex-none">
                                    {facts.amount.subtitle.text}
                                </span>
                            ) : null}
                        </div>
                    ) : null}

                    {/* The card's rhythm is the design's: 2px between the text lines, 6px
                        before the chips and before the date line, 18px date line. */}
                    <div className="mt-0.5 flex min-h-control-22px items-center gap-1.5 text-sm">
                        <span className="relative inline-flex flex-none">
                            <ProvenanceIcon
                                origin={txn.origin}
                                providerKey={txn.providerKey}
                                isMergeWinner={txn.isMergeWinner}
                            />
                        </span>
                        <span className="min-w-0 truncate pr-0.5 font-medium">
                            {facts.payee ?? <span className="text-text-subtle">—</span>}
                        </span>
                    </div>

                    {facts.memo !== null ? (
                        <div className="mt-0.5 text-[0.8125rem] text-text-muted">
                            <InheritedText
                                inherited={facts.memo.inherited}
                                from={facts.memo.from}
                                className="block truncate pr-0.5"
                            >
                                {facts.memo.text}
                            </InheritedText>
                        </div>
                    ) : null}

                    {hasChips ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
                            {accounts.category !== null ? (
                                <Chip
                                    variant={accounts.category.variant}
                                    className="min-w-0 max-w-full text-[0.8125rem]"
                                >
                                    <span className="truncate pr-0.5">{accounts.category.label}</span>
                                </Chip>
                            ) : null}
                            {accounts.transfer !== null ? (
                                <>
                                    <Chip
                                        variant={accounts.transfer.variant}
                                        className="min-w-0 max-w-full text-[0.8125rem]"
                                    >
                                        <span className="truncate pr-0.5">{accounts.transfer.label}</span>
                                    </Chip>
                                    {accounts.transfer.otherLeg !== null ? (
                                        <>
                                            <span aria-hidden className="text-text-subtle">·</span>
                                            <span
                                                title={accounts.transfer.otherLeg.title}
                                                className="flex-none font-mono text-[0.8125rem] tabular-nums text-text-muted"
                                            >
                                                {accounts.transfer.otherLeg.figure}
                                            </span>
                                        </>
                                    ) : null}
                                </>
                            ) : null}
                            {accounts.fee !== null ? (
                                <Chip
                                    variant={accounts.fee.variant}
                                    className="min-w-0 max-w-full text-[0.8125rem]"
                                >
                                    <span className="truncate pr-0.5">{accounts.fee.label}</span>
                                </Chip>
                            ) : null}
                        </div>
                    ) : null}
                    {accounts?.hasTags ? (
                        <div className="mt-1.5">
                            <TagLine
                                tags={facts.tags.tags}
                                inherited={facts.tags.inherited ? { from: facts.tags.from } : false}
                                size="phone"
                            />
                        </div>
                    ) : null}

                    <div className="mt-1.5 flex items-end justify-between gap-3 text-[0.8125rem] leading-[1.4] text-text-muted">
                        <div className="flex min-w-0 flex-col">
                            <span className="flex items-center gap-1.5">
                                {/* The status glyph, moved inline while selecting: said, not pressed. */}
                                {selecting ? <StatusBadge status={status} size="phoneInline" /> : null}
                                <span className="truncate font-mono text-text">{facts.date}</span>
                            </span>
                            {facts.taxDate !== null ? (
                                <span className="truncate font-mono">{facts.taxDate}</span>
                            ) : null}
                        </div>
                        <span className="flex flex-none items-baseline gap-1.5">
                            <span>Balance</span>
                            {facts.balance.kind === 'text' ? (
                                <span className="font-mono tabular-nums text-text">
                                    {facts.balance.text}
                                </span>
                            ) : facts.balance.kind === 'noRate' ? (
                                <NoRateButton missing={facts.balance.missing} onOpen={onNoRate} />
                            ) : (
                                <span className="font-mono text-text-subtle">—</span>
                            )}
                        </span>
                    </div>
                </div>
            </div>
        </div>
    );
});
