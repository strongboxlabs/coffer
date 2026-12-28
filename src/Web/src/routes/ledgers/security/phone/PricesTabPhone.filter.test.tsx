import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { formatLedgerDate } from '@/lib/dates';
import { POSITIONS, SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';
import { formatPrice } from '@/lib/money';
import type { SortState } from '@/lib/tableSort';
import type { SecurityPriceRow } from '@/lib/types';

import { useWindowedList } from '../../phone/useWindowedList';
import { NO_PRICE_FILTER, type PriceFilter, type PriceSortKey } from '../securityTableModel';
import { PricesTabPhone } from './PricesTabPhone';
import { PRICES_NEWEST_FIRST } from './securityTableFilters';
import {
    currentStub, flat, installSecurityHarness, priceRow, renderSecurity, serveSecurity, type Layout, type Role,
} from './securityPhoneTestKit';

/**
 * A security's Prices tab filters and sorts on a phone as the desktop's does (ADR-0135, the Prices tab
 * filter and sort): the same Filter (a date range and the Sources list) and the same Sort (every column
 * of the desktop's table), over one model, so both layouts keep the same prices in the same order.
 * Mocked at `fetch`; every name and figure is synthetic. A price is not money in this tab: nothing is
 * rounded, summed or written, so the cases here read only, and the figures are held unrounded.
 */

installSecurityHarness();

/**
 * Six prices on six days, served in this order. Two share a price (rows 3 and 4) and two a volume, so
 * a tie keeps its arrival order; two carry no High and Low, one no volume; the two lowest prices
 * differ only past the third decimal, so a sort by what a card prints would tie them.
 */
const PRICES: readonly SecurityPriceRow[] = [
    priceRow(1, { asOf: '2026-12-20', price: 10.000001, high: 11, low: 9, volume: 500, source: 'manual' }),
    priceRow(2, { asOf: '2026-12-21', price: 10.000002, high: null, low: null, volume: null, source: 'fetch' }),
    priceRow(3, { asOf: '2026-12-22', price: 20.5, high: 21, low: 19, volume: 1500, source: 'trade', unbacked: true }),
    priceRow(4, { asOf: '2026-12-23', price: 20.5, high: 22, low: 18, volume: 1500, source: 'manual' }),
    priceRow(5, { asOf: '2026-12-24', price: 5, high: 6, low: 4, volume: 100, source: 'import' }),
    priceRow(6, { asOf: '2026-12-25', price: 7.25, high: null, low: 7, volume: 2500, source: 'simplefin' }),
];

/** The days a list of prices stands for, as the tab prints a date. */
const days = (...day: number[]): string[] => day.map((d) => formatLedgerDate(`2026-12-${d}`));

/** What a filter, as a person sets it, is made of. */
interface Spec { from?: string; to?: string; sources?: readonly string[] }

const user = () => userEvent.setup({ delay: null });

const panel = () => screen.findByRole('tabpanel', { name: 'Prices' });

/** The dates of the cards on the phone, top to bottom: the first thing in each card. */
function phoneDates(scope: HTMLElement): string[] {
    // A card's second line (its High, Low and Volume), whose card's first line starts with the date.
    return [...scope.querySelectorAll('p')].filter((p) => /^High.*Volume/.test(p.textContent ?? '')).map((p) => {
        const card = p.closest('div.rounded') as HTMLElement;
        return card.querySelector('div')!.firstElementChild!.textContent ?? '';
    });
}

/** The dates of the rows on the desktop, top to bottom. */
function desktopDates(scope: HTMLElement): string[] {
    return [...scope.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')!.textContent ?? '');
}

async function pressBack() {
    await act(async () => {
        window.history.back();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 150)); });
}

