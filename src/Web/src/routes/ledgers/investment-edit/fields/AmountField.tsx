import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { FIELD_ERROR_CLASS, LEADING_PAIR_CLASS, useFieldSizeClass, useFieldText } from '@/components/ui/fieldSize';
import { AMOUNT_SIGN_HINT } from '../actionLayout';
import { parseMoneyText } from './moneyText';
import type { LedgerInvestmentAction } from '@/lib/types';

interface AmountFieldProps {
    /** Current value. Null = empty input. */
    value: number | null;
    onChange: (next: number | null) => void;
    /** The brokerage's currency: the symbol, step and rounding of the input (ADR-0114
     *  D14, D15). Null while the accounts load: no symbol, nothing rounded. */
    currency: string | null;
    /** Drives the sign-hint helper text shown beneath the input
     * (e.g., "positive = income, negative = expense" for misc). */
    action: LedgerInvestmentAction;
    error?: string | null;
    /** The save is in flight: the field keeps focus and is read-only (pending.ts). */
    pending?: boolean;
    /** The Review editor's rounded-at-import note (ADR-0114 D15, as board RV-2 has it for
     *  the bank editor): the field's description, muted, under it. */
    note?: string | null;
    /** A control drawn at the input's left edge, in the same box (a phone's sign key). */
    leading?: ReactNode;
}

/**
 * Signed amount input. Used by dividend_cash (positive — dividend
 * value), transfer (sign = direction), and misc (sign = income vs
 * expense). The sign hint comes from <c>AMOUNT_SIGN_HINT</c> in
 * <c>actionLayout</c> so the per-action wording lives next to the
 * matrix, not scattered through JSX.
 */
export function AmountField({
    value, onChange, currency, action, error, pending, note, leading,
}: AmountFieldProps) {
    const inputId = useId();
    const sizeClass = useFieldSizeClass();
    const text = useFieldText();
    const signHint = AMOUNT_SIGN_HINT[action];
    const errorId = `${inputId}-error`;
    const noteId = `${inputId}-note`;
    const describedBy = [error ? errorId : null, note ? noteId : null].filter((id) => id !== null).join(' ');

    const input = (
        <MoneyInput
            id={inputId}
            currency={currency}
            value={value ?? ''}
            pending={pending}
            onValueChange={(typed) => onChange(parseMoneyText(typed))}
            wrapperClassName={leading !== undefined ? 'min-w-0 flex-1' : undefined}
            className={cn(
                'h-control-28px w-full rounded border bg-surface px-2 text-right font-mono text-xs tabular-nums',
                sizeClass,
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                error ? 'border-state-danger' : 'border-border',
                leading !== undefined && 'rounded-l-none border-l-0 focus-visible:ring-0',
            )}
            aria-invalid={!!error}
            aria-describedby={describedBy === '' ? undefined : describedBy}
        />
    );

    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs">
            <FieldLabel htmlFor={inputId}>Amount</FieldLabel>
            {leading !== undefined ? <div className={LEADING_PAIR_CLASS}>{leading}{input}</div> : input}
            {error ? (
                <span
                    id={errorId}
                    className={cn(FIELD_ERROR_CLASS, text.note)}
                >
                    {error}
                </span>
            ) : signHint ? (
                <span className={cn('text-[0.625rem] leading-tight text-text-subtle', text.note)}>
                    {signHint}
                </span>
            ) : null}
            {/* Wraps at the field's width rather than widening it: w-0 with min-w-full
                adds nothing to the field's own width. */}
            {note ? (
                <span id={noteId} className={cn('w-0 min-w-full text-right text-[0.6875rem] text-text-muted', text.note)}>
                    {note}
                </span>
            ) : null}
        </div>
    );
}
