import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    createReminderBank, createReminderInvestment,
    fetchAccounts, fetchPayees, fetchReminderDetail,
    updateReminderBank, updateReminderInvestment,
} from '@/lib/api';
import type {
    CreateInvestmentTransactionRequest, CreateTransactionRequest, ReminderDetail,
} from '@/lib/types';
import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import type { ModalPlacement } from '@/components/ui/Modal';
import { useSeeded } from '@/components/conflict/useSeeded';
import { buildRrule, parseRrule } from '@/lib/recurrence';
import { errorMessage } from '@/lib/errorMessage';
import { buildAccountPathMap } from '@/lib/accountPath';
import { todayInputValue } from '@/lib/dates';
import { useMutation } from '@/lib/mutation';
import type { SecondAmountSide } from '@/lib/secondAmount';
import type { TxnRowNewPrefill } from '@/routes/ledgers/TxnRowEdit';
import type { InvestmentTxnDraft } from '@/routes/ledgers/investment-edit/validation';

import { reminderConflictLines } from './reminderConflictLines';
import { reminderBankPrefill, reminderInvestmentDraft } from './reminderOccurrenceDraft';
import { defaultSchedule, type ScheduleValue } from './useRecurrenceModel';

// Reminder series editor (ADR-0051 slice B). Create + edit a reminder, bank OR
// investment. The KIND is derived from the source account (no manual toggle):
// an investment account → the investment editor, anything else → the bank
// editor. The transaction shape REUSES the existing register editors; this hook
// holds everything but their form: the reads, the schedule, the source account, the
// template as the editor's prefill, and the create/edit calls. The desktop draws a dialog
// over it; a phone draws a sheet.

/** What the series editor is opened with. */
export interface ReminderEditorParams {
    ledgerId: string;
    /** Edit an existing series (fetches its detail). Null/undefined = create. */
    reminderId?: string | null;
    /** Create-from-transaction seed (bank register): the source account + the
     *  transaction's postings prefilled. The schedule is left blank for the
     *  user to fill (ADR-0051 D4). */
    fromTransaction?: { sourceAccountId: string; prefill: TxnRowNewPrefill } | null;
    /** Create-from-transaction seed (investment register): the brokerage source
     *  account + the transaction's draft prefilled. The schedule is left blank
     *  for the user to fill (ADR-0051 D4). */
    fromInvestmentTransaction?: { sourceAccountId: string; draft: InvestmentTxnDraft } | null;
    onClose: () => void;
    onSaved: () => void;
    /** Where the version-conflict dialog sits: a phone's sheet draws it as a sheet over itself.
     *  Default `centred`. */
    conflictPlacement?: ModalPlacement;
}

/** What the editor's Save came to: sent, or the reader chose the series as it is now. */
type SaveOutcome = { discarded: false } | { discarded: true; current: ReminderDetail | null };

/** The schedule's own refusals, named before anything is sent. */
export const START_DATE_REQUIRED = 'A start date is required.';
export const END_BEFORE_START = 'The end date must be on or after the start date.';
export const SAVE_REMINDER_FAILED = 'Could not save the reminder.';

/** The words of a custom schedule the builder cannot show, one for every layout. */
export const CUSTOM_SCHEDULE_WARNING = 'This reminder had a custom schedule that can\'t be shown here; saving '
    + 'will replace it with the schedule below.';

/** What shows when the editor's reads failed, and when a series has no source. */
export const EDITOR_LOAD_FAILED = 'Could not load accounts or the reminder.';
export const NO_SOURCE_ACCOUNT = 'This reminder has no source account and can\'t be edited here.';

/** The schedule's refusal, or null when it can be sent. */
export function scheduleProblem(schedule: ScheduleValue): string | null {
    if (!schedule.startDate) return START_DATE_REQUIRED;
    if (schedule.endDate !== null && schedule.endDate < schedule.startDate) return END_BEFORE_START;
    return null;
}

