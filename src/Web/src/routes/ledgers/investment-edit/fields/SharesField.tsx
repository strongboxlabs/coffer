import { useId } from 'react';
import { sharePlacesRefusalTail } from '../validation';
import { cn } from '@/lib/cn';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { useFieldSizeClass } from '@/components/ui/fieldSize';
import { pendingTextProps } from '@/components/ui/pending';
import { SHARES_SIGN_RULE } from '../actionLayout';
import type { LedgerInvestmentAction } from '@/lib/types';

interface SharesFieldProps {
    /** Current value. Null = empty input. */
    value: number | null;
    onChange: (next: number | null) => void;
    /** The current draft's action — drives the sign-hint helper text
     * and the input's `min` / `max` clamps. */
    action: LedgerInvestmentAction;
    error?: string | null;
    /**
     * Set while the typed count has more decimal places than the security allows.
     * Shown in place of `error`, with the security's name linking to its page,
     * where the setting is changed.
     */
    placesLimit?: { ledgerId: string; securityId: string; securityName: string; allowed: number } | null;
    /** The save is in flight: the field keeps focus and is read-only (pending.ts). */
    pending?: boolean;
}

/**
 * The security's name as a link to its page, in a new tab: following it in this one
 * would unmount the editor and lose the draft. The editor re-reads the security when
 * the window is focused again, so raising the setting there clears the message here.
 */
function SecurityPageLink({ ledgerId, securityId, name }: { ledgerId: string; securityId: string; name: string }) {
    const href = `/ledgers/${encodeURIComponent(ledgerId)}/securities/${encodeURIComponent(securityId)}`;
    return (
        <a href={href} target="_blank" rel="noopener" className="underline">
            {name}
        </a>
    );
}

/**
 * Signed shares input. The sign requirement is pinned by the action
 * (sell/sellx must be negative; buy/buyx/divr must be positive — see
 * <c>SHARES_SIGN_RULE</c>); this field accepts any sign at the input
 * level but renders a small hint so the user knows what's expected.
 * Validation (../validation.ts) enforces the sign rule at save time.
 */
export function SharesField({
    value, onChange, action, error: plainError, placesLimit, pending,
}: SharesFieldProps) {
    const error = placesLimit ? 'places' : plainError;
    const inputId = useId();
    const sizeClass = useFieldSizeClass();
    const signRule = SHARES_SIGN_RULE[action];
    // A transfer of shares is typed as the count moved, positive, whichever register
    // it is opened from: the source gives them up and the destination acquires them.
    const signHint = action === 'transfer_shares'
        ? 'positive (shares moved)'
        : signRule === 'positive'
            ? 'positive (shares acquired)'
            : signRule === 'negative'
                ? 'negative (shares disposed)'
                : null;

    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs">
            <FieldLabel htmlFor={inputId}>Shares</FieldLabel>
            <input
                id={inputId}
                type="number"
                // A stored count carries up to 12 places (NUMERIC(25,12)); a step would
                // mark one finer than it as invalid.
                step="any"
                inputMode="decimal"
                value={value ?? ''}
                placeholder="0"
                {...pendingTextProps<HTMLInputElement>(pending)}
                onChange={(e) => {
                    const v = e.target.value;
                    if (v.length === 0) {
                        onChange(null);
                    } else {
                        const n = Number(v);
                        onChange(Number.isFinite(n) ? n : null);
                    }
                }}
                className={cn(
                    'h-control-28px w-full rounded border bg-surface px-2 text-right font-mono text-xs tabular-nums',
                    sizeClass,
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                    error ? 'border-state-danger' : 'border-border',
                )}
                aria-invalid={!!error}
                aria-describedby={error ? `${inputId}-error` : undefined}
            />
            {error ? (
                <span
                    id={`${inputId}-error`}
                    className="text-[0.6875rem] leading-tight text-state-danger"
                >
                    {placesLimit ? (
                        <>
                            <SecurityPageLink
                                ledgerId={placesLimit.ledgerId}
                                securityId={placesLimit.securityId}
                                name={placesLimit.securityName}
                            />
                            {sharePlacesRefusalTail(placesLimit.allowed)}
                        </>
                    ) : error}
                </span>
            ) : signHint ? (
                <span className="text-[0.625rem] leading-tight text-text-subtle">
                    {signHint}
                </span>
            ) : null}
        </div>
    );
}
