import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import type { LoanScheduleResult } from '@/types/report';

import { LOAN_FOOTNOTE } from '../../loan/loanModel';
import {
    CAR_LOAN, HOME_MORTGAGE, MORTGAGE_DETAIL, MORTGAGE_ROWS, mortgageSchedule, scheduleIn,
} from '../../loan/loanTestFixtures';
import { account } from '../../netWorth/viewTestHarness';
import { installKindHarness, renderKind } from './investmentTestKit';
import { LoanSchedulePhone } from './LoanSchedulePhone';

installKindHarness();

const ACCOUNTS = [
    account({ id: HOME_MORTGAGE, name: 'Home Mortgage', accountType: 'loan' }),
    account({ id: CAR_LOAN, name: 'Car Loan', accountType: 'loan' }),
    account({ id: 'acct-checking', name: 'Everyday Checking', accountType: 'bank' }),
];

function open(
    search = 'kind=loan-schedule',
    answer: (q: URLSearchParams) => LoanScheduleResult = () => mortgageSchedule(),
    role: 'owner' | 'editor' | 'viewer' = 'owner',
) {
    return renderKind(LoanSchedulePhone, search, (stub) => {
        stub.on('GET', /\/reports\/loan-schedule$/, (call: StubbedCall) => answer(call.search));
    }, { accounts: ACCOUNTS, role });
}

const table = () => screen.findByRole('table', { name: 'Payments still to come' });
const asked = (stub: ReturnType<typeof open>['stub']) => stub.callsTo('GET', /\/reports\/loan-schedule$/);
const shownRows = (t: HTMLElement) => within(t).getAllByRole('row').slice(1).filter((r) => !r.classList.contains('hidden'));
const cellsOf = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => c.textContent);

