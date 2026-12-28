import type { UpcomingOccurrence } from '@/lib/types';
import { formatLedgerDate } from '@/lib/dates';
import { formatSignedAmount, sumAmounts } from '@/lib/money';
import { estimateTitle, isEstimating } from '@/lib/reminderEstimate';
import { ApiError } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { EditorDialog } from '@/components/ui/EditorDialog';
import { PendingScope } from '@/components/ui/pending';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { Skeleton } from '@/components/ui/Skeleton';
import { TxnRowEdit } from '@/routes/ledgers/TxnRowEdit';
import { InvestmentTxnRowEdit } from '@/routes/ledgers/investment-edit/InvestmentTxnRowEdit';
import { BankTxnEditorSheet } from '@/routes/ledgers/register/bank/phone/editor/BankTxnEditorSheet';
import { HostStateSheet } from '@/routes/ledgers/register/investment/phone/HostStateSheet';
import { InvestmentTxnEditorSheet } from '@/routes/ledgers/register/investment/phone/InvestmentTxnEditorSheet';

import { loanFireBody } from './loanFireBody';
import { ReminderOccurrenceLoanSheet } from './ReminderOccurrenceLoanSheet';
import { backlogSentence, useReminderOccurrence } from './useReminderOccurrence';

/**
 * Adjust-at-post dialog (ADR-0049): left-click a reminder chip → one modal that
 * shows the occurrence's transaction PREFILLED + fully editable (reusing the
 * live bank / investment editors), with Post (commit the edits) and Skip. The
 * catch-up line is shown inline (no second dialog). Post routes to
 * /fire/bank or /fire/investment; Skip to /skip.
 *
 * On the phone layout every occurrence is a sheet, never the centred dialog: an investment
 * occurrence is the phone investment editor (InvestmentTxnEditorSheet), a bank occurrence the
 * phone bank editor (BankTxnEditorSheet), each with Skip as its footer's leading row; a managed
 * loan payment is its read-only sheet (ReminderOccurrenceLoanSheet); and the states without an
 * editor are sheets in the same frame (HostStateSheet). Until the series' detail says which kind
 * it is, the phone shows its own frame, which the editor then takes the place of.
 */
