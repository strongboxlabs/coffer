import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    fetchAccounts, fetchPayees, fetchReminderDetail,
    fireReminderBank, fireReminderInvestment, skipReminder,
} from '@/lib/api';
import type {
    UpcomingOccurrence, CreateTransactionRequest, CreateInvestmentTransactionRequest,
    ReminderDetail, FireReminderResponse, SkipReminderResponse,
} from '@/lib/types';
import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import { useSeeded } from '@/components/conflict/useSeeded';
import { buildAccountPathMap } from '@/lib/accountPath';
import { formatLedgerDate } from '@/lib/dates';
import { useLayoutMode } from '@/lib/layoutMode';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import { invalidateLedgerRegister } from '@/lib/registerInvalidation';

import { reminderBankPrefill, reminderInvestmentDraft } from './reminderOccurrenceDraft';

/** The line under a failed Post or Skip, one for every layout. */
export const OCCURRENCE_ACTION_FAILED = 'Action failed.';

/** The catch-up sentence: acting also marks earlier un-acted occurrences as skipped. */
export function backlogSentence(occ: UpcomingOccurrence): string {
    return 'Posting or skipping also marks earlier un-acted occurrences'
        + `${occ.seriesNextDue ? ` (back to ${formatLedgerDate(occ.seriesNextDue)})` : ''} as skipped.`;
}

/**
 * Adjust-at-post (ADR-0049): everything an occurrence's Post or skip… needs besides its form.
 * The series' detail for THIS occurrence, the lists the editors read, the template as the bank
 * editor's prefill or the investment draft, the source account and its currency, the catch-up
 * state, and the three requests (post a bank occurrence, post an investment one, skip). The
 * desktop draws a dialog over it; a phone draws a sheet. A post-action refreshes the reminders
 * reads, reports the catch-up tally through `onActed`, and closes.
 */
