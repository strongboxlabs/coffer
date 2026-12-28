import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';

import { formatCurrency } from '@/lib/money';
import { SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';
import type { LoanScheduleResult } from '@/types/report';

import { accountOf, mountKindHook } from '../kindHookHarness';
import { exportFileName } from '../reportExport';
import { loanFigureCells } from './loanFigures';
import { loanScheduleCsv } from './loanModel';
import {
    CAR_LOAN, HOME_MORTGAGE, mortgageSchedule, scheduleIn,
} from './loanTestFixtures';
import { useLoanScheduleReport } from './useLoanScheduleReport';

// The Loan schedule report's page model (ADR-0118 D11): the loan on screen and the loans
// the one control offers, whether the loan's terms are open, the five figures and the
// schedule as CSV. The server is mocked at fetch with the server's wire shapes; every
// name and figure is invented. The report reads and writes no money: its figures are the
// server's, formatted for the loan's currency. Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const ACCOUNTS = [
    accountOf({ id: HOME_MORTGAGE, name: 'Home Mortgage', accountType: 'loan' }),
    accountOf({ id: CAR_LOAN, name: 'Car Loan', accountType: 'loan' }),
    accountOf({ id: 'acct-checking', name: 'Everyday Checking', accountType: 'bank' }),
];

function open(
    search = 'kind=loan-schedule', answer: (q: URLSearchParams) => LoanScheduleResult = () => mortgageSchedule(), role = 'owner',
) {
    return mountKindHook(useLoanScheduleReport, search, {
        accounts: ACCOUNTS,
        role,
        routes: (stub) => {
            stub.on('GET', /\/reports\/loan-schedule$/, (call: { search: URLSearchParams }) => answer(call.search));
        },
    });
}
const settled = async (m: ReturnType<typeof open>) => {
    await waitFor(() => expect(m.current().result).toBeDefined());
    await waitFor(() => expect(m.current().running).toBe(false));
};
const asks = (m: ReturnType<typeof open>) => m.stub.callsTo('GET', /\/reports\/loan-schedule$/);

describe('useLoanScheduleReport: the loan on screen', () => {
    it('asks for the ledger\'s first loan with today, and shows the loan the server chose', async () => {
        const m = open();
        await settled(m);
        const q = asks(m).at(-1)!.search;
        expect(q.get('today')).toBe('2026-11-28');
        expect(q.has('loanAccountId')).toBe(false);
        expect(m.current().title).toBe('Loan schedule');
        expect(m.current().loanId).toBe(HOME_MORTGAGE);
        expect(m.current().loanAccount?.name).toBe('Home Mortgage');
        expect(m.current().subtitle).toBe('Loan schedule · Home Mortgage');
    });

    it('asks for the loan the URL names', async () => {
        const m = open(`kind=loan-schedule&loanAccountId=${CAR_LOAN}`, () => scheduleIn('no_terms', { loanAccountId: CAR_LOAN, loanName: 'Car Loan' }));
        await settled(m);
        expect(asks(m).at(-1)!.search.get('loanAccountId')).toBe(CAR_LOAN);
        expect(m.current().loanId).toBe(CAR_LOAN);
        expect(m.current().subtitle).toBe('Loan schedule · Car Loan');
    });

    it('writes the loan patch into the URL under its kind, replaces the history entry and asks again', async () => {
        const m = open();
        await settled(m);
        const entries = m.router.history.length;
        act(() => m.current().patch({ loanAccountId: CAR_LOAN }));
        await waitFor(() => expect(m.router.state.location.search).toMatchObject({ kind: 'loan-schedule', loanAccountId: CAR_LOAN }));
        expect(m.router.history.length).toBe(entries);
        await waitFor(() => expect(asks(m).at(-1)!.search.get('loanAccountId')).toBe(CAR_LOAN));
    });
});

describe('useLoanScheduleReport: the loans the control offers', () => {
    it('offers the server\'s list, each by its name', async () => {
        const m = open();
        await settled(m);
        expect(m.current().options).toEqual([CAR_LOAN, HOME_MORTGAGE]);
        expect(m.current().labels).toEqual({ [CAR_LOAN]: 'Car Loan', [HOME_MORTGAGE]: 'Home Mortgage' });
    });

    it('offers the ledger\'s loan accounts until a schedule answers, and never a bank account', async () => {
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        const m = mountKindHook(useLoanScheduleReport, 'kind=loan-schedule', {
            accounts: ACCOUNTS,
            routes: (stub) => { stub.on('GET', /\/reports\/loan-schedule$/, () => held.then(() => mortgageSchedule())); },
        });
        await waitFor(() => expect(m.current().options).toEqual([HOME_MORTGAGE, CAR_LOAN]));
        expect(m.current().labels['acct-checking']).toBeUndefined();
        release();
        await settled(m);
    });

    it('keeps a loan the URL names that the list lacks, as "A loan that no longer exists"', async () => {
        const m = open('kind=loan-schedule&loanAccountId=loan-gone', () => scheduleIn('no_loan', { loanAccountId: null, loanName: null }));
        await settled(m);
        expect(m.current().loanId).toBe('loan-gone');
        expect(m.current().options).toEqual([CAR_LOAN, HOME_MORTGAGE, 'loan-gone']);
        expect(m.current().labels['loan-gone']).toBe('A loan that no longer exists');
        expect(m.current().loanAccount).toBeUndefined();
    });
});