/** Sets `spec` in the phone's Filter sheet and presses Done. */
async function filterOnPhone(spec: Spec) {
    const u = user();
    await u.click(screen.getByRole('button', { name: /^Filter/ }));
    const sheet = await screen.findByRole('dialog', { name: /^Filter/ });
    if (spec.from) await u.type(within(sheet).getByLabelText('Date from'), spec.from);
    if (spec.to) await u.type(within(sheet).getByLabelText('Date to'), spec.to);
    if (spec.sources && spec.sources.length > 0) {
        await u.click(within(sheet).getByRole('button', { name: /^Sources/ }));
        for (const s of spec.sources) await u.click(await screen.findByRole('checkbox', { name: s }));
        await u.click(screen.getByRole('button', { name: /Back/ }));
    }
    await u.click(within(await screen.findByRole('dialog', { name: /^Filter/ })).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

/** Sets `spec` in the desktop's Filter popover. */
async function filterOnDesktop(spec: Spec) {
    const u = user();
    await u.click(screen.getByRole('button', { name: /^Filter/ }));
    if (spec.from) await u.type(screen.getByLabelText('Date from'), spec.from);
    if (spec.to) await u.type(screen.getByLabelText('Date to'), spec.to);
    if (spec.sources && spec.sources.length > 0) {
        await u.click(screen.getByRole('searchbox', { name: 'Search sources' }));
        for (const s of spec.sources) await u.click(await screen.findByRole('checkbox', { name: s }));
    }
}

/** Picks `column` once in the phone's Sort sheet. */
async function sortOnPhone(column: string) {
    const u = user();
    await u.click(screen.getByRole('button', { name: /^Sort: / }));
    await u.click(await screen.findByRole('radio', { name: new RegExp(`^${column}`) }));
    await waitFor(() => expect(screen.queryByRole('radiogroup', { name: 'Sort' })).toBeNull());
}

/** Presses `column`'s header on the desktop. */
async function sortOnDesktop(column: string) {
    await user().click(within(await panel()).getByRole('button', { name: column }));
}

/** The dates one layout keeps for `spec` and then `sorts` (each a column pressed once, in order). */
async function datesAfter(layout: Layout, spec: Spec, sorts: readonly string[] = []): Promise<string[]> {
    const view = renderSecurity(layout, 'prices');
    try {
        const scope = await panel();
        const read = layout === 'phone' ? phoneDates : desktopDates;
        await waitFor(() => expect(read(scope)).toHaveLength(PRICES.length));
        const filtering = Boolean(spec.from || spec.to || (spec.sources && spec.sources.length > 0));
        if (filtering) await (layout === 'phone' ? filterOnPhone(spec) : filterOnDesktop(spec));
        for (const column of sorts) await (layout === 'phone' ? sortOnPhone(column) : sortOnDesktop(column));
        // A filter that keeps nothing draws no rows, so there is nothing to wait for but the filter itself.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        return read(scope);
    } finally {
        view.unmount();
    }
}

const LAYOUTS: readonly Layout[] = ['phone', 'desktop'];

describe('PricesTabPhone: the same prices kept, in the same order, as the desktop tab', () => {
    const cases: ReadonlyArray<[string, Spec, number[]]> = [
        ['a date range', { from: '2026-12-22', to: '2026-12-24' }, [24, 23, 22]],
        ['a first day only', { from: '2026-12-24' }, [25, 24]],
        ['a last day only', { to: '2026-12-21' }, [21, 20]],
        ['one source', { sources: ['Manual'] }, [23, 20]],
        ['two sources', { sources: ['Manual', 'From a trade'] }, [23, 22, 20]],
        ['a range and a source together', { from: '2026-12-21', to: '2026-12-23', sources: ['Manual'] }, [23]],
        ['a range no price falls in', { from: '2030-01-01' }, []],
    ];

    it.each(cases)('keeps %s alike on both layouts', async (_name, spec, expected) => {
        serveSecurity({ prices: PRICES });
        const kept: Record<string, string[]> = {};
        for (const layout of LAYOUTS) kept[layout] = await datesAfter(layout, spec);

        expect(kept.phone).toEqual(days(...expected));
        expect(kept.desktop).toEqual(kept.phone);
    });

    // Each column pressed once, from the order the tab opens in (newest first): the first press of a
    // date or a figure runs largest or newest first, of the source A to Z. A tie keeps the order the
    // prices came in; a price with no High, Low or Volume stands last.
    const sorts: ReadonlyArray<[string, string[], number[]]> = [
        ['As of', ['As of'], [20, 21, 22, 23, 24, 25]],
        ['Price', ['Price'], [22, 23, 21, 20, 25, 24]],
        ['High', ['High'], [23, 22, 20, 24, 21, 25]],
        ['Low', ['Low'], [22, 23, 20, 25, 24, 21]],
        ['Volume', ['Volume'], [25, 22, 23, 20, 24, 21]],
        ['Source', ['Source'], [22, 24, 20, 23, 21, 25]],
        ['Source twice', ['Source', 'Source'], [25, 21, 20, 23, 24, 22]],
    ];

    it.each(sorts)('sorts by %s alike on both layouts', async (_name, presses, expected) => {
        serveSecurity({ prices: PRICES });
        const order: Record<string, string[]> = {};
        for (const layout of LAYOUTS) order[layout] = await datesAfter(layout, {}, presses);

        expect(order.phone).toEqual(days(...expected));
        expect(order.desktop).toEqual(order.phone);
    });

    it('filters and then sorts alike on both layouts', async () => {
        serveSecurity({ prices: PRICES });
        const spec: Spec = { from: '2026-12-20', to: '2026-12-23', sources: ['Manual', 'Market data'] };
        const order: Record<string, string[]> = {};
        for (const layout of LAYOUTS) order[layout] = await datesAfter(layout, spec, ['Price']);

        expect(order.phone).toEqual(days(23, 21, 20));
        expect(order.desktop).toEqual(order.phone);
    });

    it('says how many match, as the desktop does, and nothing while the whole list shows', async () => {
        serveSecurity({ prices: PRICES });
        const view = renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));
        expect(within(scope).queryByText(/match$/)).toBeNull();

        await filterOnPhone({ sources: ['Manual'] });
        expect(await within(scope).findByText('2 of 6 match')).toBeInTheDocument();
        view.unmount();

        renderSecurity('desktop', 'prices');
        const desktop = await panel();
        await waitFor(() => expect(desktopDates(desktop)).toHaveLength(6));
        await filterOnDesktop({ sources: ['Manual'] });
        expect(await within(desktop).findByText('2 of 6 match')).toBeInTheDocument();
    });
});

