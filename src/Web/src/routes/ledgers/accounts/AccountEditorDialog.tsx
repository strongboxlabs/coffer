import { Link } from '@tanstack/react-router';

import type { AccountSummary, RelabelMergedInto } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Modal } from '@/components/ui/Modal';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { AccountCategoryPicker } from '@/components/register/AccountCategoryPicker';
import { TwoAmountDone } from '@/components/TwoAmountDone';
import { cn } from '@/lib/cn';
import { formatLedgerDate } from '@/lib/dates';
import { MoneyInput } from '@/components/ui/MoneyInput';
import {
    ACCOUNT_TYPES, CATEGORY_KIND_LABELS, cadenceLabel, isDefaultCategoryEligible,
} from './accountEditorModel';
import { useAccountEditor } from './useAccountEditor';

// Account editor (ADR-0050) — create + edit, all real account types. Modeled
// on ConfirmDialog's overlay (controlled visibility, Esc + backdrop dismiss);
// modern-web idioms per ADR-0023 (sectioned, labels above inputs, inline
// error, [Cancel] [Save] footer). On edit it fetches the full account detail
// to prefill the metadata the list omits. Slice 3 adds opening balance +
// opened-on, and a Loan Terms block (required on loan accounts) with a live
// amortization preview computed server-side (single source of truth).
// The state machine (fields, reads, saves, refusals) is `useAccountEditor`, which the phone's
// sheet draws as well; this file is the desktop's drawing of it.

const sectionClass = 'text-[0.625rem] font-semibold uppercase tracking-wider text-text-subtle';

const inputClass =
    'mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
/** A money input's look: the field's own, with the top margin on MoneyInput's wrapper,
 *  so the symbol centres on the field and not on the margin above it. */
const moneyInputClass = cn(inputClass, 'mt-0');

/** A link to one transaction a refused pair's row was merged into: its register, at it,
 *  in the Hidden view for a hidden one (ADR-0072 D1). Reads as the consistency check's
 *  transaction lines do: account · date · payee. */
export function MergedIntoLink({ ledgerId, item }: { ledgerId: string; item: RelabelMergedInto }) {
    const text = [item.account, formatLedgerDate(item.date), item.payee]
        .filter((part): part is string => part !== null && part !== '')
        .join(' · ');
    return (
        <Link
            to="/ledgers/$ledgerId/accounts/$accountId"
            params={{ ledgerId, accountId: item.accountId }}
            search={{ focus: item.headerId, ...(item.hidden ? { status: 'hidden' as const } : {}) }}
            className="font-medium underline underline-offset-2 hover:opacity-80"
        >
            {text}
        </Link>
    );
}

export interface AccountEditorDialogProps {
    ledgerId: string;
    /** null = create mode; a summary = edit mode. */
    account: AccountSummary | null;
    onClose: () => void;
    /** Fired after a successful save (the dialog already invalidated the
     *  accounts cache; this lets the host react). */
    onSaved: () => void;
}