describe('LoanSchedulePhone', () => {
    it('draws the loan\'s figures as a framed grid under the loan row, and the schedule in the touch drawing', async () => {
        open();
        const t = await table();
        const group = await screen.findByRole('group', { name: 'The loan at a glance' });
        expect(within(group).getByText('Balance today')).toBeInTheDocument();
        expect(within(group).getByText('$212,430.55')).toBeInTheDocument();
        // The header row is 44px; a payment's row is read, not pressed, so it is 36px.
        const rows = within(t).getAllByRole('row').filter((r) => !r.classList.contains('hidden') && !r.hasAttribute('data-loan-fold'));
        expect(rows[0]).toHaveClass('h-control-44px');
        expect(rows.length).toBeGreaterThan(1);
        for (const row of rows.slice(1)) {
            expect(row).toHaveClass('h-control-36px');
            expect(row).not.toHaveClass('h-control-44px');
        }
        expect(screen.getByText(LOAN_FOOTNOTE)).toHaveClass('text-[0.8125rem]');
    });

    it('draws no row at all for the Settings and Filter buttons the loan view has neither of', async () => {
        open();
        expect(await table()).toBeInTheDocument();
        expect(document.querySelector('div.gap-3.hidden')).toBeNull();
        expect(screen.queryByRole('button', { name: /^Settings/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    });

    it('lists the first six and the last three payments with the fold between, as the desktop does', async () => {
        open();
        const t = await table();
        const rows = shownRows(t);
        expect(rows).toHaveLength(10);
        expect(cellsOf(rows[0]!)).toEqual(['1', '2026-12-01', '$1,325.33', '$929.38', '$395.95', '$412.00', '$212,034.60']);
        expect(rows[6]).toHaveTextContent('Show 264 more payments2027-06-01 to 2049-05-01');
        expect(cellsOf(rows[9]!)).toEqual(['273', '2049-08-01', '$1,118.27', '$4.87', '$1,113.40', '$412.00', '$0.00']);
    });

    it('holds the payment number at the left and the fold control at 44px', async () => {
        open();
        const t = await table();
        const first = within(shownRows(t)[0]!).getAllByRole('cell')[0]!;
        expect(first.className).toContain('sticky');
        const fold = within(t).getByRole('button', { name: /^Show 264 more payments/ });
        expect(fold).toHaveClass('min-h-control-44px');
    });

    it('opens the fold to every payment and closes it again', async () => {
        open();
        const t = await table();
        const fold = within(t).getByRole('button', { name: /^Show 264 more payments/ });
        await userEvent.click(fold);
        expect(fold).toHaveAttribute('aria-expanded', 'true');
        expect(fold).toHaveTextContent('Hide 264 payments');
        const rows = shownRows(t).filter((r) => !r.hasAttribute('data-loan-fold'));
        expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(MORTGAGE_ROWS.map((r) => String(r.number)));
        await userEvent.click(fold);
        expect(shownRows(t)).toHaveLength(10);
    });

    it('lists every payment without a fold when there are nine or fewer', async () => {
        open('kind=loan-schedule', () => mortgageSchedule({ rows: MORTGAGE_ROWS.slice(-9), paymentsLeft: 9 }));
        const t = await table();
        expect(within(t).queryByRole('button')).toBeNull();
        expect(shownRows(t)).toHaveLength(9);
    });

    it('draws the desktop table, unfolded and unmarked, when it is not asked for touch', async () => {
        // The default drawing keeps no sticky column and a smaller fold control.
        const { LoanScheduleTable } = await import('../../loan/LoanScheduleTable');
        const { render } = await import('@testing-library/react');
        const view = render(<LoanScheduleTable rows={MORTGAGE_ROWS} currencyCode="USD" />);
        const fold = view.getByRole('button', { name: /^Show 264 more payments/ });
        expect(fold).not.toHaveClass('min-h-control-44px');
        expect(view.container.querySelector('tbody td')!.className).not.toContain('sticky');
        expect(view.container.querySelector('tbody tr')).not.toHaveClass('h-control-36px');
    });
});

describe('LoanSchedulePhone, the loan and its terms', () => {
    it('draws the loan as a row that opens a choice sheet of the ledger\'s loans, and asks for the one chosen', async () => {
        const { stub, searchOf } = open('kind=loan-schedule', (q) => (q.get('loanAccountId') === CAR_LOAN
            ? scheduleIn('no_terms', { loanAccountId: CAR_LOAN, loanName: 'Car Loan' })
            : mortgageSchedule()));
        await table();
        await userEvent.click(screen.getByRole('button', { name: /Loan.*Home Mortgage/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Loan' });
        expect(within(sheet).getByRole('button', { name: 'Car Loan' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: /Home Mortgage/ })).toHaveAttribute('aria-pressed', 'true');

        await userEvent.click(within(sheet).getByRole('button', { name: 'Car Loan' }));
        await waitFor(() => expect(asked(stub).at(-1)!.search.get('loanAccountId')).toBe(CAR_LOAN));
        expect(searchOf()).toMatchObject({ kind: 'loan-schedule', loanAccountId: CAR_LOAN });
        expect(await screen.findByText(/^This loan has no terms yet\./)).toBeInTheDocument();
    });

    it('says "loan terms" as plain words, with no editor to open, to a viewer', async () => {
        open('kind=loan-schedule', () => mortgageSchedule(), 'viewer');
        await table();
        expect(screen.getByText('loan terms')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'loan terms' })).toBeNull();
    });

    it('opens the account editor sheet from "loan terms" at a 44px target, and runs again when it is saved', async () => {
        const { stub } = open();
        stub.on('GET', /\/accounts\/loan-home$/, MORTGAGE_DETAIL);
        stub.on('POST', /\/accounts\/loan-payment-preview$/, { periodicPayment: 1325.33, escrowAmount: 412, totalPayment: 1737.33 });
        stub.on('PATCH', /\/accounts\/loan-home$/, { becameTwoAmount: 0 });
        await table();
        const runs = asked(stub).length;

        const link = screen.getByRole('button', { name: 'loan terms' });
        expect(link).toHaveClass('min-h-control-44px');
        await userEvent.click(link);
        const sheet = await screen.findByRole('dialog');
        expect(await within(sheet).findByText('Loan terms')).toBeInTheDocument();
        await waitFor(() => expect(within(sheet).getByLabelText('Annual rate %')).toHaveValue('5.25'));

        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(asked(stub).length).toBeGreaterThan(runs));
    });

    it('says a loan with no terms, a paid off loan and a ledger with no loan in the desktop\'s words', async () => {
        open(`kind=loan-schedule&loanAccountId=${CAR_LOAN}`, () => scheduleIn('no_terms', { loanAccountId: CAR_LOAN, loanName: 'Car Loan' }));
        expect(await screen.findByText(/^This loan has no terms yet\./)).toBeInTheDocument();
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.getByRole('button', { name: 'Add its loan terms' })).toHaveClass('min-h-control-44px');
    });

    it('says a paid off loan in the desktop\'s words', async () => {
        open('kind=loan-schedule', () => scheduleIn('paid_off'));
        expect(await screen.findByText('Home Mortgage is paid off: nothing is owed on it.')).toBeInTheDocument();
    });

    it('says a ledger with no loan account in the desktop\'s words, with no loan row', async () => {
        open('kind=loan-schedule', () => scheduleIn('no_loan', { loans: [], loanAccountId: null, loanName: null }));
        expect(await screen.findByText('This ledger has no loan account.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Loan/ })).toBeNull();
    });
});