describe('PricesTabPhone: the controls', () => {
    it('opens newest first, says which column sorts, and offers every column of the desktop table', async () => {
        serveSecurity({ prices: PRICES });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));

        expect(phoneDates(scope)).toEqual(days(25, 24, 23, 22, 21, 20));
        const control = screen.getByRole('button', { name: 'Sort: As of' });
        expect(control).toHaveTextContent('↓');

        await user().click(control);
        const radios = within(await screen.findByRole('radiogroup', { name: 'Sort' })).getAllByRole('radio');
        expect(radios.map((r) => r.textContent?.replace(/[↑↓]$/, ''))).toEqual(
            ['As of', 'Price', 'High', 'Low', 'Volume', 'Source'],
        );
    });

    it('reverses the column in force when it is picked again, and says so', async () => {
        serveSecurity({ prices: PRICES });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));

        await sortOnPhone('As of');

        expect(phoneDates(scope)).toEqual(days(20, 21, 22, 23, 24, 25));
        expect(screen.getByRole('button', { name: 'Sort: As of' })).toHaveTextContent('↑');
    });

    it('offers the date range and the sources the prices have, each once, by the desktop\'s words', async () => {
        serveSecurity({ prices: PRICES });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));

        await user().click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        expect(within(sheet).getByLabelText('Date from')).toBeInTheDocument();
        expect(within(sheet).getByLabelText('Date to')).toBeInTheDocument();
        await user().click(within(sheet).getByRole('button', { name: /^Sources/ }));
        const boxes = await screen.findAllByRole('checkbox');
        // Each source once, A to Z by the word the desktop prints for it.
        const names = ['From a trade', 'Imported', 'Manual', 'Market data', 'SimpleFIN'];
        expect(names.map((n) => screen.getByRole('checkbox', { name: n }))).toEqual(boxes);
    });

    it('counts what narrows the list on the Filter button, and applies nothing until Done', async () => {
        serveSecurity({ prices: PRICES });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));
        const u = user();

        await u.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        await u.type(within(sheet).getByLabelText('Date from'), '2026-12-24');
        expect(phoneDates(scope)).toHaveLength(6);
        await u.click(within(sheet).getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(phoneDates(scope)).toEqual(days(25, 24)));
        expect(screen.getByRole('button', { name: 'Filter · 1' })).toBeInTheDocument();

        await filterOnPhone({ sources: ['Imported'] });
        await waitFor(() => expect(phoneDates(scope)).toEqual(days(24)));
        expect(screen.getByRole('button', { name: 'Filter · 2' })).toBeInTheDocument();
    });

    it('says nothing matches a filter that keeps no price, with the desktop\'s words and the way out', async () => {
        serveSecurity({ prices: PRICES });
        for (const layout of LAYOUTS) {
            const view = renderSecurity(layout, 'prices');
            const scope = await panel();
            await waitFor(() => expect(layout === 'phone' ? phoneDates(scope) : desktopDates(scope)).toHaveLength(6));
            await (layout === 'phone' ? filterOnPhone({ from: '2030-01-01' }) : filterOnDesktop({ from: '2030-01-01' }));

            expect(await within(scope).findByText('No prices match the filter.')).toBeInTheDocument();
            expect(within(scope).getByText('Take a filter off, or Clear all.')).toBeInTheDocument();
            view.unmount();
        }
    });

    it('takes every filter off with Clear filters then Done, which brings back every price', async () => {
        serveSecurity({ prices: PRICES });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));
        await filterOnPhone({ from: '2026-12-22', sources: ['Manual'] });
        await waitFor(() => expect(phoneDates(scope)).toEqual(days(23)));
        const u = user();

        await u.click(screen.getByRole('button', { name: 'Filter · 2' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter · 2' });
        await u.click(within(sheet).getByRole('button', { name: 'Clear filters' }));
        // The draft is empty and the list under it is not yet: nothing applies until Done.
        expect(phoneDates(scope)).toEqual(days(23));
        await u.click(within(await screen.findByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(phoneDates(scope)).toEqual(days(25, 24, 23, 22, 21, 20)));
        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
        expect(within(scope).queryByText(/match$/)).toBeNull();
    });

    it('lets Back close only the filter sheet: the page stays on its prices, and the draft is dropped', async () => {
        serveSecurity({ prices: PRICES });
        const view = renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));
        const here = view.here();

        await user().click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        await user().type(within(sheet).getByLabelText('Date from'), '2026-12-24');
        await pressBack();

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(view.here()).toBe(here);
        expect(screen.getByRole('tabpanel', { name: 'Prices' })).toBeInTheDocument();
        expect(phoneDates(scope)).toEqual(days(25, 24, 23, 22, 21, 20));
        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
    });

    it('lets Back close only the sort sheet', async () => {
        serveSecurity({ prices: PRICES });
        const view = renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));
        const here = view.here();

        await user().click(screen.getByRole('button', { name: /^Sort: / }));
        await screen.findByRole('radiogroup', { name: 'Sort' });
        await pressBack();

        expect(screen.queryByRole('radiogroup', { name: 'Sort' })).toBeNull();
        expect(view.here()).toBe(here);
        expect(phoneDates(scope)).toEqual(days(25, 24, 23, 22, 21, 20));
    });

    it('draws no Sort or Filter over an empty tab, and still lets an editor add the first price', async () => {
        serveSecurity({ prices: [] });
        renderSecurity('phone', 'prices');

        expect(await screen.findByText('No prices recorded yet.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '+ Add price' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Sort: / })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    });
});

describe('PricesTabPhone: by role (ADR-0023 §L)', () => {
    it.each<Role>(['owner', 'editor', 'viewer'])('gives %s the same controls, and the filter and sort write nothing', async (role) => {
        serveSecurity({ role, prices: PRICES });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));

        expect(screen.getByRole('button', { name: 'Sort: As of' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
        await filterOnPhone({ sources: ['Manual'] });
        await sortOnPhone('Price');

        await waitFor(() => expect(phoneDates(scope)).toEqual(days(23, 20)));
        expect(screen.getByText('2 of 6 match')).toBeInTheDocument();
        const writes = currentStub().calls.filter((c) => c.method !== 'GET');
        expect(writes).toEqual([]);
    });

    it('gives a viewer the filtered prices as plain text: no + Add price, and a card opens nothing', async () => {
        serveSecurity({ role: 'viewer', prices: PRICES });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));

        await filterOnPhone({ sources: ['From a trade'] });

        await waitFor(() => expect(phoneDates(scope)).toEqual(days(22)));
        expect(screen.queryByRole('button', { name: '+ Add price' })).toBeNull();
        expect(within(scope).queryByRole('button', { name: /^Edit price for/ })).toBeNull();
    });

    it('still opens the Edit price sheet from a card of the filtered list, for an editor', async () => {
        serveSecurity({ prices: PRICES });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(6));
        await filterOnPhone({ sources: ['Imported'] });
        await waitFor(() => expect(phoneDates(scope)).toEqual(days(24)));

        await user().click(within(scope).getByRole('button', { name: `Edit price for ${days(24)[0]}` }));

        expect(await screen.findByRole('dialog', { name: 'Edit price' })).toBeInTheDocument();
    });
});