describe('useLoanScheduleReport: the loan terms', () => {
    it('opens and closes the terms of the loan on screen', async () => {
        const m = open();
        await settled(m);
        await waitFor(() => expect(m.current().loanAccount).toBeDefined());
        expect(m.current().editing).toBe(false);
        act(() => m.current().openTerms());
        expect(m.current().editing).toBe(true);
        act(() => m.current().closeTerms());
        expect(m.current().editing).toBe(false);
    });

    it('opens nothing for a reader who may not edit the loan', async () => {
        const m = open('kind=loan-schedule', () => mortgageSchedule(), 'viewer');
        await settled(m);
        await waitFor(() => expect(m.current().loanAccount).toBeDefined());
        expect(m.current().canEdit).toBe(false);
        act(() => m.current().openTerms());
        expect(m.current().editing).toBe(false);
    });

    it('offers the terms to an editor', async () => {
        const m = open('kind=loan-schedule', () => mortgageSchedule(), 'editor');
        await settled(m);
        await waitFor(() => expect(m.current().canEdit).toBe(true));
        act(() => m.current().openTerms());
        expect(m.current().editing).toBe(true);
    });

    it('opens nothing for a loan the ledger no longer has', async () => {
        const m = open('kind=loan-schedule&loanAccountId=loan-gone', () => scheduleIn('no_loan', { loanAccountId: null, loanName: null }));
        await settled(m);
        act(() => m.current().openTerms());
        expect(m.current().editing).toBe(false);
    });

    it('reads the schedule again once the terms are saved', async () => {
        const m = open();
        await settled(m);
        const before = asks(m).length;
        act(() => m.current().termsSaved());
        await waitFor(() => expect(asks(m).length).toBe(before + 1));
    });
});

describe('useLoanScheduleReport: the schedule as CSV', () => {
    it('is built from the answer already read, with the loan\'s name in its file name, and asks for nothing more', async () => {
        const m = open();
        await settled(m);
        const before = asks(m).length;
        const csv = m.current().csv!;
        expect(csv.fileName).toBe(exportFileName('Loan schedule', 'Home Mortgage'));
        expect(await csv.build()).toBe(loanScheduleCsv(mortgageSchedule()));
        expect(asks(m)).toHaveLength(before);
    });

    it('is not offered when the schedule is in a state other than ok', async () => {
        const m = open('kind=loan-schedule', () => scheduleIn('no_terms'));
        await settled(m);
        expect(m.current().csv).toBeUndefined();
    });
});

describe('loanFigureCells: the five figures', () => {
    const text = (node: unknown) => {
        const { container } = render(<div>{node as never}</div>);
        const out = container.textContent;
        cleanup();
        return out;
    };

    it('says them in order, with the next payment\'s date and its parts, and no escrow when there is none', () => {
        const cells = loanFigureCells(mortgageSchedule());
        expect(cells.map((c) => c.label)).toEqual(['Balance today', 'Next payment', 'Payments left', 'Paid off', 'Interest still to pay']);
        expect(cells.map((c) => c.value)).toEqual(['$212,430.55', '$1,737.33', '273', '2049-08-01', '$149,177.48']);
        expect(cells[1]!.suffix).toBe('on 2026-12-01');
        expect(text(cells[1]!.note)).toBe('principal and interest $1,325.33 + escrow $412.00');
        const noEscrow = loanFigureCells(mortgageSchedule({
            nextPayment: { date: '2026-12-01', principalAndInterest: 1325.33, escrow: 0, total: 1325.33 },
        }));
        expect(text(noEscrow[1]!.note)).toBe('principal and interest $1,325.33');
    });

    it('says a dash for a figure the server did not give, and nothing under a missing next payment', () => {
        const cells = loanFigureCells(scheduleIn('no_terms'));
        expect(cells.map((c) => c.value)).toEqual(['—', '—', '0', '—', '—']);
        expect(cells[1]!.suffix).toBeUndefined();
        expect(cells[1]!.note).toBeUndefined();
    });

    // The figures are the server's, already at the currency's places; they are formatted at
    // the loan's currency's own, from a whole-unit figure to a large fractional one.
    const FIGURES: Record<keyof typeof SHAPE_CURRENCIES, { typical: number; large: number }> = {
        JPY: { typical: 212_431, large: 1_234_567_890_123 },
        USD: { typical: 212_430.55, large: 1_234_567_890.12 },
        KWD: { typical: 212_430.555, large: 12_345_678.901 },
    };
    it.each(Object.entries(SHAPE_CURRENCIES))('formats every money figure at %s\'s %i places', (code, places) => {
        for (const amount of Object.values(FIGURES[code as keyof typeof SHAPE_CURRENCIES])) {
            const cells = loanFigureCells(mortgageSchedule({
                currencyCode: code,
                balanceToday: amount,
                interestToPay: amount,
                nextPayment: { date: '2026-12-01', principalAndInterest: amount, escrow: amount, total: amount },
            }));
            const expected = formatCurrency(amount, code);
            expect(cells[0]!.value).toBe(expected);
            expect(cells[4]!.value).toBe(expected);
            expect(cells[1]!.value).toBe(expected);
            expect(text(cells[1]!.note)).toBe(`principal and interest ${expected} + escrow ${expected}`);
            const fraction = /\.(\d+)$/.exec(expected as string);
            expect(fraction === null ? 0 : fraction[1]!.length).toBe(places);
        }
    });
});
