import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import type { StubbedCall } from '@/lib/annotations/fetchStub';

import { CAR_LOAN, HOME_MORTGAGE, MORTGAGE_ROWS, mortgageSchedule } from '../../loan/loanTestFixtures';
import { account } from '../../netWorth/viewTestHarness';
import { installKindHarness, renderKind } from './investmentTestKit';
import { LoanSchedulePhone } from './LoanSchedulePhone';

/**
 * The Loan schedule's drawing on a phone (ADR-0135, "Report controls and saved reports"): the loan picker is
 * the report's one control, so the frame draws no Settings button beside it, and the next payment's date
 * stays whole. Every name and figure is invented.
 */

installKindHarness();

const ACCOUNTS = [
    account({ id: HOME_MORTGAGE, name: 'Home Mortgage', accountType: 'loan' }),
    account({ id: CAR_LOAN, name: 'Car Loan', accountType: 'loan' }),
];

function open() {
    return renderKind(LoanSchedulePhone, 'kind=loan-schedule', (stub) => {
        stub.on('GET', /\/reports\/loan-schedule$/, (_call: StubbedCall) => mortgageSchedule());
    }, { accounts: ACCOUNTS, role: 'owner' });
}

describe('LoanSchedulePhone layout', () => {
    it('draws the loan picker as the only control: no Settings button, no Filter', async () => {
        open();
        await screen.findByRole('group', { name: 'The loan at a glance' });

        expect(screen.getByRole('button', { name: /Loan.*Home Mortgage/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Settings/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    });

    it('keeps the next payment\'s date on one line, moving it whole to the next line when it does not fit', async () => {
        open();
        const group = await screen.findByRole('group', { name: 'The loan at a glance' });

        const date = group.querySelector('.whitespace-nowrap');
        expect(date).toHaveTextContent(/^on \d{4}-\d{2}-\d{2}$/);
    });

    it('centres the show-more row across the card with no chevron, and keeps the desktop\'s chevron', async () => {
        open();
        const table = await screen.findByRole('table', { name: 'Payments still to come' });
        const fold = within(table).getByRole('button', { name: /^Show 264 more payments/ });

        expect(fold.querySelector('svg')).toBeNull();
        expect(fold.parentElement).toHaveClass('items-center');

        const { LoanScheduleTable } = await import('../../loan/LoanScheduleTable');
        const view = render(<LoanScheduleTable rows={MORTGAGE_ROWS} currencyCode="USD" />);
        expect(within(view.container).getByRole('button', { name: /^Show 264 more payments/ }).querySelector('svg')).not.toBeNull();
    });
});