describe('PricesTabPhone: prices are not money, so nothing is rounded', () => {
    const matrix = POSITIONS.flatMap((position) =>
        (Object.keys(SHAPE_CURRENCIES) as Array<keyof typeof SHAPE_CURRENCIES>)
            .map((currency) => [position.name, currency, position] as const));

    it.each(matrix)('prints, filters and sorts a %s price in %s by its stored value', async (_name, currency, position) => {
        // The same price twice over, and one a millionth above it: a sort by what the card prints, or by
        // the currency's places, would not tell the last two apart.
        const base = Number(position.buyPrice);
        const above = Number((base + 0.000001).toFixed(6));
        serveSecurity({
            prices: [
                priceRow(1, { asOf: '2026-12-20', price: base, currencyCode: currency, source: 'manual' }),
                priceRow(2, { asOf: '2026-12-21', price: above, currencyCode: currency, source: 'fetch' }),
            ],
        });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(2));

        await sortOnPhone('Price');
        expect(phoneDates(scope)).toEqual(days(21, 20));
        expect(flat(scope.textContent)).toContain(flat(formatPrice(above, currency)));
        expect(flat(scope.textContent)).toContain(flat(formatPrice(base, currency)));

        await filterOnPhone({ sources: ['Manual'] });
        await waitFor(() => expect(phoneDates(scope)).toEqual(days(20)));
        expect(flat(scope.textContent)).toContain(flat(formatPrice(base, currency)));
        expect(flat(scope.textContent)).not.toContain(flat(formatPrice(above, currency)));
    });

    // Production shapes: a price carries more places than its currency, and none is rounded to them.
    it.each([
        ['USD', 12.345, '12.345'],
        ['USD', 12.345001, '12.345001'],
        ['JPY', 1234.5, '1,234.5'],
        ['KWD', 1.2345, '1.2345'],
    ] as const)('prints a %s price of %s with every place it carries', async (currency, price, text) => {
        serveSecurity({ prices: [priceRow(1, { asOf: '2026-12-20', price, currencyCode: currency, source: 'manual' })] });
        renderSecurity('phone', 'prices');
        const scope = await panel();
        await waitFor(() => expect(phoneDates(scope)).toHaveLength(1));

        await filterOnPhone({ sources: ['Manual'] });

        await waitFor(() => expect(flat(scope.textContent)).toContain(text));
        expect(flat(scope.textContent)).toContain(flat(formatPrice(price, currency)));
    });
});