export function ReminderOccurrenceModal({ ledgerId, occ, onClose, onActed }: {
    ledgerId: string;
    occ: UpcomingOccurrence;
    onClose: () => void;
    /** Report a post-action notice (e.g. catch-up count) back to the panel. */
    onActed: (notice: string | null) => void;
}) {
    const {
        detail, payees, accounts, accountPaths, phoneHost, conflict, bank, investment,
        sourceName, currency, hasBacklog, loading, unreadable,
        fireBank, fireInvestment, skipMutation, busy, actionError, actionErrorText,
    } = useReminderOccurrence({ ledgerId, occ, onClose, onActed });

    // Skip is rendered INSIDE the editor's footer (the leading slot) so it sits
    // as a left-aligned peer of the editor's Cancel / Save — one consistent
    // action row, not a stranded extra footer.
    const skipButton = (
        <Button type="button" variant="ghost" size={phoneHost ? 'lg' : 'sm'} pending={busy}
            // A 44px target in a narrow dialog, beside the editor's own; on the phone a full-width
            // row above the footer's buttons, in the ghost button's own weight and colour.
            className={phoneHost ? 'w-full text-base' : '@max-3xl/dialog:h-control-44px'}
            onClick={() => skipMutation.mutate()}>
            Skip this occurrence
        </Button>
    );
    const subtitle = (
        <>
            {formatLedgerDate(occ.date)}
            {/* A placeholder while the reads that say the currency are in
                flight; nothing once they have answered without one (the
                body says why). */}
            {currency !== null
                ? <>
                    {' · '}
                    {/* An estimating series' amount is not the bill (mig 220). */}
                    {isEstimating(occ) ? <span title={estimateTitle(occ.estimate)}>≈</span> : null}
                    {formatSignedAmount(occ.amount, currency)}
                </>
                : loading
                    ? <> · <Skeleton className="inline-block h-fixed-12px w-fixed-80px align-middle" /></>
                    : null}
            {sourceName !== null ? ` · ${sourceName}` : ''}
        </>
    );
    // The host's own lines above the editor's fields: the catch-up warning, then the refusal.
    const backlogNote = hasBacklog ? (
        <p className={phoneHost
            ? 'rounded bg-state-warning-soft px-3 py-2.5 text-[0.8125rem] leading-[1.4] text-text-muted'
            : 'rounded bg-state-warning-soft px-3 py-2 text-xs text-text-muted'}>
            {backlogSentence(occ)}
        </p>
    ) : null;
    const actionErrorLine = actionError !== null ? (
        <p role="alert" className={phoneHost ? 'text-[0.8125rem] leading-[1.4] text-state-danger' : 'text-xs text-state-danger'}>
            {actionErrorText}
        </p>
    ) : null;

    if (phoneHost) {
        const title = occ.payee ?? 'Reminder';
        const message = 'px-6 pt-8 text-center text-[0.9375rem] leading-[1.45]';
        return (
            <>
            <PendingScope>
                {loading ? (
                    <HostStateSheet heading={title} subtitle={subtitle} onClose={onClose}>
                        <p className={`${message} text-text-subtle`}>Loading…</p>
                    </HostStateSheet>
                ) : unreadable || !detail ? (
                    <HostStateSheet heading={title} subtitle={subtitle} onClose={onClose}>
                        <p role="alert" className={`${message} text-state-danger`}>Could not load this reminder.</p>
                    </HostStateSheet>
                ) : detail.kind === 'investment' && investment && currency !== null ? (
                    <InvestmentTxnEditorSheet
                        ledgerId={ledgerId}
                        brokerageAccountId={investment.brokerageAccountId}
                        accounts={accounts}
                        currency={currency}
                        isTradeCommission={
                            accounts.find((a) => a.id === investment.brokerageAccountId)?.isTradeCommission ?? false}
                        title={title}
                        subtitle={subtitle}
                        bodyLead={backlogNote !== null || actionErrorLine !== null
                            ? <>{backlogNote}{actionErrorLine}</>
                            : undefined}
                        scrollToTopKey={actionError}
                        footerLeading={skipButton}
                        submitLabel="Post"
                        submittingLabel="Posting…"
                        // While a skip is pending Post waits on it, and reads Post.
                        submitting={fireInvestment.isPending}
                        onCancel={onClose}
                        isSaving={busy}
                        mode={{
                            kind: 'fire',
                            initialDraft: investment.draft,
                            onSubmit: (req) => fireInvestment.mutate(req),
                        }}
                    />
                ) : detail.kind === 'bank' && detail.isLoanReminder && bank && currency !== null ? (
                    <ReminderOccurrenceLoanSheet
                        title={title}
                        subtitle={subtitle}
                        bodyLead={backlogNote !== null || actionErrorLine !== null
                            ? <>{backlogNote}{actionErrorLine}</>
                            : undefined}
                        scrollToTopKey={actionError}
                        bank={bank}
                        currency={currency}
                        accounts={accounts}
                        accountPaths={accountPaths}
                        skip={skipButton}
                        pending={busy}
                        posting={fireBank.isPending}
                        // Amounts are placeholders here: the server recomputes the managed split on fire.
                        onPost={() => fireBank.mutate(loanFireBody(bank, currency, occ.date))}
                        onCancel={onClose}
                    />
                ) : detail.kind === 'bank' && bank && currency !== null ? (
                    <BankTxnEditorSheet
                        ledgerId={ledgerId}
                        mode={{
                            kind: 'new',
                            sourceAccountId: bank.sourceAccountId,
                            prefill: bank.prefill,
                            postedAt: occ.date,
                        }}
                        payees={payees}
                        accounts={accounts}
                        accountPaths={accountPaths}
                        currency={currency}
                        title={title}
                        subtitle={subtitle}
                        bodyLead={backlogNote !== null || actionErrorLine !== null
                            ? <>{backlogNote}{actionErrorLine}</>
                            : undefined}
                        scrollToTopKey={actionError}
                        footerLeading={skipButton}
                        onSaveCreate={(body) => fireBank.mutate(body)}
                        onCancel={onClose}
                        submitLabel="Post"
                        submittingLabel="Posting…"
                        // While a skip is pending Post waits on it, and reads Post.
                        submitting={fireBank.isPending}
                        isSaving={busy}
                        // A refused Post or Skip is the body's line above the fields (`actionErrorLine`),
                        // the host's own, as on the investment sheet; the footer does not say it twice.
                        saveError={null}
                    />
                ) : (
                    <HostStateSheet heading={title} subtitle={subtitle} onClose={onClose}>
                        <p role="alert" className={`${message} text-state-danger`}>
                            This reminder can't be edited (no source account / unsupported shape).
                        </p>
                    </HostStateSheet>
                )}
            </PendingScope>
            {conflict.dialog}
            </>
        );
    }

    // One group (pending.ts): a press of Skip, Post or an editor's save holds
    // every action in the dialog from the press, before `busy` has rendered.
    return (
        <>
        <PendingScope>
        <EditorDialog
            ariaLabel={`${occ.payee ?? 'Reminder'} — ${formatLedgerDate(occ.date)}`}
            title={occ.payee ?? 'Reminder'}
            subtitle={subtitle}
            onClose={onClose}
            bodyClassName="space-y-3"
        >
            {backlogNote}

            {actionErrorLine}

            {loading ? (
                <p className="py-6 text-center text-sm text-text-subtle">Loading…</p>
            ) : unreadable || !detail ? (
                // Loaded without the source's currency (no occurrence code, and
                // a source the account list does not hold) is no better than not
                // loaded: every figure below is in it.
                <p role="alert" className="py-6 text-center text-sm text-state-danger">
                    Could not load this reminder.
                </p>
            ) : detail.kind === 'bank' && detail.isLoanReminder && bank && currency !== null ? (
                <div className="space-y-3">
                    <p className="rounded bg-accent-soft px-3 py-2 text-xs text-accent">
                        <span className="font-semibold">Managed loan payment.</span>{' '}
                        The principal / interest / escrow split is computed from the loan
                        terms + the loan's balance on this payment's date, so it's shown
                        read-only. Change the schedule
                        from the loan account, or delete it on the Reminders page.
                    </p>
                    <ul className="divide-y divide-border rounded border border-border text-sm">
                        {(bank.prefill.postings ?? []).map((p, i) => (
                            <li key={i} className="flex items-center justify-between gap-2 px-3 py-1.5">
                                {/* accountPaths, not the bare name: the legs of a
                                    loan payment are the liability account plus the
                                    interest and escrow CATEGORIES, and a category's
                                    leaf is ambiguous in a flat list. The map walks
                                    parentId, so a real account — which has none —
                                    resolves to its plain name and is unaffected. */}
                                <span
                                    className="min-w-0 truncate text-text"
                                    title={p.counterpartyAccountId !== null && p.counterpartyAccountId !== undefined
                                        ? accountPaths.get(p.counterpartyAccountId)
                                        : undefined}
                                >
                                    {(p.counterpartyAccountId !== null && p.counterpartyAccountId !== undefined
                                        ? accountPaths.get(p.counterpartyAccountId)
                                        : undefined)
                                        ?? accounts.find((a) => a.id === p.counterpartyAccountId)?.name
                                        ?? 'Account'}
                                </span>
                                <span className="shrink-0 font-mono tabular-nums text-text">
                                    {formatSignedAmount(p.amount, currency)}
                                </span>
                            </li>
                        ))}
                        <li className="flex items-center justify-between gap-2 px-3 py-1.5 font-medium">
                            <span className="text-text-muted">Total</span>
                            <span className="shrink-0 font-mono tabular-nums text-text">
                                {formatSignedAmount(sumAmounts((bank.prefill.postings ?? []).map((p) => p.amount)), currency)}
                            </span>
                        </li>
                    </ul>
                    <div className="flex items-center justify-between gap-2">
                        {skipButton}
                        <div className="flex gap-2">
                            <Button type="button" variant="secondary" size="sm" onClick={onClose} pending={busy}
                                className="@max-3xl/dialog:h-control-44px">
                                Cancel
                            </Button>
                            <Button type="button" variant="primary" size="sm" pending={busy}
                                className="@max-3xl/dialog:h-control-44px"
                                // Amounts are placeholders here — the server recomputes the
                                // managed split on fire; the body just carries the counterparties.
                                onClick={() => fireBank.mutate(loanFireBody(bank, currency, occ.date))}>
                                {/* Posting… only while the post is the request in flight. */}
                                <PendingLabel pending={fireBank.isPending} label="Post" pendingLabel="Posting…" />
                            </Button>
                        </div>
                    </div>
                </div>
            ) : detail.kind === 'bank' && bank && currency !== null ? (
                <TxnRowEdit
                    ledgerId={ledgerId}
                    mode={{
                        kind: 'new',
                        sourceAccountId: bank.sourceAccountId,
                        prefill: bank.prefill,
                        postedAt: occ.date,
                    }}
                    payees={payees}
                    accounts={accounts}
                    accountPaths={accountPaths}
                    currency={currency}
                    layout="dialog"
                    onSaveCreate={(body) => fireBank.mutate(body)}
                    onCancel={onClose}
                    submitLabel="Post"
                    submittingLabel="Posting…"
                    // While a skip is pending Post waits on it, and reads Post.
                    submitting={fireBank.isPending}
                    isSaving={busy}
                    saveError={fireBank.error instanceof ApiError ? fireBank.error : null}
                    cancelOnOutsideClick={false}
                    footerLeading={skipButton}
                />
            ) : detail.kind === 'investment' && investment && currency !== null ? (
                <InvestmentTxnRowEdit
                    ledgerId={ledgerId}
                    brokerageAccountId={investment.brokerageAccountId}
                    accounts={accounts}
                    currency={currency}
                    isTradeCommission={
                        accounts.find((a) => a.id === investment.brokerageAccountId)?.isTradeCommission ?? false}
                    layout="dialog"
                    footerLeading={skipButton}
                    submitLabel="Post"
                    submittingLabel="Posting…"
                    // While a skip is pending Post waits on it, and reads Post.
                    submitting={fireInvestment.isPending}
                    onCancel={onClose}
                    isSaving={busy}
                    mode={{
                        kind: 'fire',
                        initialDraft: investment.draft,
                        onSubmit: (req) => fireInvestment.mutate(req),
                    }}
                />
            ) : (
                <p role="alert" className="py-6 text-center text-sm text-state-danger">
                    This reminder can't be edited (no source account / unsupported shape).
                </p>
            )}
        </EditorDialog>
        </PendingScope>
        {conflict.dialog}
        </>
    );
}
