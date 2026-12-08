import { useCallback, useId } from 'react';
import type {
    AccountSummary,
    FrequentCounterpartiesResponse,
} from '@/lib/types';
import { AccountCategoryPicker } from '@/components/register/AccountCategoryPicker';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { useFieldSizeClass } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

// Account types eligible as transfer source/destination: every
// account type except the current brokerage itself. Categories ARE
// included (ADR-0002: categories are accounts) — MD routinely targets
// a category with an investment transfer leg (e.g. a SellXfr whose
// proceeds book to "Investment Fees"); the server accepts any
// in-ledger active account as the transfer target.
const TRANSFER_ELIGIBLE_TYPES = new Set([
    'bank',
    'credit_card',
    'cash',
    'asset',
    'liability',
    'investment',
    'loan',
    'category',
]);

interface TransferFieldProps {
    /** All accounts in the ledger; the picker filters to eligible
     * transfer targets and excludes the current brokerage. */
    accounts: readonly AccountSummary[];
    /** ADR-0043: most-used counterparties, pinned to the top. */
    frequent?: FrequentCounterpartiesResponse | null;
    /** Excluded from the picker so the user can't pick a
     * self-transfer by accident. */
    brokerageAccountId: string | null;
    valueId: string | null;
    onChangeId: (next: string | null) => void;
    error?: string | null;
    /** The save is in flight: the picker keeps focus and refuses input (pending.ts). */
    pending?: boolean;
    /** transfer_shares (ADR-0065): the destination must be another
     * investment account (shares move holdings → holdings). When true
     * the picker shows only investment accounts. */
    restrictToInvestment?: boolean;
}

/**
 * Transfer-destination picker for actions whose layout includes a
 * transfer slot (buyx / sellx / divx / transfer / transfer_shares).
 * For the cash-transfer actions it offers mixed accounts + categories
 * via the shared {@link AccountCategoryPicker} (ADR-0043); for the
 * in-kind transfer_shares it narrows to investment accounts only
 * (shares can only move to a holdings-bearing account). Always
 * excludes the current brokerage.
 */
export function TransferField({
    accounts, frequent, brokerageAccountId, valueId, onChangeId, error, pending,
    restrictToInvestment = false,
}: TransferFieldProps) {
    const isEligible = useCallback(
        (a: AccountSummary) =>
            a.isActive
            && (restrictToInvestment
                ? a.accountType === 'investment'
                : TRANSFER_ELIGIBLE_TYPES.has(a.accountType))
            && a.id !== brokerageAccountId,
        [brokerageAccountId, restrictToInvestment],
    );
    return (
        <AccountCategoryPicker
            accounts={accounts}
            isEligible={isEligible}
            frequent={frequent}
            valueId={valueId}
            onChangeId={onChangeId}
            label={restrictToInvestment ? 'Transfer shares to' : 'Transfer to / from'}
            placeholder={restrictToInvestment ? 'Investment account…' : 'Account or category…'}
            ariaLabel="Transfer destination"
            error={error}
            pending={pending}
        />
    );
}

/**
 * A transfer of shares' source brokerage, read-only, beside "Transfer shares to"
 * when the transfer is opened from its destination's register (ADR-0119 D14). The
 * source is where the shares leave and where the lots are read; the register's own
 * account is the destination the picker holds. It is read-only because the editor
 * picks no brokerage anywhere: a new transfer's source is the register it is entered
 * in, and a Duplicate keeps the original's source, wherever it is duplicated from.
 */
export function TransferSourceField({ name }: { name: string }) {
    const inputId = useId();
    const sizeClass = useFieldSizeClass();
    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs">
            <FieldLabel htmlFor={inputId}>From</FieldLabel>
            <input
                id={inputId}
                type="text"
                readOnly
                value={name}
                title={name}
                className={cn(
                    'h-control-28px w-full truncate rounded border border-border bg-surface-muted px-2 text-xs text-text-muted',
                    sizeClass,
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                )}
            />
        </div>
    );
}