describe('PricesTabPhone: a view the page holds', () => {
    const noop = () => {};
    const rows = PRICES;

    /** A page that holds the tab's filter and sort and lets the tab be taken away and put back. */
    function Page({ held }: { held: boolean }) {
        const [filter, setFilter] = useState<PriceFilter>(NO_PRICE_FILTER);
        const [sort, setSort] = useState<SortState<PriceSortKey>>(PRICES_NEWEST_FIRST);
        const [shown, setShown] = useState(true);
        const { scrollParent, scrollRef } = useWindowedList();
        return (
            <div ref={scrollRef}>
                <button type="button" onClick={() => setShown((s) => !s)}>Other tab</button>
                {shown ? (
                    <div role="tabpanel" aria-label="Prices">
                        <PricesTabPhone
                            rows={rows} isPending={false} isError={false} error={null} loading={false}
                            onRetry={noop} scrollParent={scrollParent}
                            {...(held ? { filter, onFilter: setFilter, sort, onSort: setSort } : {})}
                        />
                    </div>
                ) : null}
            </div>
        );
    }

    async function setUp(held: boolean) {
        render(<Page held={held} />);
        const scope = screen.getByRole('tabpanel', { name: 'Prices' });
        await filterOnPhone({ sources: ['Manual'] });
        await sortOnPhone('Price');
        await waitFor(() => expect(phoneDates(scope)).toEqual(days(23, 20)));
        await user().click(screen.getByRole('button', { name: 'Other tab' }));
        expect(screen.queryByRole('tabpanel', { name: 'Prices' })).toBeNull();
        await user().click(screen.getByRole('button', { name: 'Other tab' }));
        return screen.getByRole('tabpanel', { name: 'Prices' });
    }

    it('keeps the filter and the sort across a switch of tab when the page holds them, as the desktop\'s do', async () => {
        const scope = await setUp(true);

        expect(phoneDates(scope)).toEqual(days(23, 20));
        expect(screen.getByRole('button', { name: 'Filter · 1' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Sort: Price' })).toBeInTheDocument();
    });

    it('keeps its own view, opening newest first with nothing filtered, when the page holds none', async () => {
        const scope = await setUp(false);

        expect(phoneDates(scope)).toEqual(days(25, 24, 23, 22, 21, 20));
        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Sort: As of' })).toBeInTheDocument();
    });
});
