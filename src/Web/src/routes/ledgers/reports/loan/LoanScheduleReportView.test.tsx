import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import type { LoanScheduleResult } from '@/types/report';

import { account, renderReportView } from '../netWorth/viewTestHarness';
import { loanScheduleCsv } from './loanModel';
import {
    CAR_LOAN, HOME_MORTGAGE, MORTGAGE_DETAIL, MORTGAGE_ROWS, mortgageSchedule, scheduleIn,
} from './loanTestFixtures';

// The Loan schedule report (ADR-0118 D11, FU-112) through the real view, the server
// mocked at fetch with the server's wire shapes. Every name and figure is invented.
// Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const ACCOUNTS = [
    account({ id: HOME_MORTGAGE, name: 'Home Mortgage', accountType: 'loan' }),
    account({ id: CAR_LOAN, name: 'Car Loan', accountType: 'loan' }),
    account({ id: 'acct-checking', name: 'Everyday Checking', accountType: 'bank' }),
];

function open(
    search = 'kind=loan-schedule', answer: (q: URLSearchParams) => LoanScheduleResult = () => mortgageSchedule(), role = 'owner',
) {
    const { stub, router } = renderReportView(search, ACCOUNTS, role);
    stub.on('GET', /\/reports\/loan-schedule$/, (call: StubbedCall) => answer(call.search));
    return { stub, router };
}

const asked = (stub: ReturnType<typeof open>['stub']) => stub.callsTo('GET', /\/reports\/loan-schedule$/);
const table = () => screen.findByRole('table', { name: 'Payments still to come' });
const strip = () => screen.findByRole('group', { name: 'The loan at a glance' });
/** A strip cell's figure line and the note under it, as one text. */
const cell = (group: HTMLElement, caption: string) =>
    within(group).getByText(caption, { selector: 'dt' }).parentElement!.querySelector('dd')!.textContent;
/** The rows of the table's body a reader sees on screen: not folded away. */
const shownRows = (t: HTMLElement) => within(t).getAllByRole('row').slice(1)
    .filter((r) => !r.classList.contains('hidden'));
const cellsOf = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => c.textContent);

