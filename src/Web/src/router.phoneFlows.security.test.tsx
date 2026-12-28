import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';

import { formatLedgerDate } from '@/lib/dates';
import { DESKTOP, HANDSET } from '@/lib/layoutModeTestKit';
import { formatPrice } from '@/lib/money';

import {
    detail, flat, holdings, LEDGER, priceRow, ROUTES, SECURITY,
} from './routes/ledgers/security/phone/securityPhoneTestKit';
import { freshShell, here, installFlowsHarness, renderApp } from './router.phoneFlowsTestKit';

// A security's Prices tab filter and sort through the app's own router (ADR-0135, the Prices tab filter
// and sort): behind the real security route's search rule, a sheet the phone opens pushes one history
// entry, Done and Back each give it back, and the address keeps `?tab=prices` throughout. The same
// filter on a desktop window goes through the popover and keeps the same prices, which proves the
// desktop drawing unchanged. Mocked at `fetch`; every name is synthetic. A price is not money here:
// nothing is rounded, summed or written.

installFlowsHarness();

const PAGE = `/ledgers/${LEDGER}/securities/${SECURITY}`;
const PRICES_TAB = `${PAGE}?tab=prices`;

/** Six prices on six days; two sources are manual, and the first carries places past the third decimal. */
const PRICES = [
    priceRow(1, { asOf: '2026-12-20', price: 10.000001, high: 11, low: 9, volume: 500, source: 'manual' }),
    priceRow(2, { asOf: '2026-12-21', price: 10.000002, high: null, low: null, volume: null, source: 'fetch' }),
    priceRow(3, { asOf: '2026-12-22', price: 20.5, high: 21, low: 19, volume: 1500, source: 'trade', unbacked: true }),
    priceRow(4, { asOf: '2026-12-23', price: 20.5, high: 22, low: 18, volume: 1500, source: 'manual' }),
    priceRow(5, { asOf: '2026-12-24', price: 5, high: 6, low: 4, volume: 100, source: 'import' }),
    priceRow(6, { asOf: '2026-12-25', price: 7.25, high: null, low: 7, volume: 2500, source: 'simplefin' }),
];

const days = (...day: number[]): string[] => day.map((d) => formatLedgerDate(`2026-12-${d}`));

function servePrices() {
    return freshShell()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /\/accounts\/subtotals$/, { currencyCode: 'USD', types: [], folders: [] })
        .on('GET', ROUTES.detail, detail())
        .on('GET', ROUTES.holdings, holdings())
        .on('GET', ROUTES.transactions, { items: [], cursorForOlder: null, totalCount: 0 })
        .on('GET', ROUTES.prices, {
            items: PRICES, cursorForOlder: null, totalCount: PRICES.length, defaultCurrencyCode: 'USD',
        });
}

/** The dates of the cards on the phone, top to bottom: the first thing in each card. */
function phoneDates(scope: HTMLElement): string[] {
    return [...scope.querySelectorAll('p')].filter((p) => /^High.*Volume/.test(p.textContent ?? '')).map((p) => {
        const card = p.closest('div.rounded') as HTMLElement;
        return card.querySelector('div')!.firstElementChild!.textContent ?? '';
    });
}

/** The dates of the rows on the desktop, top to bottom. */
function desktopDates(scope: HTMLElement): string[] {
    return [...scope.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')!.textContent ?? '');
}

/** The router's own index of the current entry: what a sheet's entry moves and its give-back restores. */
const entryIndex = () => (window.history.state as { __TSR_index?: number }).__TSR_index;

const panel = () => screen.findByRole('tabpanel', { name: 'Prices' });

describe('a security\'s Prices tab filter and sort, through the real route', () => {
    it('on a handset: Done and Back each give the sheet\'s entry back, and the page stays on ?tab=prices', async () => {
        const stub = servePrices();
        const { router, user } = renderApp(PRICES_TAB, HANDSET);
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toEqual(days(25, 24, 23, 22, 21, 20)));
        expect(here(router)).toBe(PRICES_TAB);
        const index = entryIndex();
        const entries = window.history.length;

        // Filter: a Source, then Done.
        await user.click(screen.getByRole('button', { name: /^Filter/ }));
        const sheet = await screen.findByRole('dialog', { name: /^Filter/ });
        // The open sheet owns one entry above the page's own.
        await waitFor(() => expect(entryIndex()).toBe((index ?? 0) + 1));
        await user.click(within(sheet).getByRole('button', { name: /^Sources/ }));
        await user.click(await screen.findByRole('checkbox', { name: 'Manual' }));
        await user.click(screen.getByRole('button', { name: /Back/ }));
        await user.click(within(await screen.findByRole('dialog', { name: /^Filter/ })).getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(phoneDates(scope)).toEqual(days(23, 20)));
        expect(flat(scope.textContent)).toContain(flat(formatPrice(10.000001, 'USD')));
        expect(flat(scope.textContent)).not.toContain(flat(formatPrice(10.000002, 'USD')));
        expect(here(router)).toBe(PRICES_TAB);
        // Done gave the sheet's entry back: the current entry is the page's own again.
        await waitFor(() => expect(entryIndex()).toBe(index));
        const afterDone = window.history.length;
        expect(afterDone).toBeGreaterThanOrEqual(entries);

        // Filter again, then the browser's Back: only the sheet closes.
        await user.click(screen.getByRole('button', { name: 'Filter · 1' }));
        await screen.findByRole('dialog', { name: 'Filter · 1' });
        await waitFor(() => expect(entryIndex()).toBe((index ?? 0) + 1));
        await act(async () => { router.history.back(); });

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(here(router)).toBe(PRICES_TAB);
        expect(entryIndex()).toBe(index);
        expect(window.history.length).toBe(afterDone);
        expect(screen.getByRole('tabpanel', { name: 'Prices' })).toBeInTheDocument();
        // The filter in force stays: only the draft was dropped.
        expect(phoneDates(scope)).toEqual(days(23, 20));

        // Sort: open and Back, the same way.
        await user.click(screen.getByRole('button', { name: /^Sort: / }));
        await screen.findByRole('radiogroup', { name: 'Sort' });
        await waitFor(() => expect(entryIndex()).toBe((index ?? 0) + 1));
        await act(async () => { router.history.back(); });

        await waitFor(() => expect(screen.queryByRole('radiogroup', { name: 'Sort' })).toBeNull());
        expect(here(router)).toBe(PRICES_TAB);
        expect(entryIndex()).toBe(index);
        expect(window.history.length).toBe(afterDone);
        expect(stub.unrouted).toEqual([]);
        expect(stub.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    });

    it('on a desktop window: the Filter popover keeps the same prices and the address keeps ?tab=prices', async () => {
        const stub = servePrices();
        const { router, user } = renderApp(PRICES_TAB, DESKTOP);
        const scope = await panel();
        await waitFor(() => expect(desktopDates(scope)).toHaveLength(PRICES.length));
        const entries = window.history.length;

        await user.click(screen.getByRole('button', { name: /^Filter/ }));
        await user.click(screen.getByRole('searchbox', { name: 'Search sources' }));
        await user.click(await screen.findByRole('checkbox', { name: 'Manual' }));

        // The prices the phone kept for the same source.
        await waitFor(() => expect(desktopDates(scope)).toEqual(days(23, 20)));
        expect(here(router)).toBe(PRICES_TAB);
        expect(window.history.length).toBe(entries);
        expect(screen.queryByRole('button', { name: /^Sort: / })).toBeNull();
        expect(stub.unrouted).toEqual([]);
    });
});