export function useReminderOccurrence({ ledgerId, occ, onClose, onActed }: {
    ledgerId: string;
    occ: UpcomingOccurrence;
    onClose: () => void;
    /** Report a post-action notice (e.g. catch-up count) back to the panel. */
    onActed: (notice: string | null) => void;
}) {
    const queryClient = useQueryClient();

    // For THIS occurrence: a managed loan's split is priced as of the payment's own
    // date (ADR-0078), so two occurrences of one series can split differently.
    const detailQuery = useQuery({
        queryKey: ['reminders', 'detail', ledgerId, occ.reminderId, occ.date],
        queryFn: () => fetchReminderDetail(ledgerId, occ.reminderId, occ.date),
    });
    // The series as the editors were seeded from it, with its version (ADR-0126): a refetch
    // while the dialog is open is not adopted, so a Post names the version of the template
    // it shows and a change made meanwhile conflicts.
    const { seed: detail } = useSeeded(detailQuery.data);
    const { layout } = useLayoutMode();
    const phoneHost = layout === 'phone';
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId],
        queryFn: () => fetchAccounts(ledgerId),
    });
    const payeesQuery = useQuery({
        queryKey: ['payees', ledgerId],
        queryFn: () => fetchPayees(ledgerId),
        staleTime: 30_000,
    });

    // Shared post-action: refresh the reminders list / calendar, report the
    // catch-up tally, close. Only a FIRE commits a transaction, so the register /
    // accounts / holdings refresh lives in the fire mutations below (a skip
    // changes nothing on the register). Every series' detail is refreshed too, for
    // every occurrence: acting moves the series' cursor, and a fired loan payment
    // moves the balance a later occurrence's split is priced on (ADR-0078).
    function afterAct(verb: string, skippedEarlierCount: number, skippedEarlierFrom: string | null) {
        queryClient.invalidateQueries({ queryKey: ['reminders', 'upcoming', ledgerId] });
        queryClient.invalidateQueries({ queryKey: ['reminders', ledgerId] });
        queryClient.invalidateQueries({ queryKey: ['reminders', 'detail', ledgerId] });
        const back = skippedEarlierFrom ? ` (back to ${formatLedgerDate(skippedEarlierFrom)})` : '';
        const notice = skippedEarlierCount > 0
            ? `${verb}. Also marked ${skippedEarlierCount} earlier occurrence`
              + `${skippedEarlierCount === 1 ? '' : 's'} as skipped${back}.`
            : null;
        onActed(notice);
        onClose();
    }

    // The series' version (FU-100, ADR-0126) is the one the dialog's detail was seeded from.
    // The detail is loaded before an editor shows; Skip is on screen earlier, so until it
    // has loaded the version is read from the server rather than guessed.
    // On the phone it asks as a sheet over the editor sheet, as the phone register asks.
    const conflict = useEntityConflict(phoneHost ? 'sheet' : 'centred');
    async function seriesVersion(): Promise<number> {
        return detail !== undefined
            ? detail.version
            : (await fetchReminderDetail(ledgerId, occ.reminderId, occ.date)).version;
    }
    // Use current: the series is not changed here; the lists and details show it as it is now.
    function discardToCurrent() {
        queryClient.invalidateQueries({ queryKey: ['reminders'] });
        onClose();
    }

    const fireBank = useMutation({
        mutationFn: async (body: CreateTransactionRequest) =>
            conflict.guard<FireReminderResponse, ReminderDetail>({
                noun: 'reminder',
                action: 'change',
                version: await seriesVersion(),
                send: (version) => fireReminderBank(ledgerId, occ.reminderId, {
                    version,
                    occurrenceDate: occ.date,
                    sourceAccountId: body.sourceAccountId,
                    postings: body.postings,
                    payee: body.payee,
                    checkNumber: body.checkNumber,
                    notes: body.notes,
                    postedDate: body.postedAt.slice(0, 10),
                    // The tax date typed into the dialog, or null for none.
                    transactedAt: body.transactedAt ?? null,
                }),
            }),
        onSuccess: (result) => {
            if (result.discarded) return discardToCurrent();
            const data = result.value;
            // A fired occurrence commits a real transaction — refresh the register
            // surface (rows via the ADR-0079 canonical key, plus accounts + holdings).
            invalidateLedgerRegister(queryClient, ledgerId);
            afterAct('Posted', data.skippedEarlierCount, data.skippedEarlierFrom);
        },
    });
    const fireInvestment = useMutation({
        mutationFn: async (transaction: CreateInvestmentTransactionRequest) =>
            conflict.guard<FireReminderResponse, ReminderDetail>({
                noun: 'reminder',
                action: 'change',
                version: await seriesVersion(),
                send: (version) => fireReminderInvestment(
                    ledgerId, occ.reminderId, { version, occurrenceDate: occ.date, transaction }),
            }),
        onSuccess: (result) => {
            if (result.discarded) return discardToCurrent();
            const data = result.value;
            invalidateLedgerRegister(queryClient, ledgerId);
            afterAct('Posted', data.skippedEarlierCount, data.skippedEarlierFrom);
        },
    });
    const skipMutation = useMutation({
        mutationFn: async () =>
            conflict.guard<SkipReminderResponse, ReminderDetail>({
                noun: 'reminder',
                action: 'change',
                version: await seriesVersion(),
                send: (version) => skipReminder(
                    ledgerId, occ.reminderId, { version, occurrenceDate: occ.date }),
            }),
        onSuccess: (result) => {
            if (result.discarded) return discardToCurrent();
            afterAct('Skipped', result.value.skippedEarlierCount, result.value.skippedEarlierFrom);
        },
    });

    // Any of the dialog's requests in flight holds every action in it: Skip,
    // Post, Cancel and an editor's Enter-to-save alike. A post sent while the
    // skip of the same occurrence is unanswered (or the reverse) is a second,
    // conflicting answer to one occurrence. The editors' labels still say
    // "Posting…" only while a post is the request in flight.
    const busy = fireBank.isPending || fireInvestment.isPending || skipMutation.isPending;
    const actionError = fireBank.error ?? fireInvestment.error ?? skipMutation.error;

    const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
    const accountPaths = useMemo(() => buildAccountPathMap(accounts), [accounts]);

    // Bank prefill + investment draft (memoized — the editors read the seed once). The
    // occurrence's own estimate seeds its amount (ADR-0049 D10), and both sides of an
    // estimating transfer between currencies (ADR-0114 D13).
    const occurrenceEstimate = occ.estimate ?? null;
    const bank = useMemo(
        () => (detail && detail.kind === 'bank' ? reminderBankPrefill(detail, occurrenceEstimate) : null),
        [detail, occurrenceEstimate]);
    const investment = useMemo(
        () => (detail && detail.kind === 'investment' ? reminderInvestmentDraft(detail, occ.date) : null),
        [detail, occ.date]);

    // The source account (which register this posts to) — shown in the title so
    // the user sees WHICH account the occurrence hits (it's fixed, not editable
    // here; consistent with the reminder editor's title).
    const sourceAccountId = bank?.sourceAccountId ?? investment?.brokerageAccountId ?? null;
    const sourceName = sourceAccountId !== null
        ? (accounts.find((a) => a.id === sourceAccountId)?.name ?? null) : null;
    // Every figure here is the source account's: the occurrence carries its
    // currency (a deactivated source keeps it), else the account list does.
    // Null while neither has it: no figure is printed until it is known.
    const currency = occ.currencyCode
        ?? (sourceAccountId !== null ? accounts.find((a) => a.id === sourceAccountId)?.currencyCode : undefined)
        ?? null;

    // Catch-up: acting will cascade-skip earlier occurrences iff the series'
    // next-due cursor is before this occurrence.
    const hasBacklog = occ.seriesNextDue !== null && occ.seriesNextDue < occ.date;

    const loading = detailQuery.isPending || accountsQuery.isPending || payeesQuery.isPending;
    const loadError = detailQuery.isError || accountsQuery.isError || payeesQuery.isError;

    return {
        detail,
        payees: payeesQuery.data ?? [],
        accounts,
        accountPaths,
        /** The phone sheet draws this occurrence, whatever the series: bank, managed loan or investment. */
        phoneHost,
        conflict,

        bank,
        investment,
        sourceAccountId,
        sourceName,
        currency,

        hasBacklog,
        loading,
        loadError,
        /** The series is read but cannot be shown: loaded without the source's currency (no
         *  occurrence code, and a source the account list does not hold) is no better than not
         *  loaded: every figure is in it. */
        unreadable: loadError || !detail || (sourceAccountId !== null && currency === null),

        fireBank,
        fireInvestment,
        skipMutation,
        busy,
        actionError,
        actionErrorText: actionError !== null ? errorMessage(actionError, OCCURRENCE_ACTION_FAILED) : null,
    };
}