describe('Loan schedule', () => {
    it('keeps its notes directly under the table, whose box does not stretch to the page foot', async () => {
        open();
        const box = (await table()).closest('.overflow-auto')!;
        expect(box).not.toBeNull();
        expect(box).not.toHaveClass('flex-1');
    });

    it('asks for the ledger\'s first loan with today, and says which loan it shows', async () => {
        const { stub } = open();
        await table();
        const q = asked(stub).at(-1)!.search;
        expect(q.get('today')).toBe('2026-11-28');
        expect(q.has('loanAccountId')).toBe(false);
        expect(screen.getByRole('heading', { level: 1, name: 'Loan schedule' })).toBeInTheDocument();
        expect(screen.getByText('Loan schedule · Home Mortgage')).toBeInTheDocument();
        expect(screen.getByLabelText('Loan')).toHaveValue(HOME_MORTGAGE);
    });

    it('states the five figures of the loan, each under its caption', async () => {
        open();
        const group = await strip();
        expect(within(group).getAllByRole('term').map((t) => t.textContent))
            .toEqual(['Balance today', 'Next payment', 'Payments left', 'Paid off', 'Interest still to pay']);
        expect(cell(group, 'Balance today')).toBe('$212,430.55');
        expect(cell(group, 'Next payment')).toBe('$1,737.33 on 2026-12-01principal and interest $1,325.33 + escrow $412.00');
        expect(cell(group, 'Payments left')).toBe('273');
        expect(cell(group, 'Paid off')).toBe('2049-08-01');
        expect(cell(group, 'Interest still to pay')).toBe('$149,177.48');
        expect(screen.getByText(/^Terms: 5\.25% a year, monthly, from the account’s/)).toHaveTextContent(
            'Terms: 5.25% a year, monthly, from the account’s loan terms.',
        );
    });

    it('lists the first six and the last three payments, with the rest folded between', async () => {
        open();
        const t = await table();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['#', 'Date', 'Principal and interest', 'Interest', 'Principal', 'Escrow', 'Balance after']);
        const rows = shownRows(t);
        expect(rows).toHaveLength(10);
        expect(cellsOf(rows[0]!)).toEqual(['1', '2026-12-01', '$1,325.33', '$929.38', '$395.95', '$412.00', '$212,034.60']);
        expect(cellsOf(rows[5]!)).toEqual(['6', '2027-05-01', '$1,325.33', '$920.65', '$404.68', '$412.00', '$210,028.73']);
        expect(rows[6]).toHaveTextContent('Show 264 more payments2027-06-01 to 2049-05-01');
        expect(cellsOf(rows[7]!)).toEqual(['271', '2049-06-01', '$1,325.33', '$16.35', '$1,308.98', '$412.00', '$2,428.11']);
        expect(cellsOf(rows[9]!)).toEqual(['273', '2049-08-01', '$1,118.27', '$4.87', '$1,113.40', '$412.00', '$0.00']);
        expect(screen.getByText('Rows after the first assume each payment is made on time, with no extra principal. '
            + 'The last payment is smaller because it pays exactly what is left.')).toBeInTheDocument();
    });

    it('prints every payment: the folded ones are in the table, hidden on screen only', async () => {
        open();
        const t = await table();
        const all = within(t).getAllByRole('row').slice(1).filter((r) => r.querySelector('td') && !r.hasAttribute('data-loan-fold'));
        expect(all).toHaveLength(273);
        const folded = all.filter((r) => r.classList.contains('hidden'));
        expect(folded).toHaveLength(264);
        expect(folded.every((r) => r.classList.contains('print:table-row'))).toBe(true);
        expect(t.querySelector('[data-loan-fold]')).toHaveAttribute('data-print', 'hide');
    });

    it('opens the fold to show every payment, and closes it again', async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
        open();
        const t = await table();
        const fold = within(t).getByRole('button', { name: /^Show 264 more payments/ });
        expect(fold).toHaveAttribute('aria-expanded', 'false');

        await user.click(fold);
        expect(fold).toHaveAttribute('aria-expanded', 'true');
        expect(fold).toHaveTextContent('Hide 264 payments');
        const rows = shownRows(t).filter((r) => !r.hasAttribute('data-loan-fold'));
        expect(rows).toHaveLength(273);
        expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent))
            .toEqual(MORTGAGE_ROWS.map((r) => String(r.number)));

        await user.click(fold);
        expect(shownRows(t)).toHaveLength(10);
    });

    it('opens nothing from a figure: the table\'s one control is the fold', async () => {
        open();
        const t = await table();
        expect(within(t).getAllByRole('button')).toHaveLength(1);
        expect(within(t).queryAllByRole('link')).toHaveLength(0);
        expect(within(await strip()).queryAllByRole('button')).toHaveLength(0);
    });

    it('lists every payment without a fold when there are nine or fewer', async () => {
        open('kind=loan-schedule', () => mortgageSchedule({ rows: MORTGAGE_ROWS.slice(-9), paymentsLeft: 9 }));
        const t = await table();
        expect(within(t).queryByRole('button')).toBeNull();
        expect(shownRows(t)).toHaveLength(9);
    });

    it('lists the ledger\'s loans in the Loan control, and asks for the one chosen', async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
        const { stub, router } = open('kind=loan-schedule', (q) => (q.get('loanAccountId') === CAR_LOAN
            ? scheduleIn('no_terms', { loanAccountId: CAR_LOAN, loanName: 'Car Loan' })
            : mortgageSchedule()));
        await table();
        const loan = screen.getByLabelText('Loan');
        expect(within(loan).getAllByRole('option').map((o) => o.textContent)).toEqual(['Car Loan', 'Home Mortgage']);

        await user.selectOptions(loan, CAR_LOAN);
        await waitFor(() => expect(asked(stub).at(-1)!.search.get('loanAccountId')).toBe(CAR_LOAN));
        expect(router.state.location.search).toMatchObject({ kind: 'loan-schedule', loanAccountId: CAR_LOAN });
        expect(await screen.findByText(/^This loan has no terms yet\./)).toBeInTheDocument();
    });

    it('says "loan terms" as plain words, with no editor to open, to a viewer', async () => {
        open('kind=loan-schedule', () => mortgageSchedule(), 'viewer');
        await table();
        expect(screen.getByText('loan terms')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'loan terms' })).toBeNull();
    });

    it('opens the account editor from "loan terms", and runs again when it is saved', async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
        const { stub } = open();
        stub.on('GET', /\/accounts\/loan-home$/, MORTGAGE_DETAIL);
        stub.on('POST', /\/accounts\/loan-payment-preview$/, { periodicPayment: 1325.33, escrowAmount: 412, totalPayment: 1737.33 });
        stub.on('PATCH', /\/accounts\/loan-home$/, { becameTwoAmount: 0 });
        await table();
        const runs = asked(stub).length;

        await user.click(screen.getByRole('button', { name: 'loan terms' }));
        const dialog = await screen.findByRole('dialog', { name: 'Edit Home Mortgage' });
        expect(within(dialog).getByText('Loan terms')).toBeInTheDocument();
        await waitFor(() => expect(within(dialog).getByLabelText('Annual rate %')).toHaveValue('5.25'));

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(asked(stub).length).toBeGreaterThan(runs));
    });
});

