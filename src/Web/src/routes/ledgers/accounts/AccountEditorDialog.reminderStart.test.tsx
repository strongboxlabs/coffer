import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AccountEditorDialog } from './AccountEditorDialog';
import { stubFetch } from '@/lib/annotations/fetchStub';
import type { AccountDetail, AccountSummary } from '@/lib/types';

/**
 * The scheduled-payment form on a loan account starts its First payment date on the day it
 * is where the person is (the day a date input shows), not the UTC day. Mocked at `fetch`.
 */

const LEDGER = 'ledger-1';

const loan: AccountSummary = {
    id: 'loan1', ledgerId: LEDGER, parentId: null, name: 'Home loan', accountType: 'loan',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 1,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null,
};

const loanDetail: AccountDetail = {
    ...loan,
    institutionName: null, accountNumber: null, routingNumber: null, accountUrl: null, notes: null,
    openingBalance: 0, openedOn: null, taxStatus: null, countsInNetWorth: true,
    loanTerms: {
        originalPrincipal: 100000, annualInterestRate: 4, points: 0, paymentCount: 360,
        paymentsPerYear: 12, firstPaymentDate: '2020-06-17', escrowAmount: 0,
        interestAccountId: null, escrowAccountId: null, paymentIsComputed: true, fixedPayment: null,
    },
    managedReminder: null,
};

const zone = process.env.TZ;

beforeEach(() => {
    stubFetch()
        .on('GET', /\/accounts\/loan1$/, loanDetail)
        .on('GET', /\/accounts$/, []);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
});

describe('the scheduled payment form on a loan', () => {
    // An instant whose calendar day differs between UTC and the zone: the evening before in
    // a zone west of UTC, the morning after in one east of it.
    it.each([
        ['America/Los_Angeles', '2026-03-11T03:28:00Z', '2026-03-10'],
        ['Pacific/Auckland', '2026-03-10T23:30:00Z', '2026-03-11'],
    ])('starts its First payment date on the day it is where the person is, in %s', async (zoneName, instant, localDay) => {
        process.env.TZ = zoneName;
        // Only the clock is faked: the queries and waits keep their real timers.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(instant));

        const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <AccountEditorDialog ledgerId={LEDGER} account={loan} onClose={vi.fn()} onSaved={vi.fn()} />
            </QueryClientProvider>,
        );

        const start = await screen.findByLabelText('First payment date');
        expect(start).toHaveValue(localDay);
        expect(start).not.toHaveValue(instant.slice(0, 10));
    });
});
