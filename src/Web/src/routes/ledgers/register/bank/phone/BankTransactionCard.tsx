import { memo, useMemo } from 'react';

import { InheritedMarker } from '@/components/register/InheritedMarker';
import { ProvenanceIcon } from '@/components/register/ProvenanceIcon';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TagLine } from '@/components/tags/TagLine';
import { cn } from '@/lib/cn';
import type { BankRow, RateUnavailable, ReconStatus } from '@/lib/types';

import { Mixed } from '../../../home/Money';
import { NoRateButton } from '../../investment/phone/NoRate';
import { useLongPress } from '../../investment/phone/useLongPress';
import { ReadOnlyBadge } from '../../strategies/ReadOnlyBadge';
import {
    bankRowFacts,
    splitParentIsMixed,
    type BankRowFacts,
    type BankRowFactsCtx,
} from '../../strategies/bankRowFacts';
import { splitParentRow } from '../bankRegisterModel';
import { CardFrame, ChipLine, GutterBox, MemoLine } from './bankCardParts';

/** The sentence an overlay button names a card with: when, who and how much. */
function cardLabel(facts: BankRowFacts, selecting: boolean, what = 'transaction'): string {
    const who = facts.payee ?? 'No payee';
    return `${selecting ? `Select ${what}` : 'Actions for'} ${facts.date}, ${who}, ${facts.amount.text}`;
}

/** An amount's classes: a debit is red, a credit plain, and a scheduled row drops the colour to the card's own muting. */
const amountClass = (facts: BankRowFacts, plain = false) =>
    cn(
        'flex-none font-mono tabular-nums',
        facts.scheduled || plain ? null : facts.amount.negative ? 'text-state-danger' : 'text-text',
    );

