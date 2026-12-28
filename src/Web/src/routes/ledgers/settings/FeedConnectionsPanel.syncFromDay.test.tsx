import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { FeedConnectionsPanel } from './FeedConnectionsPanel';
import { stubFetch } from '@/lib/annotations/fetchStub';
import type { AccountSummary, FeedConnectionAccountDto, FeedConnectionSummary } from '@/lib/types';

/**
 * The Sync from editor starts 90 days before the day it is where the person is (the day a
 * date input shows) and stops at the server's UTC day, the latest start the server accepts.
 * Mocked at `fetch`.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const ACCOUNT_ID = 'ledger-acct-checking';

const connection: FeedConnectionSummary = {
    id: 'c1', ledgerId: LEDGER_ID, provider: 'simplefin', institutionName: 'Test Bank',
    status: 'active', lastSyncedAt: '2026-03-01T12:00:00Z', createdAt: '2026-02-15T12:00:00Z',
};

const checking: AccountSummary = {
    id: ACCOUNT_ID, ledgerId: LEDGER_ID, parentId: null, name: 'Checking', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 4,
    feedConnectionId: 'c1', needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false,
};

const feedRow: FeedConnectionAccountDto = {
    simpleFinAccountId: 'sf-1', name: 'My Checking', orgName: 'Test Bank', currency: 'USD', balance: 100,
    lastSeenAt: '2026-03-01T12:00:00Z',
    boundLedgerAccountId: ACCOUNT_ID, boundLedgerAccountName: 'Checking', boundLedgerAccountSyncFrom: null,
};

const zone = process.env.TZ;

beforeEach(() => {
    stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_ID, name: 'Personal', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /\/feed-connections$/, [connection])
        .on('GET', /\/feed-connections\/c1\/accounts$/, [feedRow])
        .on('GET', /\/ledgers\/[^/]+\/accounts$/, [checking]);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
});

describe('the Sync from editor', () => {
    // An instant whose calendar day differs between UTC and the zone: the evening before in
    // a zone west of UTC, the morning after in one east of it. The start is the local day less
    // 90; the stop is the server's UTC day, because the server refuses a start dated after its
    // own UTC now, so the field must not offer the local day when that day is ahead of UTC.
    it.each([
        ['America/Los_Angeles', '2026-03-11T03:28:00Z', '2025-12-10', '2026-03-11'],
        ['Pacific/Auckland', '2026-03-10T23:30:00Z', '2025-12-11', '2026-03-10'],
    ])('starts 90 days before the local day and stops at the server day, in %s', async (zoneName, instant, start, serverDay) => {
        process.env.TZ = zoneName;
        // Only the clock is faked: the queries and waits keep their real timers.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(instant));

        const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
        const { container } = render(
            <QueryClientProvider client={qc}>
                <FeedConnectionsPanel ledgerId={LEDGER_ID} />
            </QueryClientProvider>,
        );
        await userEvent.click(await screen.findByRole('button', { name: /sync from/i }));

        const date = container.querySelector('input[type="date"]')!;
        expect(date).toHaveValue(start);
        expect(date).toHaveAttribute('max', serverDay);
    });
});
