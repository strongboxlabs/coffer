import { useRef, type ReactNode } from 'react';

import type { AccountSummary } from '@/lib/types';
import { formatSignedAmount, sumAmounts } from '@/lib/money';
import { EditorFooter } from '@/routes/ledgers/register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '@/routes/ledgers/register/investment/phone/editor/EditorSheetFrame';

import type { LoanPrefill } from './loanFireBody';

/**
 * A managed loan payment's Post or skip… on a phone (ADR-0049, ADR-0078): the read-only sheet in
 * the editor sheets' frame. The banner, the template's legs as rows (the account or category,
 * then the signed amount), a Total row, and a footer of Skip this occurrence, Cancel and Post.
 * There are no fields: the principal / interest / escrow split is computed by the server from the
 * loan's terms and balance on the payment's date, so what Post sends is `loanFireBody`'s, the
 * body the desktop dialog sends. The host owns the requests: `onPost` is its post, `skip` is its
 * Skip button.
 */
export function ReminderOccurrenceLoanSheet({
    title, subtitle, bodyLead, scrollToTopKey, bank, currency, accounts, accountPaths,
    skip, pending, posting, onPost, onCancel,
}: {
    title: string;
    subtitle: ReactNode;
    /** The host's own lines above the body: the catch-up note, a refused Post's line. */
    bodyLead?: ReactNode;
    scrollToTopKey?: unknown;
    bank: LoanPrefill;
    currency: string;
    accounts: readonly AccountSummary[];
    accountPaths: ReadonlyMap<string, string>;
    /** The Skip button, drawn as the footer's leading row. */
    skip: ReactNode;
    /** Any request of the sheet is in flight: every action in it holds. */
    pending: boolean;
    /** The post itself is the request in flight: Post reads "Posting…". */
    posting: boolean;
    onPost: () => void;
    onCancel: () => void;
}) {
    const saveRef = useRef<HTMLButtonElement | null>(null);
    const legs = bank.prefill.postings ?? [];
    return (
        <EditorSheetFrame
            title={title}
            subtitle={subtitle}
            pending={pending}
            onClose={onCancel}
            bodyLead={bodyLead}
            scrollToTopKey={scrollToTopKey}
            bodySections={(
                <>
                    <p className="rounded bg-accent-soft px-3 py-2.5 text-[0.8125rem] leading-[1.4] text-accent">
                        <span className="font-semibold">Managed loan payment.</span>{' '}
                        The principal / interest / escrow split is computed from the loan
                        terms + the loan's balance on this payment's date, so it's shown
                        read-only. Change the schedule
                        from the loan account, or delete it on the Reminders page.
                    </p>
                    <ul className="divide-y divide-border rounded border border-border text-[0.9375rem]">
                        {legs.map((p, i) => {
                            // accountPaths, not the bare name: a leg of a loan payment is the
                            // liability account or an interest or escrow CATEGORY, and a
                            // category's leaf is ambiguous in a flat list.
                            const named = p.counterpartyAccountId !== null && p.counterpartyAccountId !== undefined
                                ? accountPaths.get(p.counterpartyAccountId) : undefined;
                            return (
                                <li key={i} className="flex min-h-fixed-52px items-center justify-between gap-3 px-3 py-2">
                                    <span className="min-w-0 break-words text-text">
                                        {named ?? accounts.find((a) => a.id === p.counterpartyAccountId)?.name ?? 'Account'}
                                    </span>
                                    <span className="shrink-0 font-mono tabular-nums text-text">
                                        {formatSignedAmount(p.amount, currency)}
                                    </span>
                                </li>
                            );
                        })}
                        <li className="flex min-h-fixed-52px items-center justify-between gap-3 px-3 py-2 font-medium">
                            <span className="text-text-muted">Total</span>
                            <span className="shrink-0 font-mono tabular-nums text-text">
                                {formatSignedAmount(sumAmounts(legs.map((p) => p.amount)), currency)}
                            </span>
                        </li>
                    </ul>
                </>
            )}
            footer={(
                <EditorFooter
                    reasons={[]}
                    summary={null}
                    saveError={null}
                    leading={skip}
                    onCancel={onCancel}
                    onSave={onPost}
                    saveRef={saveRef}
                    saveLabel="Post"
                    savingLabel="Posting…"
                    saveBlocked={false}
                    pending={pending}
                    submittingNow={posting}
                />
            )}
        />
    );
}