export function AccountEditorDialog({ ledgerId, account, onClose, onSaved }: AccountEditorDialogProps) {
    const {
        isEdit, title, isBank, isCategory, isLoan, isInvestment, numberLabel,
        name, setName, accountType, setAccountType, categoryKind, setCategoryKind,
        institution, setInstitution, currency, setCurrency,
        accountNumber, setAccountNumber, routingNumber, setRoutingNumber, website, setWebsite,
        notes, setNotes, openingBalance, setOpeningBalance, openedOn, setOpenedOn,
        taxStatus, setTaxStatus, countsInNetWorth, setCountsInNetWorth,
        dividendCategory, setDividendCategory, feeCategory, setFeeCategory,
        ltPrincipal, setLtPrincipal, ltRate, setLtRate, ltCount, setLtCount, ltPpy, setLtPpy,
        ltEscrow, setLtEscrow, ltFirstPayment, setLtFirstPayment, ltInterest, setLtInterest,
        ltEscrowAcct, setLtEscrowAcct, ltComputed, setLtComputed, ltFixed, setLtFixed,
        currencyOptions, pickerAccounts, preview, money,
        managedReminder, remSource, setRemSource, remStart, setRemStart, remError,
        setupReminder, setupReminderPending,
        detailLoading, detailFailed, detailFetching, retryDetail,
        handleSave, submitting, error, mergedInto, becameTwoAmount, conflictDialog,
    } = useAccountEditor({ ledgerId, account, onClose, onSaved });

    // The saved currency change left transfers keeping two amounts: the same dialog, its
    // title as it was, with the line and Done in place of the form (ADR-0114 D13).
    if (becameTwoAmount > 0) {
        return (
            <Modal open onClose={onClose} titleId="account-editor-title" className="max-w-md">
                <div className="relative flex max-h-[90vh] flex-col overflow-y-auto p-5">
                    <h2 id="account-editor-title" className="mb-3 text-base font-semibold text-text">
                        {title}
                    </h2>
                    <TwoAmountDone count={becameTwoAmount} onDone={onClose} />
                </div>
            </Modal>
        );
    }

    return (
        <>
        <Modal open onClose={onClose} titleId="account-editor-title" className="max-w-md">
            <div className="relative flex max-h-[90vh] flex-col overflow-y-auto p-5">
                <h2 id="account-editor-title" className="mb-3 text-base font-semibold text-text">
                    {title}
                </h2>

                <p className={sectionClass}>Identity</p>
                <div className="mt-1 mb-3 space-y-3">
                    <div className="block">
                        <FieldLabel htmlFor="acct-name">Name</FieldLabel>
                        <input id="acct-name" className={inputClass} value={name}
                            onChange={(e) => setName(e.target.value)} />
                    </div>

                    <div className="block">
                        <FieldLabel htmlFor="acct-type">Type</FieldLabel>
                        {isEdit ? (
                            <input
                                id="acct-type"
                                className={cn(inputClass, 'cursor-not-allowed text-text-muted')}
                                value={ACCOUNT_TYPES.find((t) => t.value === accountType)?.label ?? accountType}
                                title="Account type can't be changed after creation"
                                readOnly disabled
                            />
                        ) : (
                            <select id="acct-type" className={inputClass} value={accountType}
                                onChange={(e) => setAccountType(e.target.value)}>
                                {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                            </select>
                        )}
                    </div>

                    {isCategory ? (
                        <div className="block">
                            <FieldLabel htmlFor="acct-kind">Kind</FieldLabel>
                            {isEdit ? (
                                // READ-ONLY once the category exists (ADR-0017).
                                // Changing a kind does not edit a label: it moves
                                // every posting in the category between the spending
                                // and income totals, for all of its history, with no
                                // record. The server refuses it. Showing an editable
                                // control that always fails would be worse than
                                // showing none — so this matches the Type field above,
                                // which is immutable for the same reason.
                                <input
                                    id="acct-kind"
                                    className={cn(inputClass, 'cursor-not-allowed text-text-muted')}
                                    value={CATEGORY_KIND_LABELS[categoryKind ?? ''] ?? categoryKind ?? ''}
                                    title={"A category's kind can't be changed. Create one of the kind "
                                        + 'you want and merge this into it.'}
                                    readOnly disabled
                                />
                            ) : (
                                <select id="acct-kind" className={inputClass} value={categoryKind ?? 'expense'}
                                    onChange={(e) => setCategoryKind(e.target.value)}>
                                    <option value="expense">Expense</option>
                                    <option value="income">Income</option>
                                    {/* mig 224 / ADR-0017 — neither income nor
                                        expense: a house marked up, a retirement
                                        balance reconciled. Falls out of all three
                                        reporting measures by construction. */}
                                    <option value="adjustment">Adjustment</option>
                                </select>
                            )}
                        </div>
                    ) : (
                        <>
                            <div className="block">
                                <FieldLabel htmlFor="acct-institution">Institution</FieldLabel>
                                <input id="acct-institution" className={inputClass} value={institution}
                                    placeholder="(optional)" onChange={(e) => setInstitution(e.target.value)} />
                            </div>
                            <div className="block">
                                <FieldLabel htmlFor="acct-number">{numberLabel}</FieldLabel>
                                <input id="acct-number" className={inputClass} value={accountNumber}
                                    placeholder="(optional)" onChange={(e) => setAccountNumber(e.target.value)} />
                            </div>
                            {isBank ? (
                                <div className="block">
                                    <FieldLabel htmlFor="acct-routing">Routing number</FieldLabel>
                                    <input id="acct-routing" className={inputClass} value={routingNumber}
                                        placeholder="(optional)" onChange={(e) => setRoutingNumber(e.target.value)} />
                                </div>
                            ) : null}
                            {isEdit ? (
                                <div className="block">
                                    <FieldLabel htmlFor="acct-tax-status">Tax treatment</FieldLabel>
                                    <select id="acct-tax-status" className={inputClass} value={taxStatus}
                                        onChange={(e) => setTaxStatus(e.target.value)}>
                                        <option value="">(unspecified)</option>
                                        <option value="taxable">Taxable</option>
                                        <option value="tax_deferred">Tax-deferred (401k, IRA)</option>
                                        <option value="tax_free">Tax-free (Roth)</option>
                                        <option value="other">Other (529, HSA)</option>
                                    </select>
                                </div>
                            ) : null}
                            {isInvestment ? (
                                // FU-055: the categories a new dividend and a typed fee start on.
                                // They prefill the transaction editor and nothing else.
                                <>
                                    <div className="block">
                                        <AccountCategoryPicker
                                            id="acct-default-dividend-category"
                                            accounts={pickerAccounts}
                                            isEligible={isDefaultCategoryEligible}
                                            valueId={dividendCategory || null}
                                            onChangeId={(id) => setDividendCategory(id ?? '')}
                                            label="Dividend category"
                                            placeholder="Pick a category…"
                                        />
                                        <p className="mt-0.5 text-xs text-text-muted">
                                            A new dividend in this account starts on it. You can still change it on each transaction.
                                        </p>
                                    </div>
                                    <div className="block">
                                        <AccountCategoryPicker
                                            id="acct-default-fee-category"
                                            accounts={pickerAccounts}
                                            isEligible={isDefaultCategoryEligible}
                                            valueId={feeCategory || null}
                                            onChangeId={(id) => setFeeCategory(id ?? '')}
                                            label="Fee category"
                                            placeholder="Pick a category…"
                                        />
                                        <p className="mt-0.5 text-xs text-text-muted">
                                            Fills in when you type a fee amount.
                                        </p>
                                    </div>
                                </>
                            ) : null}
                            {isEdit ? (
                                // Net worth's figures leave the account out; its register, the
                                // sidebar's totals and Cash ahead keep it (ADR-0118, FU-113).
                                <div className="block">
                                    <Checkbox
                                        id="acct-counts-in-net-worth"
                                        label="Count in net worth"
                                        checked={countsInNetWorth}
                                        onChange={(e) => setCountsInNetWorth(e.target.checked)}
                                        aria-describedby="acct-counts-in-net-worth-help"
                                    />
                                    <p id="acct-counts-in-net-worth-help" className="mt-0.5 ml-6 text-xs text-text-muted">
                                        Its balance stays in its register and in the sidebar&apos;s totals. Net worth, its history and the Net worth reports leave it out.
                                    </p>
                                </div>
                            ) : null}
                        </>
                    )}
                </div>

                <p className={sectionClass}>Details</p>
                <div className="mt-1 mb-1 space-y-3">
                    {/* No "Active" box: whether an account is active is changed from its row menu and the
                        sidebar, where Deactivate asks first (ADR-0111 D4). Saving here never changes it. */}
                    <div className="block">
                        <FieldLabel htmlFor="acct-currency">Currency</FieldLabel>
                        <select id="acct-currency" className={inputClass} value={currency}
                            onChange={(e) => setCurrency(e.target.value)}>
                            {currencyOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                    </div>
                    {!isCategory ? (
                        <div className="flex items-end gap-3">
                            <div className="block flex-1">
                                <FieldLabel htmlFor="acct-opening-balance">Opening balance</FieldLabel>
                                <MoneyInput id="acct-opening-balance" currency={currency} value={openingBalance}
                                    wrapperClassName="mt-1" className={moneyInputClass}
                                    onValueChange={setOpeningBalance} />
                            </div>
                            <div className="block flex-1">
                                <FieldLabel htmlFor="acct-opened-on">Opened on</FieldLabel>
                                <input id="acct-opened-on" type="date" className={inputClass} value={openedOn}
                                    onChange={(e) => setOpenedOn(e.target.value)} />
                            </div>
                        </div>
                    ) : null}
                    {!isCategory ? (
                        <div className="block">
                            <FieldLabel htmlFor="acct-website">Website</FieldLabel>
                            <input id="acct-website" className={inputClass} value={website}
                                placeholder="https://" onChange={(e) => setWebsite(e.target.value)} />
                        </div>
                    ) : null}
                    <div className="block">
                        <FieldLabel htmlFor="acct-notes">Notes</FieldLabel>
                        <textarea id="acct-notes" className={inputClass} value={notes} rows={2}
                            placeholder="(optional)" onChange={(e) => setNotes(e.target.value)} />
                    </div>
                </div>

                {isLoan ? (
                    <>
                        <p className={cn(sectionClass, 'mt-3')}>Loan terms</p>
                        <div className="mt-1 mb-1 space-y-3">
                            <div className="flex gap-3">
                                <div className="block flex-1">
                                    <FieldLabel htmlFor="acct-lt-principal">Original principal</FieldLabel>
                                    <MoneyInput id="acct-lt-principal" currency={currency} value={ltPrincipal}
                                        wrapperClassName="mt-1" className={moneyInputClass}
                                        onValueChange={setLtPrincipal} />
                                </div>
                                <div className="block flex-1">
                                    <FieldLabel htmlFor="acct-lt-rate">Annual rate %</FieldLabel>
                                    <input id="acct-lt-rate" className={inputClass} inputMode="decimal" value={ltRate}
                                        onChange={(e) => setLtRate(e.target.value)} />
                                </div>
                            </div>
                            <div className="flex gap-3">
                                <div className="block flex-1">
                                    <FieldLabel htmlFor="acct-lt-count">Term (payments)</FieldLabel>
                                    <input id="acct-lt-count" className={inputClass} inputMode="numeric" value={ltCount}
                                        onChange={(e) => setLtCount(e.target.value)} />
                                </div>
                                <div className="block flex-1">
                                    <FieldLabel htmlFor="acct-lt-ppy">Payments / year</FieldLabel>
                                    <input id="acct-lt-ppy" className={inputClass} inputMode="numeric" value={ltPpy}
                                        onChange={(e) => setLtPpy(e.target.value)} />
                                </div>
                            </div>
                            <div className="flex gap-3">
                                <div className="block flex-1">
                                    <FieldLabel htmlFor="acct-lt-first-payment">First payment</FieldLabel>
                                    <input id="acct-lt-first-payment" type="date" className={inputClass} value={ltFirstPayment}
                                        onChange={(e) => setLtFirstPayment(e.target.value)} />
                                </div>
                                <div className="block flex-1">
                                    <FieldLabel htmlFor="acct-lt-escrow">Escrow amount</FieldLabel>
                                    {/* Escrow is the loan's money, in its currency (ADR-0114 D14). */}
                                    <MoneyInput id="acct-lt-escrow" currency={currency} value={ltEscrow}
                                        wrapperClassName="mt-1" className={moneyInputClass}
                                        onValueChange={setLtEscrow} />
                                </div>
                            </div>
                            <AccountCategoryPicker
                                accounts={pickerAccounts}
                                isEligible={(a) => a.accountType === 'category'}
                                valueId={ltInterest || null}
                                onChangeId={(id) => setLtInterest(id ?? '')}
                                label="Interest category"
                                placeholder="Pick a category…"
                            />
                            <AccountCategoryPicker
                                accounts={pickerAccounts}
                                isEligible={(a) => !a.isSystem}
                                valueId={ltEscrowAcct || null}
                                onChangeId={(id) => setLtEscrowAcct(id ?? '')}
                                label="Escrow account"
                                placeholder="Pick an account…"
                            />
                            <div>
                                <FieldLabel>Payment</FieldLabel>
                                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-text">
                                    <label className="flex items-center gap-1.5">
                                        <input type="radio" name="loan-payment-mode" checked={ltComputed}
                                            onChange={() => setLtComputed(true)} />
                                        <span>Computed (amortized)</span>
                                    </label>
                                    <label className="flex items-center gap-1.5">
                                        <input type="radio" name="loan-payment-mode" checked={!ltComputed}
                                            onChange={() => setLtComputed(false)} />
                                        <span>Fixed amount</span>
                                    </label>
                                    {!ltComputed ? (
                                        <MoneyInput currency={currency} value={ltFixed}
                                            wrapperClassName="w-fixed-128px" className={moneyInputClass}
                                            aria-label="Fixed payment amount"
                                            onValueChange={setLtFixed} />
                                    ) : null}
                                </div>
                            </div>
                            {preview ? (
                                <p className="text-xs text-text-muted">
                                    Estimated payment:{' '}
                                    <span className="font-semibold text-text">{money(preview.totalPayment)}</span>
                                    /period ({money(preview.periodicPayment)} P&amp;I
                                    {preview.escrowAmount > 0 ? <> + {money(preview.escrowAmount)} escrow</> : null})
                                </p>
                            ) : null}

                            {isEdit ? (
                                <div className="border-t border-border pt-3">
                                    <p className={sectionClass}>Scheduled payment</p>
                                    {managedReminder ? (
                                        <div className="mt-1 rounded-md border border-border bg-surface-muted/40 p-2 text-xs">
                                            <span className="font-medium text-text">{cadenceLabel(managedReminder.rrule)}</span>
                                            {managedReminder.nextDue ? (
                                                <span className="text-text-muted"> · next {managedReminder.nextDue}</span>
                                            ) : null}
                                            <span className="ml-1.5 rounded bg-accent-soft px-1 py-px text-[0.625rem] font-medium uppercase tracking-wide text-accent">
                                                Managed
                                            </span>
                                            <p className="mt-1 text-text-muted">
                                                Each payment’s split (principal · interest · escrow) is computed from these
                                                loan terms. Manage or delete it on the Reminders page.
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="mt-1 space-y-2">
                                            <p className="text-xs text-text-muted">
                                                No scheduled auto-payment yet. Set one up and Coffer computes each
                                                payment’s split from the terms above.
                                            </p>
                                            <AccountCategoryPicker
                                                accounts={pickerAccounts}
                                                isEligible={(a) => ['bank', 'credit_card', 'cash', 'asset', 'liability'].includes(a.accountType)}
                                                valueId={remSource || null}
                                                onChangeId={(id) => setRemSource(id ?? '')}
                                                label="Pays from"
                                                placeholder="Pick a bank account…"
                                            />
                                            <div className="block">
                                                <FieldLabel htmlFor="acct-rem-start">First payment date</FieldLabel>
                                                <input id="acct-rem-start" type="date" className={inputClass}
                                                    value={remStart} onChange={(e) => setRemStart(e.target.value)} />
                                            </div>
                                            {remError !== null ? (
                                                <p role="alert" className="text-xs text-state-danger">{remError}</p>
                                            ) : null}
                                            <Button type="button" variant="secondary" size="sm"
                                                disabled={!remSource || !remStart}
                                                pending={setupReminderPending}
                                                pendingLabel="Setting up…"
                                                onClick={setupReminder}>
                                                Set up scheduled payment
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            ) : null}
                        </div>
                    </>
                ) : null}

                {detailFailed ? (
                    <div role="alert" className="mt-2 flex items-center justify-between gap-2 text-xs text-state-danger">
                        <span>Could not load this account’s details, so it cannot be saved until they have been.</span>
                        <Button type="button" variant="secondary" size="sm" pending={detailFetching}
                            onClick={retryDetail}>
                            Try again
                        </Button>
                    </div>
                ) : null}

                {error !== null ? (
                    <p role="alert" className="mt-2 text-xs text-state-danger">
                        {error}
                        {mergedInto.length > 0 ? (
                            <span className="mt-1 block">
                                Merged into:{' '}
                                {mergedInto.map((m, i) => (
                                    <span key={m.headerId}>
                                        {i > 0 ? ', ' : null}
                                        <MergedIntoLink ledgerId={ledgerId} item={m} />
                                    </span>
                                ))}
                            </span>
                        ) : null}
                    </p>
                ) : null}

                <div className="mt-4 flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onClose} pending={submitting}>
                        Cancel
                    </Button>
                    {/* Pending while the details load too, reading Save then. */}
                    <Button type="button" variant="primary" size="sm" onClick={handleSave}
                        disabled={detailFailed} pending={submitting || detailLoading}>
                        <PendingLabel pending={submitting} label={isEdit ? 'Save' : 'Create'} pendingLabel="Saving…" />
                    </Button>
                </div>
            </div>
        </Modal>
        {/* A sibling of the editor, never inside it: the editor stays open under the question. */}
        {conflictDialog}
        </>
    );
}
