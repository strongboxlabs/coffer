import { afterEach, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, ReminderDetail, ReminderLegDto } from '@/lib/types';

import { ReminderEditorDialog, type ReminderEditorDialogProps } from '../ReminderEditorDialog';

/**
 * What the series editor's phone tests share: one synthetic ledger (Ledger A) with a checking
 * account, a euro savings account, a brokerage and two categories, the reads the editor makes
 * answered at `fetch`, the clock held at Thu Dec 24, 2026, and a way to mount the editor on either
 * layout: the dispatcher (`ReminderEditorDialog`) draws the desktop's dialog or the phone's sheet
 * from the stored layout. Every name and figure is synthetic.
 */

export const LEDGER = '00000000-0000-0000-0000-000000000010';
export const CHECKING = '00000000-0000-0000-0000-000000000100';
export const SAVINGS_EUR = '00000000-0000-0000-0000-000000000200';
export const BROKERAGE = '00000000-0000-0000-0000-000000000300';
export const GROCERIES = '00000000-0000-0000-0000-000000000400';
export const FUEL = '00000000-0000-0000-0000-000000000401';
export const SECURITY = '00000000-0000-0000-0000-000000000900';
export const SERIES_ID = 'r1';

export const SERIES = new RegExp(`/reminders/${SERIES_ID}$`);
export const SERIES_INVESTMENT = new RegExp(`/reminders/${SERIES_ID}/investment$`);
export const CREATE_BANK = /\/reminders$/;
export const CREATE_INVESTMENT = /\/reminders\/investment$/;
export const DERIVED = /\/fx-rates\/[A-Z]{3}\/[A-Z]{3}\/derived$/;

const PLACES: Record<string, number> = { JPY: 0, USD: 2, EUR: 2, KWD: 3 };

