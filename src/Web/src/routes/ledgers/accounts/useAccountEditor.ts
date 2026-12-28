import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import {
    ApiError, createAccount, fetchAccount, fetchAccounts, loanPaymentPreview, setupPaymentReminder, updateAccount,
} from '@/lib/api';
import type {
    AccountDetail, AccountSummary, LoanPaymentPreviewResponse, RelabelMergedInto,
} from '@/lib/types';
import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import { useSeeded } from '@/components/conflict/useSeeded';
import type { ModalPlacement } from '@/components/ui/Modal';
import { buildAccountPathMap } from '@/lib/accountPath';
import { currencyChoices } from '@/lib/currencies';
import { todayInputValue } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { amountText, formatCurrency } from '@/lib/money';
import { invalidateLedgerRegister, invalidateNetWorthReads } from '@/lib/registerInvalidation';

import { accountConflictLines } from './accountConflictLines';
import {
    createBody, loanPreviewRequest, saveRefusals, updateBody,
    type AccountDraft, type SeededMoney,
} from './accountEditorModel';

// The account editor's state machine (ADR-0050, ADR-0126), apart from how it is drawn: the
// fields, the detail read that seeds them, the live loan estimate, the saves and what a refusal
// of one says. The desktop dialog (`AccountEditorDialog`) and the phone sheet draw the same hook,
// so a pending label, a refusal sentence and a request body are each one source.
//
// Query keys are the Overview's and the register's, unchanged. Everything it imports from
// `@/lib/api` is named in the editor's strict test mock.

/** The transactions a refused currency change names (`mergedInto`, ADR-0114 D13): a
 *  transfer whose two amounts would differ in one currency is on a row merged into each,
 *  which no register shows. Empty for any other error. */
export function mergedIntoOf(error: unknown): readonly RelabelMergedInto[] {
    return error instanceof ApiError && error.code === 'relabel-pair-not-representable' ? error.mergedInto : [];
}

export interface UseAccountEditorArgs {
    ledgerId: string;
    /** null = create mode; a summary = edit mode. */
    account: AccountSummary | null;
    onClose: () => void;
    /** Fired after a successful save (the hook already invalidated the accounts cache; this
     *  lets the host react). */
    onSaved: () => void;
    /** Where the stale-version dialog sits (Modal's): the desktop's centred one by default, a
     *  sheet on the phone. */
    conflictPlacement?: ModalPlacement;
}

