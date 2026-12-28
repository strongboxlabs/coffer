import { useCallback, useId } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { FIELD_ERROR_CLASS, useFieldSizeClass, useFieldText } from '@/components/ui/fieldSize';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { cn } from '@/lib/cn';
import { secondAmountCaption, secondAmountName, type SecondAmountSide } from '@/lib/secondAmount';

import { useBankSecondAmount } from '../../../../bank-edit/hooks/useBankSecondAmount';
import type { PostingDraft } from '../../../../bank-edit/postingDraft';

/**
 * A posting's second amount on a phone (ADR-0114 D14): the other account's own figure, "Received"
 * or "Sent", stacked under Amount and drawn like it, with the derived rate line under it. It has no
 * sign key: its sign is always the opposite of Amount's, so a typed minus is ignored and the figure
 * shows the minus the money it sent carries. It exists only while the counterparty is a real
 * account in another currency, and is dropped when the counterparty changes (the model's
 * `withCounterparty`).
 *
 * Behaviour is `useBankSecondAmount`'s, the desktop's own: this draws it.
 */
export function BankSecondAmount({
    ledgerId, posting, side, currency, date, pending, onPatch, invalid = false, error,
}: {
    ledgerId: string;
    posting: PostingDraft;
    side: SecondAmountSide;
    /** Amount's currency, the source posting's. */
    currency: string;
    /** The entry's date, `yyyy-MM-dd`. */
    date: string;
    pending: boolean;
    onPatch: (fields: Partial<PostingDraft>) => void;
    invalid?: boolean;
    error?: string | null;
}) {
    const inputId = useId();
    const rateId = useId();
    const errorId = useId();
    const sizeClass = useFieldSizeClass();
    const text = useFieldText();
    const { line, display, onValueChange, tone } = useBankSecondAmount({
        ledgerId, posting, side, currency, date, pending, onPatch,
    });
    const name = secondAmountName(side);
    const bad = invalid || Boolean(error);
    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs" title={name}>
            <FieldLabel htmlFor={inputId}>{secondAmountCaption(side.direction)}</FieldLabel>
            <MoneyInput
                id={inputId}
                currency={side.currency}
                value={display}
                pending={pending}
                aria-label={name}
                aria-describedby={error ? `${errorId} ${rateId}` : rateId}
                aria-invalid={bad || undefined}
                onValueChange={onValueChange}
                className={cn(
                    'h-control-28px w-full rounded border bg-surface px-2 text-right font-mono text-xs tabular-nums',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                    bad ? 'border-state-danger' : 'border-border',
                    tone,
                    sizeClass,
                )}
            />
            {error ? <span id={errorId} className={cn(FIELD_ERROR_CLASS, text.note)}>{error}</span> : null}
            <span id={rateId} className={cn('text-[0.625rem] leading-tight tabular-nums text-text-subtle', text.note)}>
                {line}
            </span>
        </div>
    );
}

/**
 * The second amount's prefill for a split line whose sheet is closed, drawn as nothing. The
 * prefill (the amount at the derived rate, following Amount and the date) runs only while a
 * `useBankSecondAmount` is mounted, and a line's field is mounted only inside its open sheet:
 * without this a Date changed with the sheets closed would leave the second amount stale, and a
 * line sheet closed before its answer came in would leave it blank and required. One of these is
 * mounted for every line that carries a second amount, beside the cards, so a line's figure is
 * as the desktop's always-mounted field makes it. It writes what the open field writes (same
 * hook, same value), so the two together are idempotent.
 */
export function SecondAmountPrefill({
    ledgerId, posting, side, currency, date, patchPosting,
}: {
    ledgerId: string;
    posting: PostingDraft;
    side: SecondAmountSide;
    currency: string;
    date: string;
    /** The model's `patchPosting`, of stable identity. */
    patchPosting: (key: string, fields: Partial<PostingDraft>) => void;
}) {
    const { key } = posting;
    const onPatch = useCallback((fields: Partial<PostingDraft>) => patchPosting(key, fields), [patchPosting, key]);
    useBankSecondAmount({ ledgerId, posting, side, currency, date, pending: false, onPatch });
    return null;
}