const account = (over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary => ({
    ledgerId: LEDGER, parentId: null, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false, ...over,
});

/** The ledger's accounts, the checking account and the brokerage in `currency`. */
export const accountsFor = (currency: string): AccountSummary[] => [
    account({ id: CHECKING, name: 'Checking A', currencyCode: currency }),
    account({ id: SAVINGS_EUR, name: 'Savings A', currencyCode: 'EUR' }),
    account({ id: BROKERAGE, name: 'Brokerage A', accountType: 'investment', currencyCode: currency }),
    account({ id: GROCERIES, name: 'Groceries', accountType: 'category', categoryKind: 'expense' }),
    account({ id: FUEL, name: 'Fuel', accountType: 'category', categoryKind: 'expense' }),
];

const leg = (over: Partial<ReminderLegDto> & { legId: string; accountId: string; accountName: string }): ReminderLegDto => ({
    postingIndex: 0, amount: 0, legMemo: null, legTags: [], securityId: null, securityTicker: null,
    quantity: null, unitPrice: null, postingRole: null, ...over,
});

/** A monthly bank series on the 1st, one posting from Checking A to Groceries. */
export function bankSeries(over: Partial<ReminderDetail> = {}, amount = -123.45): ReminderDetail {
    return {
        id: SERIES_ID, version: 4, kind: 'bank', payee: 'Payee 1', memo: null, tags: [], checkNumber: null, action: null,
        rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', startDate: '2026-01-01', endDate: null, nextDueDate: '2027-01-01',
        autoCommitDaysBefore: null, isActive: true, isLoanReminder: false, origin: 'manual',
        sourceAccountId: CHECKING,
        legs: [
            leg({ legId: 'leg-1a', accountId: CHECKING, accountName: 'Checking A', amount }),
            leg({ legId: 'leg-1b', accountId: GROCERIES, accountName: 'Groceries', amount: -amount }),
        ],
        ...over,
    };
}

/** The same series split across Groceries and Fuel. */
export function splitSeries(over: Partial<ReminderDetail> = {}): ReminderDetail {
    return bankSeries({
        legs: [
            leg({ legId: 'leg-1a', accountId: CHECKING, accountName: 'Checking A', amount: -30, postingIndex: 0 }),
            leg({ legId: 'leg-1b', accountId: GROCERIES, accountName: 'Groceries', amount: 30, postingIndex: 0 }),
            leg({ legId: 'leg-2a', accountId: CHECKING, accountName: 'Checking A', amount: -20, postingIndex: 1 }),
            leg({ legId: 'leg-2b', accountId: FUEL, accountName: 'Fuel', amount: 20, postingIndex: 1 }),
        ],
        ...over,
    });
}

/** The same series as a transfer to Savings A, in euros. */
export function transferSeries(over: Partial<ReminderDetail> = {}): ReminderDetail {
    return bankSeries({
        legs: [
            leg({ legId: 'leg-1a', accountId: CHECKING, accountName: 'Checking A', amount: -100 }),
            leg({ legId: 'leg-1b', accountId: SAVINGS_EUR, accountName: 'Savings A', amount: 91.23 }),
        ],
        ...over,
    });
}

/** A derived rate of `rate`, converting the asked amount at it. */
export function rateOf(rate: number) {
    return (call: StubbedCall) => {
        const [, from, to] = /\/fx-rates\/([A-Z]{3})\/([A-Z]{3})\/derived$/.exec(call.path)!;
        const amount = call.search.get('amount');
        return {
            fromCurrency: from, toCurrency: to, date: call.search.get('date'), reportingCurrency: 'USD',
            rate, rateDate: '2026-12-24', legs: [],
            converted: amount === null ? null : Number((Number(amount) * rate).toFixed(PLACES[to!] ?? 2)),
            rateUnavailable: [],
        };
    };
}

export type Layout = 'desktop' | 'phone';

let stub: FetchStub;
let accounts: AccountSummary[] = accountsFor('USD');

/** The fetch stub of the running test, once `installReminderEditorHarness` has registered it. */
export const stubbed = (): FetchStub => stub;

/** The currency the checking account and the brokerage are in, for the rest of the test. */
export function setLedgerCurrency(currency: ShapeCurrency | string): void {
    accounts = accountsFor(currency);
}

/**
 * Registers the fetch stub, the clock (the Date alone: promises and timers run) and the reads the
 * editor makes, around each test of the calling file. The stored layout is set by `mountEditor`.
 */
export function installReminderEditorHarness(): void {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 11, 24, 12, 0, 0));
        accounts = accountsFor('USD');
        stub = stubFetch();
        stub
            .on('GET', /\/accounts$/, () => accounts)
            .on('GET', /\/payees$/, [])
            .on('GET', /\/tags$/, [])
            .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
            .on('GET', /\/similar-payees$/, [])
            .on('GET', /\/merge-candidates$/, [])
            .on('GET', /\/securities$/, [{
                id: SECURITY, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: null, exchange: null,
                isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null,
                priceCurrencyCode: null, shareDecimals: 12,
            }])
            .on('GET', /\/holdings$/, {
                accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: 'USD',
                summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
                positions: [],
            })
            .on('GET', /\/lots$/, { lots: [], mayDiffer: false })
            .on('GET', DERIVED, rateOf(0.9))
            .on('POST', CREATE_BANK, { id: SERIES_ID })
            .on('POST', CREATE_INVESTMENT, { id: SERIES_ID })
            .on('PATCH', SERIES, { id: SERIES_ID })
            .on('PATCH', SERIES_INVESTMENT, { id: SERIES_ID });
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(() => {
        window.localStorage.removeItem('coffer.layout');
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
}

/** Mounts the series editor on `layout` under a fresh query client. */
export function mountEditor(
    layout: Layout,
    props: Partial<ReminderEditorDialogProps> = {},
) {
    window.localStorage.setItem('coffer.layout', layout);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const rendered = render(
        <QueryClientProvider client={client}>
            <ReminderEditorDialog ledgerId={LEDGER} reminderId={null} onClose={onClose} onSaved={onSaved} {...props} />
        </QueryClientProvider>,
    );
    return { ...rendered, client, onClose, onSaved };
}
