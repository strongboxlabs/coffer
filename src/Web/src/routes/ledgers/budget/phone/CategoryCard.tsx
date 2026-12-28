import { atDisplayPrecision, formatCurrency } from '@/lib/money';
import { categoryDotClass } from '@/lib/categoryChip';
import { cn } from '@/lib/cn';
import { MarkBar } from '@/components/ui/MarkBar';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import type { BudgetCategoryRow } from '@/lib/types';

import { NoRate } from '../../home/Money';
import { budgetRowFigures, differenceText } from '../budgetRowFigures';

/** The desktop's "no rate" marker, dotted underlined as the boards draw every figure that needs a missing rate. */
export const NO_RATE_FACE = 'underline decoration-dotted underline-offset-4';

/** The indent a nested card takes per level of depth: 12px, with no cap (a level is one more step). */
const INDENT_PER_LEVEL_REM = 0.75;

/**
 * One category of the Budget as the phone draws it (ADR-0135 D3): a card, not a table row.
 *
 *     [▸ +2]  ● Food                          (spent)
 *             ██████████████|░░
 *             Target (target) · (difference)
 *
 * Line 1 is a 44px toggle for a row with children (a spacer for a leaf, so the names stay on one
 * line), the identity dot (neutral for the ledger's Uncategorized), the leaf name, and what was
 * spent in mono. SPENT NEVER CUTS: the name takes `min-w-0 truncate` and gives way, the figure
 * takes `shrink-0 whitespace-nowrap`. Line 2 is the desktop's MarkBar at the card's full width on the
 * month's one scale. Line 3 reads the target in the desktop's faces (a typed one solid, a derived one
 * muted italic, "—" for none, "no rate") and the difference as the desktop prints it.
 *
 * The card is one tap target (it opens the category's sheet) drawn as an overlay button under the
 * content, as the register's cards are: the toggle is its own 44px button above it, and the
 * content ignores the pointer so a tap anywhere else reaches the overlay. A "no rate" here is the
 * marker, not a button: the figure that explains it is in the sheet the tap opens.
 */
export function CategoryCard({
    row,
    depth,
    kidCount,
    open,
    currency,
    scaleMax,
    isSystem,
    onToggle,
    onOpen,
}: {
    row: BudgetCategoryRow;
    depth: number;
    /** How many sub-categories the row has in this month's result. */
    kidCount: number;
    /** Its sub-categories are shown under it. */
    open: boolean;
    /** The reporting currency every figure is in. */
    currency: string;
    /** One scale for every bar at every depth. */
    scaleMax: number;
    /** The ledger's Uncategorized: a neutral dot. */
    isSystem: boolean;
    onToggle: () => void;
    onOpen: () => void;
}) {
    const figures = budgetRowFigures(row, currency);
    const { spent, spentMissing, difference } = figures;
    const over = difference.kind === 'over';
    const target = figures.target;
    const diffText = differenceText(difference, currency);

    return (
        <div
            className="relative flex border-b border-border/50 text-base"
            style={{ paddingLeft: `${depth * INDENT_PER_LEVEL_REM}rem` }}
        >
            <button
                type="button"
                onClick={onOpen}
                aria-label={row.name}
                className="absolute inset-0 z-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            />
            <div className="pointer-events-none relative z-10 flex min-w-0 flex-1">
                <div className="flex w-control-44px flex-none items-start justify-center">
                    {kidCount > 0 ? (
                        <button
                            type="button"
                            onClick={onToggle}
                            aria-expanded={open}
                            aria-label={open ? `Hide sub-categories of ${row.name}` : `Show sub-categories of ${row.name}`}
                            className="pointer-events-auto flex size-control-44px items-center justify-center rounded text-text-subtle hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                            {open ? '▾' : '▸'}
                        </button>
                    ) : null}
                </div>
                <div className="min-w-0 flex-1 pb-2.5 pr-4">
                    <div className="flex min-h-control-44px items-center gap-2">
                        <span
                            aria-hidden
                            className={cn('size-fixed-8px shrink-0 rounded-full', categoryDotClass(row.name, row.categoryId, isSystem))}
                        />
                        <span className="min-w-0 truncate">{row.name}</span>
                        {kidCount > 0 && !open ? (
                            <span className={cn('shrink-0 text-text-subtle', PHONE_FIELD_TEXT.note)}>+{kidCount}</span>
                        ) : null}
                        <span className="ml-auto shrink-0 whitespace-nowrap font-mono tabular-nums">
                            {spent === null
                                ? <NoRate missing={spentMissing} className={NO_RATE_FACE} />
                                : formatCurrency(spent, currency)}
                        </span>
                    </div>
                    {/* No run for a spend that needs a missing rate: it is not a figure. The tick alone
                        still says where the row is judged. */}
                    <MarkBar
                        actual={row.actual === null ? 0 : atDisplayPrecision(row.actual, currency)}
                        mark={row.mark === null ? null : atDisplayPrecision(row.mark, currency)}
                        scaleMax={scaleMax}
                        noRun={row.actual === null}
                    />
                    <p className={cn('mt-0.5 text-text-muted', PHONE_FIELD_TEXT.note)}>
                        Target{' '}
                        {target.kind === 'figure' ? (
                            <span className={cn('font-mono tabular-nums', figures.typed ? 'text-text' : 'italic text-text-muted')}>
                                {formatCurrency(target.amount, currency)}
                            </span>
                        ) : target.kind === 'no-rate' ? (
                            <NoRate missing={target.missing} className={NO_RATE_FACE} />
                        ) : (
                            '—'
                        )}
                        {' · '}
                        {difference.kind === 'no-rate' ? (
                            <NoRate missing={difference.missing} className={NO_RATE_FACE} />
                        ) : (
                            <span className={cn('font-mono tabular-nums', over ? 'text-state-danger' : 'text-text-muted')}>
                                {diffText}
                            </span>
                        )}
                    </p>
                </div>
            </div>
        </div>
    );
}
