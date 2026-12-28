import type { ReactNode } from 'react';

import { MarkBar } from '@/components/ui/MarkBar';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { atDisplayPrecision, formatCurrency } from '@/lib/money';
import type { BudgetCategoryRow, RateUnavailable } from '@/lib/types';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { NoRateButton } from '../../register/investment/phone/NoRate';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { blockedTargetWords, budgetRowFigures, differenceText } from '../budgetRowFigures';
import { CategoryTransactions } from './CategoryTransactions';
import { TargetEditor } from './TargetEditor';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * A labelled figure of the sheet: the label at the left, the figure in mono at the right, 44px tall (a
 * row that is read, not pressed, takes the drawn height; a figure that is a button inside it is 44px itself).
 */
function FactRow({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex min-h-control-44px items-center justify-between gap-3 border-b border-border/50 text-base">
            <span className="text-text">{label}</span>
            <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">{children}</span>
        </div>
    );
}

/**
 * One category's sheet on the phone Budget (ADR-0135 D4): a tall partial sheet with the grab bar, the
 * leaf as its title and the full path under it (the desktop keeps the path in a hover title). The
 * rows are the desktop's facts about the row, from the same function (`budgetRowFigures`): Spent, the
 * Target and what it rests on, the Difference as printed and the bar; then the month's transactions.
 *
 * WHAT THE TARGET ROW IS depends on who reads and whether the row can take one:
 * - an owner or an editor on a row that can take a target gets the field and its two buttons
 *   (`TargetEditor`);
 * - a row blocked by another category's target (ADR-0099 D1a: a target covers everything beneath
 *   it) gets the desktop's sentence, naming the BLOCKER, and no field;
 * - a viewer gets the figure and nothing to press: the desktop shows a viewer no field, and the words
 *   written for someone who can clear a target are not printed to one.
 *
 * The sheet reads its row live (the figures follow a refetch) but the target editor inside it
 * freezes the version it opened on. A write holds the sheet open (Back is refused while it is in flight).
 */
export function CategorySheet({
    row,
    path,
    blocker,
    hasKids,
    scaleMax,
    currency,
    canEdit,
    ledgerId,
    monthKey,
    usualWords,
    notice,
    targetPending,
    onSetTarget,
    onNoRate,
    onClose,
}: {
    row: BudgetCategoryRow;
    /** The category's full `Parent/Child` path. */
    path: string;
    /** The name of the row whose target blocks this one, or null (`targetConflict`). */
    blocker: string | null;
    hasKids: boolean;
    /** The month's one bar scale, shared with the cards. */
    scaleMax: number;
    currency: string;
    canEdit: boolean;
    ledgerId: string;
    monthKey: string;
    /** What an unset target is: the By category caption's sentence. */
    usualWords: string;
    notice: string | null;
    targetPending: boolean;
    /** Writes the target (`null` clears it) at the version the editor opened on. */
    onSetTarget: (amount: number | null, version: number) => void;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
    onClose: () => void;
}) {
    const figures = budgetRowFigures(row, currency);
    const { spent, spentMissing, difference, target } = figures;
    const over = difference.kind === 'over';
    const diffText = differenceText(difference, currency);

    const targetFigure = target.kind === 'figure' ? (
        <span className={figures.typed ? 'text-text' : 'italic text-text-muted'}>
            {formatCurrency(target.amount, currency)}
        </span>
    ) : target.kind === 'no-rate' ? (
        <NoRateButton missing={target.missing} onOpen={onNoRate} />
    ) : (
        '—'
    );

    return (
        <PhoneSheet
            tall
            aboveKeypad
            ariaLabel={row.name}
            header={(
                <div className="min-w-0 py-1">
                    <h2 className="truncate text-[1.0625rem] font-semibold text-text">{row.name}</h2>
                    <p className={cn('break-words', NOTE)}>{path}</p>
                </div>
            )}
            onClose={onClose}
            backRefused={targetPending}
        >
            <PhoneFieldScope>
                <div className="px-4 pb-4 pt-1">
                    <FactRow label="Spent">
                        {spent === null ? <NoRateButton missing={spentMissing} onOpen={onNoRate} /> : formatCurrency(spent, currency)}
                    </FactRow>

                    {canEdit && blocker === null ? (
                        <TargetEditor
                            row={row}
                            currency={currency}
                            usualWords={usualWords}
                            notice={notice}
                            pending={targetPending}
                            onSave={(amount, version) => onSetTarget(amount, version)}
                            onClear={(version) => onSetTarget(null, version)}
                        />
                    ) : (
                        <div className="border-b border-border/50 pb-2">
                            <FactRow label="Target">
                                {canEdit ? <span className="text-text-subtle">{targetFigure}</span> : targetFigure}
                            </FactRow>
                            {/* Why a row cannot take one: another category already holds a target that covers it. */}
                            {canEdit && blocker !== null ? (
                                <p className={NOTE}>{blockedTargetWords(blocker)}</p>
                            ) : !figures.typed && !canEdit ? (
                                // A viewer's figure in italics is a derived one: say what it is.
                                <p className={NOTE}>{usualWords}</p>
                            ) : null}
                        </div>
                    )}

                    <FactRow label="Difference">
                        {difference.kind === 'no-rate' ? (
                            <NoRateButton missing={difference.missing} onOpen={onNoRate} />
                        ) : (
                            <span className={over ? 'text-state-danger' : 'text-text-muted'}>{diffText}</span>
                        )}
                    </FactRow>
                    <div className="py-3">
                        {/* No run for a spend that needs a missing rate: the tick alone still says where it is judged. */}
                        <MarkBar
                            actual={row.actual === null ? 0 : atDisplayPrecision(row.actual, currency)}
                            mark={row.mark === null ? null : atDisplayPrecision(row.mark, currency)}
                            scaleMax={scaleMax}
                            noRun={row.actual === null}
                        />
                    </div>

                    <CategoryTransactions
                        ledgerId={ledgerId}
                        categoryId={row.categoryId}
                        monthKey={monthKey}
                        hasKids={hasKids}
                        currency={currency}
                        missing={row.rateUnavailable ?? []}
                    />
                </div>
            </PhoneFieldScope>
        </PhoneSheet>
    );
}