/** The Balance: a figure, "no rate" as a 44px control that names the missing pair, or a dash. */
function BalanceCell({
    facts,
    onNoRate,
}: {
    facts: BankRowFacts;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    return (
        <span className="flex flex-none items-baseline gap-1.5">
            <span>Balance</span>
            {facts.balance.kind === 'text' ? (
                <span className="font-mono tabular-nums text-text">{facts.balance.text}</span>
            ) : facts.balance.kind === 'noRate' ? (
                <NoRateButton missing={facts.balance.missing} onOpen={onNoRate} />
            ) : (
                <span className="font-mono text-text-subtle">—</span>
            )}
        </span>
    );
}

/** The status glyph's gutter: the checkbox while selecting, else the badge, a button that cycles unless static. */
function Gutter({
    facts,
    selecting,
    selected,
    headerId,
    current,
    onCycleStatus,
}: {
    facts: BankRowFacts;
    selecting: boolean;
    selected: boolean;
    headerId: string;
    current: ReconStatus;
    onCycleStatus: (headerId: string, current: ReconStatus) => void;
}) {
    return (
        <div className="flex w-fixed-52px flex-none justify-center">
            {selecting ? (
                <span className="flex size-control-44px items-center justify-center">
                    <GutterBox selected={selected} />
                </span>
            ) : facts.statusStatic ? (
                <span className="flex size-control-44px items-center justify-center">
                    <StatusBadge status={facts.status} size="phone" />
                </span>
            ) : (
                <button
                    type="button"
                    onClick={() => onCycleStatus(headerId, current)}
                    aria-label={`Cycle reconciliation status (currently ${current})`}
                    className="pointer-events-auto flex size-control-44px items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                    <StatusBadge status={facts.status} size="phone" />
                </button>
            )}
        </div>
    );
}

/** The foot line: the date (with the status glyph moved inline while selecting) over the tax date, and the Balance. */
function Foot({
    facts,
    selecting,
    onNoRate,
}: {
    facts: BankRowFacts;
    selecting: boolean;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    return (
        <div className="mt-1.5 flex items-end justify-between gap-3 text-[0.8125rem] leading-[1.4] text-text-muted">
            <div className="flex min-w-0 flex-col">
                <span className="flex items-center gap-1.5">
                    {/* The status glyph, moved inline while selecting: said, not pressed. */}
                    {selecting ? <StatusBadge status={facts.status} size="phoneInline" /> : null}
                    <span className="truncate font-mono text-text">{facts.date}</span>
                </span>
                {facts.taxDate !== null ? (
                    <span className="truncate font-mono">{facts.taxDate}</span>
                ) : null}
            </div>
            <BalanceCell facts={facts} onNoRate={onNoRate} />
        </div>
    );
}

/** The provenance icon and the payee, one line; the icon never truncates. */
function PayeeLine({ txn, facts }: { txn: BankRow; facts: BankRowFacts }) {
    return (
        <>
            <span className="relative inline-flex flex-none">
                <ProvenanceIcon
                    origin={txn.origin}
                    providerKey={txn.providerKey}
                    isMergeWinner={txn.isMergeWinner}
                />
            </span>
            {/* `pr-0.5` on each cut text: a scheduled card is italic, and the box that cuts a
                long name would also cut the slant of its last letter. */}
            <span className="min-w-0 flex-1 truncate pr-0.5 font-medium">
                {facts.payee ?? <span className="text-text-subtle">—</span>}
            </span>
        </>
    );
}

/** What stands above a card's first line: the read-only badge and, for a feed row, the words "Needs review". */
function Banner({ facts }: { facts: BankRowFacts }) {
    return (
        <>
            {facts.readOnlyBadge !== null ? (
                <span className="mb-1 block">
                    <ReadOnlyBadge words={facts.readOnlyBadge} />
                </span>
            ) : null}
            {/* The desktop's warning fill and bar (registerRowChrome) mark this state; the words
                are the phone's addition, for the input method. The desktop names it only in its
                Needs review view and its right-click Accept, and the phone has neither
                right-click nor hover, so the words are its only way to name the fill. */}
            {facts.needsReview ? (
                <span className="mb-1 block text-[0.8125rem] font-semibold text-state-warning">
                    Needs review
                </span>
            ) : null}
        </>
    );
}

/**
 * One bank transaction as a phone card: the status glyph in a 44px gutter; the provenance
 * icon and payee with the signed Amount; the counterparty chip (the full path, or the other
 * account with `· <its figure>` across currencies) and the check number; the memo, cut at
 * two lines; the tags; and the date (over the tax date) beside the running Balance. Every
 * word and flag is `bankRowFacts`'; this draws them.
 *
 * The whole card is one button (an overlay): tapping it opens the row's sheet, or, while the
 * register selects, toggles the row; holding it starts selecting with this row. `ringed` is
 * the row the arrival landed on, or the one whose sheet is open. The status glyph is a 44px
 * button of its own that cycles the status, as the desktop's badge does, unless the row's
 * status is static (a scheduled or pending row, or a viewer).
 */
export const BankTransactionCard = memo(function BankTransactionCard({
    txn,
    ctx,
    ringed,
    selecting,
    selected,
    onOpen,
    onToggleSelected,
    onLongPress,
    onCycleStatus,
    onNoRate,
}: {
    txn: BankRow;
    ctx: BankRowFactsCtx;
    ringed: boolean;
    selecting: boolean;
    selected: boolean;
    onOpen: (txn: BankRow) => void;
    onToggleSelected: (txn: BankRow) => void;
    /** A hold on the card: the page starts selecting with this row. */
    onLongPress: (txn: BankRow) => void;
    onCycleStatus: (headerId: string, current: ReconStatus) => void;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const facts = bankRowFacts(txn, ctx);
    const hold = useLongPress<HTMLButtonElement>(() => onLongPress(txn), !selecting);
    return (
        <CardFrame
            headerId={txn.headerId}
            needsReview={facts.needsReview}
            scheduled={facts.scheduled}
            hidden={txn.isHidden}
            ringed={ringed}
            selected={selected}
            checkbox={selecting}
            label={cardLabel(facts, selecting)}
            onPress={() => (selecting ? onToggleSelected(txn) : onOpen(txn))}
            hold={hold}
        >
            <Gutter
                facts={facts}
                selecting={selecting}
                selected={selected}
                headerId={txn.headerId}
                current={txn.status}
                onCycleStatus={onCycleStatus}
            />
            <div className="min-w-0 flex-1 py-2.5 pr-4">
                <Banner facts={facts} />
                <div className="flex min-h-control-24px items-center gap-2">
                    <PayeeLine txn={txn} facts={facts} />
                    <span className={amountClass(facts)}>{facts.amount.text}</span>
                </div>
                <ChipLine facts={facts} className="mt-1.5" />
                {facts.memo !== null ? <MemoLine memo={facts.memo} /> : null}
                {facts.tags.tags.length > 0 ? (
                    <div className="mt-1.5">
                        <TagLine
                            tags={facts.tags.tags}
                            inherited={facts.tags.inherited ? { from: facts.tags.from } : false}
                            size="phone"
                        />
                    </div>
                ) : null}
                <Foot facts={facts} selecting={selecting} onNoRate={onNoRate} />
            </div>
        </CardFrame>
    );
});

/**
 * A split transaction's parent card, on the account that owns the split: the card of a
 * plain row with, in the counterparty slot, a 44px `▸ N splits` toggle (`▾` expanded) and no
 * lead category (a split has N categories, and naming one would assert something untrue).
 * Its Amount is the net of the lines (the mixed marker for a category's split paid from
 * accounts in different currencies) and its Balance the final one. The toggle expands the
 * parent; a tap anywhere else opens the parent's sheet, and a hold starts selecting. The
 * parent is selected as one header, its lines carry no checkbox.
 */
export const BankSplitParentCard = memo(function BankSplitParentCard({
    groupId,
    legs,
    expanded,
    ctx,
    ringed,
    selecting,
    selected,
    onOpen,
    onToggleSelected,
    onLongPress,
    onToggleExpanded,
    onCycleStatus,
    onNoRate,
}: {
    groupId: string;
    legs: readonly BankRow[];
    expanded: boolean;
    ctx: BankRowFactsCtx;
    ringed: boolean;
    selecting: boolean;
    selected: boolean;
    onOpen: (legs: readonly BankRow[]) => void;
    onToggleSelected: (canonical: BankRow) => void;
    onLongPress: (canonical: BankRow) => void;
    onToggleExpanded: (groupId: string) => void;
    onCycleStatus: (headerId: string, current: ReconStatus) => void;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const canonical = legs[0]!;
    // The representative parent: the canonical leg with the group's net amount and final
    // balance and the transaction's own memo and tags, so the figures read off one row.
    const parent = useMemo(() => splitParentRow(legs), [legs]);
    const facts = bankRowFacts(parent, ctx);
    const mixed = splitParentIsMixed(legs);
    const hold = useLongPress<HTMLButtonElement>(() => onLongPress(canonical), !selecting);
    return (
        <CardFrame
            headerId={canonical.headerId}
            needsReview={facts.needsReview}
            scheduled={facts.scheduled}
            hidden={canonical.isHidden}
            ringed={ringed}
            selected={selected}
            checkbox={selecting}
            label={`${selecting ? 'Select split transaction' : 'Actions for split transaction'} ${facts.date}, ${facts.payee ?? 'No payee'}, ${legs.length} lines, ${mixed ? 'mixed currencies' : facts.amount.text}`}
            onPress={() => (selecting ? onToggleSelected(canonical) : onOpen(legs))}
            hold={hold}
        >
            <Gutter
                facts={facts}
                selecting={selecting}
                selected={selected}
                headerId={canonical.headerId}
                current={canonical.status}
                onCycleStatus={onCycleStatus}
            />
            <div className="min-w-0 flex-1 py-2.5 pr-4">
                <Banner facts={facts} />
                <div className="flex min-h-control-24px items-center gap-2">
                    <PayeeLine txn={parent} facts={facts} />
                    {mixed ? (
                        <Mixed className="flex-none" />
                    ) : (
                        <span className={amountClass(facts)}>{facts.amount.text}</span>
                    )}
                </div>
                <div className="mt-1.5 flex items-center">
                    <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => onToggleExpanded(groupId)}
                        // A 44px target in a 32px layout slot: the box grows 6px each way by
                        // negative margins, inside the 6px gaps, so it never reaches the payee line.
                        className="pointer-events-auto -my-1.5 -ml-1.5 inline-flex min-h-control-44px items-center gap-1 rounded px-1.5 text-[0.8125rem] font-medium text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        {/* Not italic on a scheduled card: a geometric glyph is a shape and does not lean. */}
                        <span aria-hidden className="text-[0.8125rem] not-italic leading-none">
                            {expanded ? '▾' : '▸'}
                        </span>
                        {legs.length} splits
                    </button>
                </div>
                {facts.memo !== null ? <MemoLine memo={facts.memo} /> : null}
                {facts.tags.tags.length > 0 ? (
                    <div className="mt-1.5">
                        <TagLine
                            tags={facts.tags.tags}
                            inherited={facts.tags.inherited ? { from: facts.tags.from } : false}
                            size="phone"
                        />
                    </div>
                ) : null}
                <Foot facts={facts} selecting={selecting} onNoRate={onNoRate} />
            </div>
        </CardFrame>
    );
});

/**
 * One line of an expanded split, nested under its parent: `└`, the line's memo (a dash when
 * it has none), the line's signed Amount, its counterparty chip (with the other leg's figure
 * across currencies) and its own tags. No badge, no checkbox, no Balance: the line is not a
 * transaction of its own. A tap opens the line's sheet (Show other side only); while the
 * register selects it does nothing.
 */
export const BankSplitLineCard = memo(function BankSplitLineCard({
    leg,
    ctx,
    ringed,
    selecting,
    onOpen,
}: {
    leg: BankRow;
    ctx: BankRowFactsCtx;
    ringed: boolean;
    selecting: boolean;
    onOpen: (leg: BankRow) => void;
}) {
    const facts = bankRowFacts(leg, ctx);
    const memo = facts.memo;
    return (
        <CardFrame
            needsReview={false}
            scheduled={facts.scheduled}
            hidden={leg.isHidden}
            nested
            ringed={ringed}
            selected={false}
            checkbox={false}
            label={`Actions for split line ${memo?.text ?? 'with no memo'}, ${facts.amount.text}`}
            onPress={selecting ? null : () => onOpen(leg)}
        >
            <div className="w-fixed-52px flex-none" />
            <div className="min-w-0 flex-1 py-2 pr-4">
                <div className="flex min-h-control-24px items-baseline gap-2">
                    <span aria-hidden className="flex-none text-text-subtle">└</span>
                    <span className="min-w-0 flex-1 truncate pr-0.5">
                        {memo === null ? (
                            <span className="text-text-subtle">—</span>
                        ) : memo.inherited ? (
                            <span data-inherited="true" className="flex min-w-0 items-center gap-1 text-text-subtle">
                                <InheritedMarker from={memo.from} />
                                <span className="min-w-0 truncate">{memo.text}</span>
                            </span>
                        ) : memo.text}
                    </span>
                    <span className={amountClass(facts)}>{facts.amount.text}</span>
                </div>
                {/* A line's chip, with its own other figure across currencies; the check number is the transaction's. */}
                <ChipLine facts={{ ...facts, checkNumber: null }} className="mt-1.5 pl-4" />
                {facts.tags.tags.length > 0 ? (
                    <div className="mt-1.5 pl-4">
                        <TagLine
                            tags={facts.tags.tags}
                            inherited={facts.tags.inherited ? { from: facts.tags.from } : false}
                            size="phone"
                        />
                    </div>
                ) : null}
            </div>
        </CardFrame>
    );
});