export function useAccountEditor({
    ledgerId, account, onClose, onSaved, conflictPlacement = 'centred',
}: UseAccountEditorArgs) {
    const isEdit = account !== null;
    const queryClient = useQueryClient();

    // Summary fields are available immediately (edit) / blank (create).
    const [name, setName] = useState(account?.name ?? '');
    const [accountType, setAccountType] = useState(account?.accountType ?? 'bank');
    const [categoryKind, setCategoryKind] = useState(account?.categoryKind ?? 'expense');
    const [institution, setInstitution] = useState(account?.institutionName ?? '');
    const [currency, setCurrency] = useState(account?.currencyCode ?? 'USD');
    // Metadata not on the summary — fetched on edit, blank on create.
    const [accountNumber, setAccountNumber] = useState('');
    const [routingNumber, setRoutingNumber] = useState('');
    const [website, setWebsite] = useState('');
    const [notes, setNotes] = useState('');
    const [openingBalance, setOpeningBalance] = useState('0');
    const [openedOn, setOpenedOn] = useState('');
    // Tax treatment (ADR-0066) — prefilled from the detail fetch in edit mode.
    const [taxStatus, setTaxStatus] = useState('');
    // Count in net worth (ADR-0118, FU-113) — prefilled from the detail, as Tax treatment.
    const [countsInNetWorth, setCountsInNetWorth] = useState(true);
    // Default dividend and fee categories (FU-055, ADR-0123) — an investment account's own,
    // prefilled from the detail in edit mode; '' = none.
    const [dividendCategory, setDividendCategory] = useState('');
    const [feeCategory, setFeeCategory] = useState('');
    // Loan terms (slice 3) — required on loan accounts.
    const [ltPrincipal, setLtPrincipal] = useState('');
    const [ltRate, setLtRate] = useState('');
    const [ltCount, setLtCount] = useState('');
    const [ltPpy, setLtPpy] = useState('12');
    const [ltEscrow, setLtEscrow] = useState('0');
    const [ltFirstPayment, setLtFirstPayment] = useState('');
    const [ltInterest, setLtInterest] = useState('');
    const [ltEscrowAcct, setLtEscrowAcct] = useState('');
    const [ltComputed, setLtComputed] = useState(true);
    const [ltFixed, setLtFixed] = useState('');
    const [preview, setPreview] = useState<LoanPaymentPreviewResponse | null>(null);
    const [error, setErrorText] = useState<string | null>(null);
    // The transactions a refused currency change's pair was merged into, linked under the
    // error (ADR-0114 D13); replaced with the error, so a later one never keeps them.
    const [mergedInto, setMergedInto] = useState<readonly RelabelMergedInto[]>([]);
    const setError = (message: string | null, links: readonly RelabelMergedInto[] = []) => {
        setErrorText(message);
        setMergedInto(links);
    };
    // How many transfers the saved currency change left keeping two amounts (ADR-0114
    // D13); above 0, the editor shows that line and Done in place of its form.
    const [becameTwoAmount, setBecameTwoAmount] = useState(0);
    // Managed payment reminder (ADR-0050 ext) — loan accounts, edit mode only.
    const [remSource, setRemSource] = useState('');
    // The day it is where the person is (the day a date input shows), not the UTC day.
    const [remStart, setRemStart] = useState(todayInputValue);
    const [remError, setRemError] = useState<string | null>(null);
    // The money texts the detail seeded, as seeded; a create seeds none.
    const seeded = useRef<SeededMoney>({});

    const isBank = accountType === 'bank';
    const isCategory = accountType === 'category';
    const isLoan = accountType === 'loan';
    const isInvestment = accountType === 'investment';

    // Edit mode: fetch the full detail to prefill the metadata fields.
    const detailKey = ['account', ledgerId, account?.id] as const;
    const detailQuery = useQuery({
        queryKey: detailKey,
        queryFn: () => fetchAccount(ledgerId, account!.id),
        enabled: isEdit,
    });
    // A refused save (a stale version) is answered here: the reader keeps, replaces or
    // abandons the edit (FU-100, ADR-0126).
    const conflict = useEntityConflict(conflictPlacement);
    // The account as the form was seeded from it, with its version (ADR-0126): a refetch
    // while the editor is open (window focus, another save) is not adopted, so the save
    // names the version the fields were built from and a change made meanwhile conflicts.
    const { seed: detailSeed, reseat: reseatDetail } = useSeeded(detailQuery.data);
    // The summary the name, institution, currency and kind were seeded from at open.
    const summary = useRef(account);
    const summaryReconciled = useRef(false);
    const seedDetail = useCallback((d: AccountDetail) => {
        setAccountNumber(d.accountNumber ?? '');
        setRoutingNumber(d.routingNumber ?? '');
        setWebsite(d.accountUrl ?? '');
        setNotes(d.notes ?? '');
        // Money is seeded at the account currency's places, with every digit a stored
        // figure carries beyond them (ADR-0114 D15).
        const openingText = amountText(d.openingBalance ?? 0, d.currencyCode);
        setOpeningBalance(openingText);
        seeded.current = { openingBalance: openingText };
        setOpenedOn(d.openedOn ?? '');
        setTaxStatus(d.taxStatus ?? '');
        setCountsInNetWorth(d.countsInNetWorth);
        setDividendCategory(d.defaults?.dividendCategoryId ?? '');
        setFeeCategory(d.defaults?.feeCategoryId ?? '');
        if (d.loanTerms) {
            const lt = d.loanTerms;
            const principalText = amountText(lt.originalPrincipal, d.currencyCode);
            const escrowText = amountText(lt.escrowAmount, d.currencyCode);
            const fixedText = lt.fixedPayment != null ? amountText(lt.fixedPayment, d.currencyCode) : '';
            setLtPrincipal(principalText);
            setLtRate(String(lt.annualInterestRate));
            setLtCount(String(lt.paymentCount));
            setLtPpy(String(lt.paymentsPerYear));
            setLtEscrow(escrowText);
            setLtFirstPayment(lt.firstPaymentDate ?? '');
            setLtInterest(lt.interestAccountId ?? '');
            setLtEscrowAcct(lt.escrowAccountId ?? '');
            setLtComputed(lt.paymentIsComputed);
            setLtFixed(fixedText);
            seeded.current = { ...seeded.current, principal: principalText, escrow: escrowText, fixed: fixedText };
        }
    }, []);
    useEffect(() => {
        const d = detailSeed;
        if (!d) return;
        seedDetail(d);
        // The summary came from the accounts list, which can be older than this read: the
        // fields it seeded that the person has not touched take the detail's values, so
        // the version sent is the one of everything the form shows. Once, at the first seed.
        const s = summary.current;
        if (!summaryReconciled.current && s !== null) {
            summaryReconciled.current = true;
            setName((n) => (n === s.name ? d.name : n));
            setInstitution((n) => (n === (s.institutionName ?? '') ? (d.institutionName ?? '') : n));
            setCurrency((n) => (n === s.currencyCode ? d.currencyCode : n));
            setCategoryKind((n) => (n === (s.categoryKind ?? 'expense') ? (d.categoryKind ?? 'expense') : n));
        }
    }, [detailSeed, seedDetail]);

    // Ledger accounts feed the interest / escrow pickers (loan) and the default dividend and
    // fee category pickers (investment).
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId],
        queryFn: () => fetchAccounts(ledgerId),
        enabled: isLoan || isInvestment,
    });
    const pickerAccounts = accountsQuery.data ?? [];
    // The names a conflict dialog prints for the ids two versions of an account point at: from
    // every account, inactive ones included (the pickers hold only live ones), by path, so two
    // accounts never read alike; an id on no list is named by the id.
    const everyAccountQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
        enabled: isEdit && (isLoan || isInvestment),
    });
    const accountPathById = useMemo(
        () => buildAccountPathMap(everyAccountQuery.data ?? accountsQuery.data ?? []),
        [everyAccountQuery.data, accountsQuery.data],
    );
    const referencedName = (id: string): string => {
        const path = accountPathById.get(id);
        return path !== undefined && path !== '' ? path : `(unknown account ${id.slice(0, 8)})`;
    };
    const managedReminder = detailQuery.data?.managedReminder ?? null;

    // Live amortization preview (debounced) — server is the single source of
    // truth for the math, so the SPA never duplicates the formula.
    useEffect(() => {
        const request = loanPreviewRequest(isLoan, currency, {
            ltPrincipal, ltRate, ltCount, ltPpy, ltEscrow, ltComputed, ltFixed,
        });
        if (request === null) { setPreview(null); return; }
        let cancelled = false;
        const handle = setTimeout(() => {
            loanPaymentPreview(ledgerId, request)
                .then((r) => { if (!cancelled) setPreview(r); })
                .catch(() => { if (!cancelled) setPreview(null); });
        }, 300);
        return () => { cancelled = true; clearTimeout(handle); };
    }, [isLoan, currency, ltPrincipal, ltRate, ltCount, ltPpy, ltEscrow, ltComputed, ltFixed, ledgerId]);

    // Account saves ripple into the register: a rename changes counterparty
    // labels shown in OTHER accounts' rows, and an opening-balance edit shifts
    // this account's running balances. Refresh the whole register surface
    // (ADR-0079 canonical key + accounts / buckets / holdings), not just the
    // accounts list.
    // The register surface, and the reads that count an account in net worth or leave it
    // out: the reports keep their own keys, which the register refresh does not reach.
    const invalidate = () => {
        invalidateLedgerRegister(queryClient, ledgerId);
        invalidateNetWorthReads(queryClient, ledgerId);
    };

    // Every field, as the one object the model's pure functions read.
    const draft: AccountDraft = {
        name, accountType, categoryKind, institution, currency, accountNumber, routingNumber, website,
        notes, openingBalance, openedOn, taxStatus, countsInNetWorth, dividendCategory, feeCategory,
        ltPrincipal, ltRate, ltCount, ltPpy, ltEscrow, ltFirstPayment, ltInterest, ltEscrowAcct,
        ltComputed, ltFixed,
    };

    // The preview prints in the loan's currency, at its places (ADR-0114 D14).
    const money = (n: number) => formatCurrency(n, currency);

    const createMut = useMutation({
        mutationFn: () => createAccount(ledgerId, createBody(draft, seeded.current)),
        onSuccess: () => { invalidate(); onSaved(); onClose(); },
        onError: (e) => setError(errorMessage(e, 'Could not create the account.')),
    });

    // The account the form was seeded from, which names the version a save is sent at.
    const loadedDetail = (): AccountDetail => {
        if (detailSeed === undefined) throw new Error('The account has not been loaded yet.');
        return detailSeed;
    };

    // Use current: the editor takes the account as it is now, every field of it, the
    // ones the summary seeds (name, institution, currency, kind) as well as the detail's.
    // The account is gone (null): the list is refreshed and the editor closes.
    const reseatFrom = (current: AccountDetail | null) => {
        invalidate();
        setError(null);
        if (current === null) { onClose(); return; }
        queryClient.setQueryData(detailKey, current);
        reseatDetail(current);
        setName(current.name);
        setInstitution(current.institutionName ?? '');
        setCurrency(current.currencyCode);
        setCategoryKind(current.categoryKind ?? 'expense');
        seedDetail(current);
    };

    const numberLabel = accountType === 'credit_card' ? 'Card number' : 'Account number';

    const updateMut = useMutation({
        mutationFn: () => {
            const body = updateBody(draft, seeded.current);
            return conflict.guard<Awaited<ReturnType<typeof updateAccount>>, AccountDetail>({
                noun: 'account',
                action: 'save',
                version: loadedDetail().version,
                send: (version) => updateAccount(ledgerId, account!.id, { ...body, version }),
                lines: (current) => accountConflictLines(body, current, {
                    numberLabel,
                    categoryName: referencedName,
                }),
            });
        },
        onSuccess: (guarded) => {
            if (guarded.discarded) { reseatFrom(guarded.current); return; }
            const result = guarded.value;
            invalidate();
            // The editor prefills from the ['account', id] detail query via a
            // capture-once useEffect; invalidateLedgerRegister refreshes the
            // plural ['accounts'] list + register but NOT this singular detail
            // key, so reopening the same account within the cache window re-seeded
            // stale metadata / loan terms. Invalidate it too (edit mode only —
            // a create has no detail). Mirrors setupPaymentReminder's onSuccess.
            void queryClient.invalidateQueries({ queryKey: ['account', ledgerId, account!.id] });
            onSaved();
            // A currency change that left transfers keeping two amounts says so, and
            // the editor stays open on that line until Done (ADR-0114 D13, decided by
            // the owner, 2026-11-18); otherwise it closes, as every save did.
            if (result.becameTwoAmount > 0) setBecameTwoAmount(result.becameTwoAmount);
            else onClose();
        },
        onError: (e) => setError(errorMessage(e, 'Could not save the account.'), mergedIntoOf(e)),
    });

    // Managed payment reminder setup (loan, edit mode). Amounts aren't sent —
    // the server derives the split from the SAVED loan terms + balance, and the route creates
    // a reminder without changing a field the editor sends back, so it names no version
    // (ADR-0126: the payment-reminder route is exempt).
    const setupReminderMut = useMutation({
        mutationFn: () => setupPaymentReminder(ledgerId, account!.id, {
            sourceAccountId: remSource,
            startDate: remStart,
        }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['account', ledgerId, account!.id] });
            void queryClient.invalidateQueries({ queryKey: ['reminders', ledgerId] });
            setRemError(null);
        },
        onError: (e) => setRemError(errorMessage(e, 'Could not set up the scheduled payment.')),
    });

    const detailLoading = isEdit && detailQuery.isPending;
    // A failed read leaves the fields holding their blank defaults, and a save sends every text field
    // in full (an empty one clears it), so saving then would erase the account number, the notes and
    // the rest of what was never shown. Until the details are read, there is nothing safe to send.
    const detailFailed = isEdit && detailQuery.isError;
    const submitting = createMut.isPending || updateMut.isPending;
    const currencyOptions = currencyChoices(currency);

    // Why a save is refused, as sentences: the desktop prints the first after the press, the
    // phone prints them all from the start.
    const refusals = saveRefusals(draft);

    // An error stays shown until this save's result replaces it or the editor
    // closes: cleared at the press, the alert above Save would go and move Save
    // from under the pointer (ADR-0023 §L).
    function handleSave() {
        const refusal = refusals[0];
        if (refusal !== undefined) { setError(refusal); return; }
        if (isEdit) updateMut.mutate(); else createMut.mutate();
    }

    return {
        isEdit,
        title: isEdit ? `Edit ${account!.name}` : 'New account',
        isBank, isCategory, isLoan, isInvestment,
        numberLabel,
        // The fields.
        name, setName, accountType, setAccountType, categoryKind, setCategoryKind,
        institution, setInstitution, currency, setCurrency,
        accountNumber, setAccountNumber, routingNumber, setRoutingNumber, website, setWebsite,
        notes, setNotes, openingBalance, setOpeningBalance, openedOn, setOpenedOn,
        taxStatus, setTaxStatus, countsInNetWorth, setCountsInNetWorth,
        dividendCategory, setDividendCategory, feeCategory, setFeeCategory,
        ltPrincipal, setLtPrincipal, ltRate, setLtRate, ltCount, setLtCount, ltPpy, setLtPpy,
        ltEscrow, setLtEscrow, ltFirstPayment, setLtFirstPayment, ltInterest, setLtInterest,
        ltEscrowAcct, setLtEscrowAcct, ltComputed, setLtComputed, ltFixed, setLtFixed,
        // The pickers' choices.
        currencyOptions, pickerAccounts,
        // The loan's live estimate, printed in the loan's currency.
        preview, money,
        // The scheduled payment (loan, edit).
        managedReminder, remSource, setRemSource, remStart, setRemStart, remError,
        setupReminder: () => setupReminderMut.mutate(),
        setupReminderPending: setupReminderMut.isPending,
        // The detail read.
        detailLoading, detailFailed,
        detailFetching: detailQuery.isFetching,
        retryDetail: () => void detailQuery.refetch(),
        // Saving.
        refusals, handleSave, submitting, error, mergedInto, becameTwoAmount,
        /** The stale-version dialog: render it beside the editor, never inside it. */
        conflictDialog: conflict.dialog,
    };
}

export type AccountEditor = ReturnType<typeof useAccountEditor>;
