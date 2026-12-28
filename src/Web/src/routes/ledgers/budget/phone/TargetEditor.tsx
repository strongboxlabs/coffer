import { useId, useState } from 'react';

import { Button } from '@/components/ui/Button';
import { CAPTION_CASE_CLASS, PHONE_FIELD, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { cn } from '@/lib/cn';
import { amountText } from '@/lib/money';
import type { BudgetCategoryRow } from '@/lib/types';

import { budgetRowFigures } from '../budgetRowFigures';
import { decideTargetCommit } from '../targetCommit';

/** The hint for a negative figure: the API's own sentence (the desktop returns silently, so it has none to borrow). */
export const NEGATIVE_TARGET_WORDS = 'A target cannot be negative. Zero is allowed, and means spending nothing here.';

/** What a stored target reads under its field: the desktop's hover words for a target a person typed. */
const TYPED_BASIS = 'Your target. Clear it to go back to the usual.';

/**
 * The one write the phone Budget makes: one category's target for the month, from its sheet
 * (ADR-0135 D4). The desktop commits on Enter, on blur and on Escape; a thumb has none of those, so
 * the phone says what it will do in two buttons. "Save target" is on only for a figure that is new
 * and valid (the desktop's own rule, `decideTargetCommit`, the same for both layouts): an empty field,
 * a figure equal to the stored one and a negative one leave it off, and clearing is "Clear target"'s
 * job alone, drawn only where a target is stored.
 *
 * THE VERSION IS THE ONE THE SHEET OPENED ON (ADR-0126). It is read once, when the editor mounts, so
 * a refetch while someone types (another writer's change, a conflict that was settled) never
 * moves the version a Save names: that conflict must surface, not be overwritten. The field is
 * seeded once too, with every digit the stored figure carries, so a visit that changes nothing sends nothing.
 *
 * A target stored in another currency whose rate for the month is missing opens EMPTY (there is no
 * figure to edit) and says why; Clear target is offered for it. A refusal the server gives prints
 * under the buttons and the sheet stays open.
 */
export function TargetEditor({
    row,
    currency,
    usualWords,
    notice,
    pending,
    onSave,
    onClear,
}: {
    row: BudgetCategoryRow;
    /** The reporting currency, which a target is typed in and stored in (ADR-0114 D12). */
    currency: string;
    /** What an unset target is (the By category caption's sentence), printed under a field that holds none. */
    usualWords: string;
    /** The line a refused write left for the month showing, or null. */
    notice: string | null;
    /** A write is in flight: both buttons refuse a press and the field is read-only. */
    pending: boolean;
    onSave: (amount: number, version: number) => void;
    onClear: (version: number) => void;
}) {
    const figures = budgetRowFigures(row, currency);
    const [draft, setDraft] = useState(() => (row.target !== null ? amountText(row.target, currency) : ''));
    const [openedVersion] = useState(() => row.targetVersion ?? 0);
    const hintId = useId();

    // What the text comes to, by the rule the desktop's field commits by. A negative figure is told
    // so; text that is not a number reads as the empty field (a number input hands over '' for it).
    const verdict = decideTargetCommit(draft, 'blur', row, currency, openedVersion);
    const unchanged = verdict.kind !== 'set';
    const negative = verdict.kind === 'keep' && verdict.reason === 'negative';

    const hint = negative ? NEGATIVE_TARGET_WORDS
        : figures.unconverted ? `This target is in ${row.targetCurrencyCode} and has no rate for this month.`
            : figures.typed ? TYPED_BASIS : usualWords;

    return (
        // 6px between the caption, the field and its basis line; the block closes on the sheet's hairline,
        // as the read-only Target row does, so the Difference row below it starts on a line.
        <div className="flex flex-col gap-1.5 border-b border-border/50 py-3">
            <label
                htmlFor={`${hintId}-field`}
                className={cn('block font-semibold text-text-muted', CAPTION_CASE_CLASS, PHONE_FIELD_TEXT.label)}
            >
                Target
            </label>
            <MoneyInput
                id={`${hintId}-field`}
                currency={currency}
                min="0"
                value={draft}
                onValueChange={setDraft}
                aria-label={`Target for ${row.name}`}
                aria-describedby={hintId}
                pending={pending}
                className={cn(
                    PHONE_FIELD,
                    'w-full rounded border border-border bg-surface text-right font-mono tabular-nums',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                )}
            />
            <p
                id={hintId}
                className={cn(negative ? 'text-state-danger' : 'text-text-muted', PHONE_FIELD_TEXT.note)}
            >
                {hint}
            </p>
            <div className="space-y-2 pt-2">
                <Button
                    size="touch"
                    className="w-full"
                    pending={pending}
                    disabled={unchanged}
                    onClick={() => {
                        if (verdict.kind === 'set') onSave(verdict.amount, verdict.version);
                    }}
                >
                    Save target
                </Button>
                {figures.typed ? (
                    <Button
                        variant="secondary"
                        size="touch"
                        className="w-full"
                        pending={pending}
                        onClick={() => onClear(openedVersion)}
                    >
                        Clear target
                    </Button>
                ) : null}
            </div>
            {notice !== null ? (
                <p role="alert" className={cn('mt-0.5 text-state-danger', PHONE_FIELD_TEXT.note)}>{notice}</p>
            ) : null}
        </div>
    );
}
