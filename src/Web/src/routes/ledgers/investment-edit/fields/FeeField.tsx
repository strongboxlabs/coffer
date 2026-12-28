import { useId } from 'react';
import { cn } from '@/lib/cn';
import { FEE_CATEGORY_PLACEHOLDER, isCategoryEligible } from './pickerEligibility';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { FIELD_ERROR_CLASS, FIELD_HINT_CLASS, useFieldSizeClass, useFieldText } from '@/components/ui/fieldSize';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { parseMoneyText } from './moneyText';
import type {
    AccountSummary,
    FrequentCounterpartiesResponse,
} from '@/lib/types';
import { AccountCategoryPicker } from '@/components/register/AccountCategoryPicker';

/** The fee amount's width before its currency's symbol (the `w-fixed-96px` token). */
const FEE_FIGURE_WIDTH = 'var(--spacing-fixed-96px)';

interface FeeFieldProps {
    /** All accounts; the picker filters to expense-kind categories
     * (Investment Fees, Trading Commission, etc.). */
    accounts: readonly AccountSummary[];
    /** ADR-0043: most-used counterparties, pinned to the top. */
    frequent?: FrequentCounterpartiesResponse | null;
    /** Fee category id; null = no fee. */
    feeAccountId: string | null;
    onChangeFeeAccount: (next: string | null) => void;
    /** Positive number; null = no fee. Paired with `feeAccountId`:
     * the validation function enforces account ⇔ amount together. */
    feeAmount: number | null;
    onChangeFeeAmount: (next: number | null) => void;
    /** The brokerage's currency: the fee amount's symbol, step and rounding
     *  (ADR-0114 D14, D15). Null while the accounts load. */
    currency: string | null;
    /** Single error string covering the paired-presence rule
     * (rendered under the amount input). */
    error?: string | null;
    /** The save is in flight: both fields keep focus and refuse input (pending.ts). */
    pending?: boolean;
    /** Optional contextual hint (e.g., "Adds to cost basis" when
     * the brokerage's is_trade_commission flag is on). Rendered as
     * helper text under the amount when there's no error. */
    contextualHint?: string | null;
}

/**
 * The Fee pair's frame, one for every layout: the caption "Fee (optional)", a row holding a
 * category control and the amount input, and under it the paired rule's one error, else the
 * hint. The amount input, its ids and aria wiring, and the two lines under it are written here
 * once; a layout supplies only the category control (the desktop's picker, the phone's
 * sheet-opening row) and how the row is laid out.
 */
export function FeeFieldFrame({
    categoryControl, rowClassName, rowStyle, amountWrapperClassName, amountClassName, figureWidth,
    amountCaption, currency, amount, onChangeAmount, error, hint, pending,
}: {
    /** The category control, placed first in the row. */
    categoryControl: React.ReactNode;
    rowClassName: string;
    rowStyle?: React.CSSProperties;
    /** The amount's wrapper, which places the field in the row. */
    amountWrapperClassName: string;
    /** Added to the amount input's own classes. */
    amountClassName?: string;
    /** The amount's fixed width before its symbol; none lets the row's track size it. */
    figureWidth?: string;
    /** A visible line above the amount input, in a layout that names each control. */
    amountCaption?: React.ReactNode;
    currency: string | null;
    amount: number | null;
    onChangeAmount: (next: number | null) => void;
    error?: string | null;
    hint?: string | null;
    pending?: boolean;
}) {
    const amountId = useId();
    const sizeClass = useFieldSizeClass();
    const { note } = useFieldText();
    const amountInput = (
        <MoneyInput
            id={amountId}
            currency={currency}
            min="0"
            value={amount ?? ''}
            pending={pending}
            onValueChange={(text) => onChangeAmount(parseMoneyText(text))}
            wrapperClassName={amountWrapperClassName}
            // A fixed figure width leaves room for the symbol: a three-character
            // symbol would otherwise cut an ordinary fee short (ADR-0114 D14).
            figureWidth={figureWidth}
            aria-label="Fee amount"
            aria-invalid={!!error}
            aria-describedby={error ? `${amountId}-error` : undefined}
            className={cn(
                'h-control-28px rounded border bg-surface px-2 text-right font-mono text-xs tabular-nums',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                error ? 'border-state-danger' : 'border-border',
                sizeClass,
                amountClassName,
            )}
        />
    );
    return (
        <fieldset className="flex min-w-0 flex-col gap-1 text-xs">
            <FieldLabel htmlFor={amountId}>Fee (optional)</FieldLabel>
            <div className={rowClassName} style={rowStyle}>
                {categoryControl}
                {amountCaption === undefined ? amountInput : (
                    <div className="flex min-w-0 flex-col gap-1">
                        {amountCaption}
                        {amountInput}
                    </div>
                )}
            </div>
            {error ? (
                <span
                    id={`${amountId}-error`}
                    className={cn(FIELD_ERROR_CLASS, note)}
                >
                    {error}
                </span>
            ) : hint ? (
                <span className={cn(FIELD_HINT_CLASS, note)}>
                    {hint}
                </span>
            ) : null}
        </fieldset>
    );
}

/**
 * Combined fee category + fee amount widget. Optional on every
 * action except `transfer` (which doesn't carry a fee per
 * ADR-0027). Layout: category picker on the left (the shared
 * {@link AccountCategoryPicker}, ADR-0043 — expense categories,
 * grouped, frequent-pinned), amount input on the right.
 */
export function FeeField({
    accounts, frequent, feeAccountId, onChangeFeeAccount,
    feeAmount, onChangeFeeAmount, currency, error, pending, contextualHint,
}: FeeFieldProps) {
    // Kind is DISCLOSED, not filtered (ADR-0017): isCategoryEligible. A fee is normally an
    // expense category and the picker says so on every row, but what makes this leg a
    // fee is its posting_role — stamped from the header, netted against return
    // on the standard net-of-fees basis — not the kind of the category it faces.
    // Filtering by kind here prevented nothing that matters and blocked
    // categories a user may legitimately want, including the 'adjustment' kind
    // added by mig 224.
    return (
        <FeeFieldFrame
            categoryControl={(
                <div className="min-w-0 flex-1">
                    <AccountCategoryPicker
                        accounts={accounts}
                        isEligible={isCategoryEligible}
                        frequent={frequent}
                        valueId={feeAccountId}
                        onChangeId={onChangeFeeAccount}
                        placeholder={FEE_CATEGORY_PLACEHOLDER}
                        ariaLabel="Fee category"
                        pending={pending}
                    />
                </div>
            )}
            rowClassName="flex min-w-0 items-start gap-2"
            amountWrapperClassName="shrink-0"
            // 96px for the figure, plus the symbol's room.
            figureWidth={FEE_FIGURE_WIDTH}
            currency={currency}
            amount={feeAmount}
            onChangeAmount={onChangeFeeAmount}
            error={error}
            hint={contextualHint}
            pending={pending}
        />
    );
}
