import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

import { InheritedMarker } from '@/components/register/InheritedMarker';
import { Chip } from '@/components/ui/Chip';
import { cn } from '@/lib/cn';

import type { BankRowFacts } from '../../strategies/bankRowFacts';
import { registerRowChrome, registerRowStateClass } from '../../shell/registerRowChrome';
import type { LongPressHandlers } from '../../investment/phone/useLongPress';

/**
 * The pieces the three bank cards (a plain row, a split parent, a split line) share: the
 * checkbox a card shows in its gutter while the register selects, the frame with its
 * whole-card overlay button, the counterparty chips and the memo. What each of them says is
 * `bankRowFacts`'; this only draws it.
 */

/** The checkbox a card shows in its gutter while the register selects: a drawing, the card is the control. */
export function GutterBox({ selected }: { selected: boolean }) {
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
 * A card's frame: the row's state (needs review, selected, ringed, a split line's muted
 * plane, a hidden or scheduled row's text), and the overlay button that makes the whole
 * card one control, so the content keeps its own layout and the controls inside it (the
 * status glyph, the split toggle, a "no rate" figure) can be controls of their own.
 *
 * Held cards must not start a text selection, hence `select-none`. `checkbox` is the card
 * while the register selects it: a toggle; otherwise a button that opens the row's sheet.
 * A card with neither (`onPress` null: a split line while selecting) is a plain button that
 * does nothing.
 */
export function CardFrame({
    headerId,
    needsReview,
    scheduled,
    hidden,
    nested = false,
    ringed,
    selected,
    checkbox,
    label,
    onPress,
    hold,
    children,
}: {
    /** The header's id for the card (a split line has none: it is not the header's row). */
    headerId?: string;
    needsReview: boolean;
    scheduled: boolean;
    hidden: boolean;
    nested?: boolean;
    ringed: boolean;
    selected: boolean;
    /** The card is a checkbox (the register selects and this row can be chosen). */
    checkbox: boolean;
    label: string;
    onPress: (() => void) | null;
    hold?: LongPressHandlers<HTMLButtonElement>;
    children: ReactNode;
}) {
    const chrome = registerRowChrome({ focused: ringed, selected, needsReview, nested });
    return (
        <div
            data-headerid={headerId}
            data-needs-review={needsReview ? 'true' : undefined}
            data-scheduled={scheduled ? 'true' : undefined}
            data-hidden={hidden ? 'true' : undefined}
            style={{ boxShadow: chrome.boxShadow }}
            className={cn(
                'relative flex select-none border-b border-border text-base',
                chrome.bgClass,
                // The register's row state, on the whole card: a hidden one is subtle and
                // faded, a scheduled one subtle and italic; a part with a colour of its own
                // keeps it and takes the italic.
                registerRowStateClass({ hidden, scheduled }),
            )}
        >
            <button
                type="button"
                {...(checkbox ? { role: 'checkbox', 'aria-checked': selected } : {})}
                aria-label={label}
                onClick={() => onPress?.()}
                {...hold}
                className="absolute inset-0 z-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            />
            <div className="pointer-events-none relative z-10 flex min-w-0 flex-1">{children}</div>
        </div>
    );
}

/**
 * The counterparty line: the row's own category first on a subtree rollup, then the
 * counterparty chip (the category on an account's register, the paying account on a
 * category's) with, across currencies, `· <the other leg's figure>`, then the check number.
 * A row with no counterparty prints a subtle dash where the chip would be.
 */
export function ChipLine({ facts, className }: { facts: BankRowFacts; className?: string }) {
    const { ownPath, counterparty, checkNumber } = facts;
    return (
        <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-1.5', className)}>
            {ownPath !== null ? (
                <Chip variant={ownPath.variant} className="min-w-0 max-w-full text-[0.8125rem]">
                    <span className="truncate pr-0.5">{ownPath.label}</span>
                </Chip>
            ) : null}
            {counterparty !== null ? (
                <>
                    <Chip variant={counterparty.variant} className="min-w-0 max-w-full text-[0.8125rem]">
                        <span className="truncate pr-0.5">{counterparty.label}</span>
                    </Chip>
                    {counterparty.otherLeg !== null ? (
                        <>
                            <span aria-hidden className="text-text-subtle">·</span>
                            <span
                                title={counterparty.otherLeg.title}
                                data-other-leg
                                className="flex-none font-mono text-[0.8125rem] tabular-nums text-text-muted"
                            >
                                {counterparty.otherLeg.figure}
                            </span>
                        </>
                    ) : null}
                </>
            ) : (
                <span className="text-[0.8125rem] text-text-subtle">—</span>
            )}
            {checkNumber !== null ? (
                <span className="flex-none font-mono text-[0.8125rem] text-text-muted">#{checkNumber}</span>
            ) : null}
        </div>
    );
}

/**
 * A memo, subtle, cut at two lines. An inherited one keeps its marker, and is cut at the
 * first line so the marker keeps its place on it.
 */
export function MemoLine({ memo }: { memo: NonNullable<BankRowFacts['memo']> }) {
    return (
        <div className="mt-0.5 text-[0.8125rem] text-text-muted">
            {memo.inherited ? (
                <span data-inherited="true" className="flex min-w-0 items-center gap-1 text-text-subtle">
                    <InheritedMarker from={memo.from} />
                    <span className="min-w-0 truncate pr-0.5">{memo.text}</span>
                </span>
            ) : (
                <span className="line-clamp-2 break-words pr-0.5">{memo.text}</span>
            )}
        </div>
    );
}
