import { useId, type ReactNode } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import {
    FIELD_ERROR_CLASS, LEADING_PAIR_CLASS, useFieldSizeClass, useFieldText,
} from '@/components/ui/fieldSize';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { cn } from '@/lib/cn';
import { currencyAffix } from '@/lib/money';

import { Mixed } from '../../../../home/Money';
import { signedFigureText } from '../../../../bank-edit/bankSummary';
import type { PostingDraft } from '../../../../bank-edit/postingDraft';
import { SignKey } from '../../../investment/phone/editor/SignKey';
import { signedTextFigure } from '../../../investment/phone/editor/useSignedFigure';

/**
 * A bank posting's Amount on a phone: the box holds the figure's size alone, a sign key at its
 * left edge holds its sign (ADR-0134 D5), and the key reads and writes the posting's one signed
 * text through `bank-edit/signedAmount.ts`. An empty Amount starts on the minus (money out): the
 * key keeps the sign last chosen until a figure is typed. A negative figure is red, a credit
 * plain, a blank or a zero never red. A typed minus is ignored.
 *
 * The same field is the one-posting editor's Amount and a split line sheet's Amount, so `label`
 * names it ("Amount": the sign key's own name is "Amount sign: negative").
 */
export function BankAmountField({
    posting, currency, onPatch, error, invalid = false, note, pending, describedBy,
}: {
    posting: Pick<PostingDraft, 'amount' | 'blankPositive'>;
    /** The currency this posting's Amount is typed and rounded in (`editor.currencyOf`). */
    currency: string;
    /** What a keystroke or the key writes back to the posting. */
    onPatch: (patch: Pick<PostingDraft, 'amount' | 'blankPositive'>) => void;
    /** A sentence under the field, in the error colour. */
    error?: string | null;
    /** The field is marked as wrong (a red edge) without a sentence of its own. */
    invalid?: boolean;
    /** The rounded-at-import note, muted under the field (Review only). */
    note?: string | null;
    pending: boolean;
    /** The id of a line that describes the field too (a pre-edit balance hint). */
    describedBy?: string;
}) {
    const inputId = useId();
    const errorId = useId();
    const noteId = useId();
    const sizeClass = useFieldSizeClass();
    const text = useFieldText();
    const signed = signedTextFigure(posting, onPatch);
    const bad = invalid || Boolean(error);
    const described = [error ? errorId : null, note ? noteId : null, describedBy ?? null]
        .filter((s): s is string => s !== null)
        .join(' ');
    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs">
            <FieldLabel htmlFor={inputId}>Amount</FieldLabel>
            <div className={LEADING_PAIR_CLASS}>
                <SignKey
                    label="Amount"
                    negative={signed.negative}
                    onFlip={signed.flip}
                    pending={pending}
                    invalid={bad}
                />
                <MoneyInput
                    id={inputId}
                    currency={currency}
                    value={signed.magnitude}
                    pending={pending}
                    onValueChange={signed.onType}
                    wrapperClassName="min-w-0 flex-1"
                    aria-invalid={bad || undefined}
                    aria-describedby={described === '' ? undefined : described}
                    className={cn(
                        'h-control-28px w-full rounded rounded-l-none border border-l-0 bg-surface px-2 text-right font-mono text-xs tabular-nums',
                        'focus-visible:outline-none focus-visible:ring-0',
                        'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                        bad ? 'border-state-danger' : 'border-border',
                        signed.red ? 'text-state-danger' : 'text-text',
                        sizeClass,
                    )}
                />
            </div>
            {error ? (
                <span id={errorId} className={cn(FIELD_ERROR_CLASS, text.note)}>{error}</span>
            ) : null}
            {note ? (
                <span id={noteId} className={cn('w-0 min-w-full text-right text-[0.6875rem] text-text-muted', text.note)}>
                    {note}
                </span>
            ) : null}
        </div>
    );
}

/**
 * The split's Amount: the read-only sum of its lines, in the one currency they are all in, or the
 * "mixed" marker across currencies (ADR-0114 D7), under the desktop's hint. It is a figure, not a
 * field: nothing is typed in it, so it has no sign key.
 */
export function BankSumField({
    total, currency, balance,
}: {
    /** The lines' sum; null across currencies. */
    total: number | null;
    currency: string;
    /** The pre-edit balance hint, drawn under the sum when the host asks for it. */
    balance?: ReactNode;
}) {
    const id = useId();
    const hintId = useId();
    const text = useFieldText();
    const sizeClass = useFieldSizeClass();
    const affix = currencyAffix(currency);
    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs">
            <FieldLabel htmlFor={id}>Amount</FieldLabel>
            <output
                id={id}
                aria-label="Amount, the sum of the lines"
                aria-describedby={total === null ? undefined : hintId}
                className={cn(
                    'flex w-full items-center gap-2 rounded border border-border bg-surface-muted px-2 font-mono tabular-nums',
                    sizeClass,
                )}
            >
                {total !== null && affix?.position === 'before' ? (
                    <span aria-hidden className="text-text-subtle">{affix.symbol}</span>
                ) : null}
                <span className={cn('min-w-0 flex-1 truncate text-right', total !== null && total < 0 ? 'text-state-danger' : 'text-text')}>
                    {total === null ? <Mixed /> : signedFigureText(total, currency)}
                </span>
                {total !== null && affix?.position === 'after' ? (
                    <span aria-hidden className="text-text-subtle">{affix.symbol}</span>
                ) : null}
            </output>
            {total === null ? null : (
                <span id={hintId} className={cn('text-[0.625rem] leading-tight text-text-subtle', text.note)}>
                    Sum of postings (saved as the transaction total)
                </span>
            )}
            {balance}
        </div>
    );
}