export function useReminderEditor({
    ledgerId, reminderId, fromTransaction, fromInvestmentTransaction, onClose, onSaved, conflictPlacement,
}: ReminderEditorParams) {
    const isEdit = reminderId != null;
    const queryClient = useQueryClient();

    const accountsQuery = useQuery({ queryKey: ['accounts', ledgerId], queryFn: () => fetchAccounts(ledgerId) });
    const payeesQuery = useQuery({
        queryKey: ['payees', ledgerId], queryFn: () => fetchPayees(ledgerId), staleTime: 30_000,
    });
    const detailQuery = useQuery({
        queryKey: ['reminders', 'detail', ledgerId, reminderId],
        queryFn: () => fetchReminderDetail(ledgerId, reminderId as string),
        enabled: isEdit,
    });

    const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
    const accountPaths = useMemo(() => buildAccountPathMap(accounts), [accounts]);
    // The series as the form was seeded from it, with its version (ADR-0126): a refetch while
    // the editor is open is not adopted, so every field below, the embedded editors' seeds
    // and the version a save names all come from one read. A change made meanwhile conflicts.
    const { seed: detail, reseat: reseatDetail } = useSeeded(detailQuery.data);

    // Source account: fixed on edit (from the series) / from-transaction; the
    // user picks it on a from-scratch create.
    const [picked, setPicked] = useState<string | null>(
        fromTransaction?.sourceAccountId ?? fromInvestmentTransaction?.sourceAccountId ?? null,
    );
    const sourceId = isEdit ? (detail?.sourceAccountId ?? null) : picked;
    const sourceAccount = useMemo(() => accounts.find((a) => a.id === sourceId) ?? null, [accounts, sourceId]);
    // The source's currency, which every figure in the editor is in. A deactivated
    // source (an edit of its series) is not in the account list, so it is read from
    // the rail's list, which keeps inactive accounts; it is asked only then.
    const everyAccountQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
        enabled: sourceId !== null && accountsQuery.isSuccess && sourceAccount === null,
    });
    const currency = sourceAccount?.currencyCode
        ?? everyAccountQuery.data?.find((a) => a.id === sourceId)?.currencyCode
        ?? null;

    // Kind derives from the source account's type (no toggle). On edit it's the
    // series' own kind (the source might be inactive / unusual, so trust detail).
    const kind: 'bank' | 'investment' | null =
        isEdit ? (detail?.kind ?? null)
        : sourceAccount ? (sourceAccount.accountType === 'investment' ? 'investment' : 'bank')
        : null;

    // Schedule: default on create; seeded from the series once (on edit).
    const [schedule, setSchedule] = useState<ScheduleValue>(() => defaultSchedule(todayInputValue()));
    const [scheduleSeeded, setScheduleSeeded] = useState(false);
    useEffect(() => {
        if (!isEdit || !detail || scheduleSeeded) return;
        setSchedule({
            recurrence: parseRrule(detail.rrule, detail.startDate) ?? defaultSchedule(detail.startDate).recurrence,
            startDate: detail.startDate,
            endDate: detail.endDate,
            autoCommitDaysBefore: detail.autoCommitDaysBefore,
            // Mig 220. Seeded from the stored series so opening the editor shows what is
            // configured rather than resetting it to "as entered" — and so saving without
            // touching this section does not silently turn estimating off.
            estimateSampleCount: detail.estimate?.requestedSampleCount ?? null,
        });
        setScheduleSeeded(true);
    }, [isEdit, detail, scheduleSeeded]);

    // The two things the editor refuses with, kept apart: the schedule's own refusal (named
    // before anything is sent) and the server's. At most one is set, the later replacing the
    // earlier, and each stays shown until the new result replaces it or the editor closes,
    // never cleared at the press (ADR-0023 §L). The desktop draws `error`, its one alert; a
    // phone draws the schedule's as the refusal line on Save.
    const [scheduleRefusal, setScheduleRefusal] = useState<string | null>(null);
    const [serverError, setServerError] = useState<string | null>(null);
    const refuseSchedule = (text: string) => { setScheduleRefusal(text); setServerError(null); };
    const failSave = (text: string) => { setServerError(text); setScheduleRefusal(null); };
    // Bumped when the editor is re-seated from the series as it is now (Use current): the
    // embedded editors read their seed once, so they are built again.
    const [seat, setSeat] = useState(0);

    // The embedded bank editor's one posting, while it is a transfer to a real account in
    // another currency: an estimate then sets that side from each due date's rate, which
    // the Schedule says (ADR-0114 D13). The editor tells it as the posting changes.
    const [secondSide, setSecondSide] = useState<SecondAmountSide | null>(null);

    // An imported reminder whose RRULE the builder can't represent ("custom" /
    // unsupported pattern) seeds the default schedule — so saving would REPLACE
    // its real schedule. Warn explicitly rather than silently rewrite it.
    const customSchedule = isEdit && detail != null && parseRrule(detail.rrule, detail.startDate) === null;

    // Prefill for the embedded editors (from-transaction or edit).
    const bankPrefill = useMemo<{ sourceAccountId: string; prefill: TxnRowNewPrefill } | null>(() => {
        if (fromTransaction) return fromTransaction;
        if (isEdit && detail && detail.kind === 'bank') return reminderBankPrefill(detail);
        return null;
    }, [fromTransaction, isEdit, detail]);
    const investmentDraft = useMemo(() => {
        if (fromInvestmentTransaction) return fromInvestmentTransaction;
        if (isEdit && detail && detail.kind === 'investment') {
            return reminderInvestmentDraft(detail, detail.startDate);
        }
        return null;
    }, [fromInvestmentTransaction, isEdit, detail]);

    const invalidate = () => {
        queryClient.invalidateQueries({ queryKey: ['reminders', ledgerId] });
        queryClient.invalidateQueries({ queryKey: ['reminders', 'upcoming', ledgerId] });
        // Refresh the per-series detail too, so reopening a just-saved reminder
        // re-seeds the editor from fresh data instead of the stale cache.
        queryClient.invalidateQueries({ queryKey: ['reminders', 'detail', ledgerId] });
    };

    // Mig 220: only a single-posting, non-loan BANK series can estimate.
    //
    // A loan reminder's amount is computed from its terms and balance — real
    // information an average would degrade — and a split has no single amount to
    // estimate. The server rejects both regardless; this only decides whether to offer
    // the control, so a user is not shown an option that would be refused.
    const estimateEligible =
        kind === 'bank'
        && !(detail?.isLoanReminder ?? false)
        && (bankPrefill?.prefill.postings?.length ?? 1) <= 1;

    const recurrenceFields = () => ({
        rrule: buildRrule(schedule.recurrence),
        startDate: schedule.startDate,
        endDate: schedule.endDate,
        autoCommitDaysBefore: schedule.autoCommitDaysBefore,
        estimateSampleCount: schedule.estimateSampleCount,
    });

    // The series' version (FU-100, ADR-0126) is the one the form was seeded from, so a
    // re-seat (Use current) is picked up and a background refetch is not. A create has none.
    const conflict = useEntityConflict(conflictPlacement);
    const detailKey = ['reminders', 'detail', ledgerId, reminderId];
    function heldVersion(): number {
        if (detail === undefined) throw new Error('The reminder has not loaded yet.');
        return detail.version;
    }
    // Use current: the editor shows the series as it is now and nothing was sent. A series
    // that is gone closes the editor.
    function reseat(current: ReminderDetail | null) {
        invalidate();
        if (current === null) { onClose(); return; }
        queryClient.setQueryData(detailKey, current);
        reseatDetail(current);
        setScheduleSeeded(false);
        setScheduleRefusal(null);
        setServerError(null);
        setSeat((n) => n + 1);
    }

    const saveBank = useMutation({
        mutationFn: async (body: CreateTransactionRequest): Promise<SaveOutcome> => {
            const r = recurrenceFields();
            if (isEdit) {
                const saved = await conflict.guard<ReminderDetail, ReminderDetail>({
                    noun: 'reminder',
                    action: 'save',
                    version: heldVersion(),
                    send: (version) => updateReminderBank(ledgerId, reminderId as string, {
                        version,
                        rrule: r.rrule, startDate: r.startDate,
                        clearEndDate: r.endDate === null, endDate: r.endDate,
                        clearAutoCommit: r.autoCommitDaysBefore === null, autoCommitDaysBefore: r.autoCommitDaysBefore,
                        // Mig 220. A null estimateSampleCount means "unchanged" on this PATCH,
                        // so turning estimation OFF needs the explicit clear — otherwise
                        // switching back to "As entered" would silently leave it on.
                        clearEstimate: r.estimateSampleCount === null,
                        estimateSampleCount: r.estimateSampleCount,
                        payee: body.payee, checkNumber: body.checkNumber,
                        postings: { sourceAccountId: body.sourceAccountId, items: body.postings },
                        // The embedded editor compares the transaction's values
                        // against the template it was seeded from, and restates
                        // every line's (see bank-edit/notesBody.ts).
                        notes: body.notes,
                    }),
                    lines: (current) => reminderConflictLines(
                        { ...r, payee: body.payee, checkNumber: body.checkNumber }, current),
                });
                return saved.discarded ? { discarded: true, current: saved.current } : { discarded: false };
            }
            await createReminderBank(ledgerId, {
                rrule: r.rrule, startDate: r.startDate, endDate: r.endDate,
                autoCommitDaysBefore: r.autoCommitDaysBefore,
                estimateSampleCount: r.estimateSampleCount,
                payee: body.payee, checkNumber: body.checkNumber,
                sourceAccountId: body.sourceAccountId, postings: body.postings,
                notes: body.notes,
            });
            return { discarded: false };
        },
        onSuccess: (result) => {
            if (result.discarded) { reseat(result.current); return; }
            invalidate(); onSaved(); onClose();
        },
        onError: (e) => failSave(errorMessage(e, SAVE_REMINDER_FAILED)),
    });

    const saveInvestment = useMutation({
        mutationFn: async (req: CreateInvestmentTransactionRequest): Promise<SaveOutcome> => {
            const r = recurrenceFields();
            if (isEdit) {
                const saved = await conflict.guard<ReminderDetail, ReminderDetail>({
                    noun: 'reminder',
                    action: 'save',
                    version: heldVersion(),
                    send: (version) => updateReminderInvestment(ledgerId, reminderId as string, {
                        version,
                        rrule: r.rrule, startDate: r.startDate,
                        clearEndDate: r.endDate === null, endDate: r.endDate,
                        clearAutoCommit: r.autoCommitDaysBefore === null, autoCommitDaysBefore: r.autoCommitDaysBefore,
                        transaction: req,
                    }),
                    lines: (current) => reminderConflictLines(r, current),
                });
                return saved.discarded ? { discarded: true, current: saved.current } : { discarded: false };
            }
            await createReminderInvestment(ledgerId, {
                rrule: r.rrule, startDate: r.startDate, endDate: r.endDate,
                autoCommitDaysBefore: r.autoCommitDaysBefore, transaction: req,
            });
            return { discarded: false };
        },
        onSuccess: (result) => {
            if (result.discarded) { reseat(result.current); return; }
            invalidate(); onSaved(); onClose();
        },
        onError: (e) => failSave(errorMessage(e, SAVE_REMINDER_FAILED)),
    });

    // The embedded editor's Save fires these; the schedule is validated first so
    // an incomplete schedule blocks the create/edit (the editor already ran its
    // own posting validation before calling us). An error stays shown until the
    // new result replaces it or the dialog closes, never cleared at the press
    // (ADR-0023 §L).
    function onBankSubmit(body: CreateTransactionRequest) {
        if (saveBank.isPending) return;   // guard double-submit
        const se = scheduleProblem(schedule);
        if (se !== null) { refuseSchedule(se); return; }
        saveBank.mutate(body);
    }
    function onInvestmentSubmit(req: CreateInvestmentTransactionRequest) {
        // The embedded investment editor ('fire' mode) has no in-flight flag of
        // its own, so guard re-entrant submits here to avoid duplicate series.
        if (saveInvestment.isPending) return;
        const se = scheduleProblem(schedule);
        if (se !== null) { refuseSchedule(se); return; }
        saveInvestment.mutate(req);
    }

    const submitting = saveBank.isPending || saveInvestment.isPending;
    // A source whose currency no list has yet keeps the editor loading: it prints
    // no figure in a currency it is not in. One no list holds is a failed load.
    const currencyPending = sourceId !== null && currency === null && !everyAccountQuery.isFetched;
    const loading = accountsQuery.isPending || payeesQuery.isPending || (isEdit && detailQuery.isPending)
        || currencyPending;
    const loadError = accountsQuery.isError || payeesQuery.isError || (isEdit && detailQuery.isError)
        || (sourceId !== null && currency === null && !currencyPending);

    // The source picker shows only on a from-scratch create (edit + from-txn fix
    // the source). Until a source is chosen there, the schedule + editor wait.
    const showSourcePicker = !isEdit && fromTransaction == null && fromInvestmentTransaction == null;

    return {
        isEdit,
        conflict,
        accounts,
        accountPaths,
        payees: payeesQuery.data ?? [],
        detail,

        picked,
        setPicked,
        showSourcePicker,
        sourceId,
        sourceAccount,
        currency,
        kind,

        schedule,
        setSchedule,
        customSchedule,
        estimateEligible,
        secondSide,
        setSecondSide,
        /** Changes when the editor is re-seated (Use current): the embedded editors are built again. */
        seat,
        bankPrefill,
        investmentDraft,

        loading,
        loadError,
        submitting,
        saveBank,
        saveInvestment,
        onBankSubmit,
        onInvestmentSubmit,

        /** The schedule's refusal from the last Save, or null. */
        scheduleRefusal,
        /** The server's refusal of the last Save, or null. */
        serverError,
        /** Either: the desktop's one alert. */
        error: scheduleRefusal ?? serverError,
    };
}