describe('Loan schedule: a loan it cannot list', () => {
    it('says a loan has no terms yet, and links to the account editor', async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
        const { stub } = open(`kind=loan-schedule&loanAccountId=${CAR_LOAN}`, () => scheduleIn('no_terms', {
            loanAccountId: CAR_LOAN, loanName: 'Car Loan', annualInterestRate: null, paymentsPerYear: null,
        }));
        stub.on('GET', /\/accounts\/loan-car$/, { ...MORTGAGE_DETAIL, id: CAR_LOAN, name: 'Car Loan', loanTerms: null });
        expect(await screen.findByText(/^This loan has no terms yet\./)).toBeInTheDocument();
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.queryByRole('group', { name: 'The loan at a glance' })).toBeNull();
        expect(screen.getByText('Loan schedule · Car Loan')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Add its loan terms' }));
        expect(await screen.findByRole('dialog', { name: 'Edit Car Loan' })).toBeInTheDocument();
    });

    it('says "Not paid off at this payment", true of a payment short of the interest and of one past the cap', async () => {
        // The server answers never_paid_off for both: the payment does not cover the interest, or
        // the loan is not paid off within the schedule's cap on payments. The sentence must hold
        // for either.
        open('kind=loan-schedule', () => scheduleIn('never_paid_off', { balanceToday: 212430.55 }));
        expect(await screen.findByText(/^Not paid off at this payment\./)).toHaveTextContent(
            /^Not paid off at this payment\. Either the payment does not cover the interest, so what is owed never goes down, or paying it off would take more than 3,000 payments\. Change the payment in the account’s loan terms\.$/,
        );
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.getByRole('button', { name: 'loan terms' })).toBeInTheDocument();
    });

    it('says a loan is paid off', async () => {
        open('kind=loan-schedule', () => scheduleIn('paid_off', { balanceToday: 0 }));
        expect(await screen.findByText('Home Mortgage is paid off: nothing is owed on it.')).toBeInTheDocument();
        expect(screen.queryByRole('table')).toBeNull();
    });

    it('says when the ledger has no loan account, with no Loan control', async () => {
        open('kind=loan-schedule', () => scheduleIn('no_loan', { loanAccountId: null, loanName: null, currencyCode: null, loans: [] }));
        expect(await screen.findByText('This ledger has no loan account.')).toBeInTheDocument();
        expect(screen.queryByLabelText('Loan')).toBeNull();
    });

    it('says why the dates are not known: no first payment date, or payments a year it cannot step', async () => {
        open('kind=loan-schedule', () => scheduleIn('no_first_payment_date'));
        expect(await screen.findByText(/^Its terms have no first payment date and it has no scheduled payment/)).toBeInTheDocument();
    });

    it('names payments a year the schedule cannot step', async () => {
        open('kind=loan-schedule', () => scheduleIn('payments_per_year_unsupported', { paymentsPerYear: 5 }));
        expect(await screen.findByText(/^Its terms have 5 payments a year\. The schedule lists 1, 2, 3, 4, 6, 12, 26 or 52 a year\./))
            .toBeInTheDocument();
    });
});

describe('Loan schedule: export', () => {
    it('offers the table as CSV', async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
        open();
        await table();
        await user.click(screen.getByRole('button', { name: /^Export/ }));
        expect(screen.getByRole('menuitem', { name: /Table as CSV/ })).toBeInTheDocument();
    });

    it('writes every payment, the folded ones included, at the loan currency\'s places', () => {
        const lines = loanScheduleCsv(mortgageSchedule()).trim().split('\r\n');
        expect(lines[0]).toBe('#,Date,Principal and interest,Interest,Principal,Escrow,Balance after,Currency');
        expect(lines).toHaveLength(274);
        expect(lines[1]).toBe('1,2026-12-01,1325.33,929.38,395.95,412.00,212034.60,USD');
        expect(lines[99]).toMatch(/^99,2035-02-01,1325\.33,/);
        expect(lines[273]).toBe('273,2049-08-01,1118.27,4.87,1113.40,412.00,0.00,USD');
    });
});
