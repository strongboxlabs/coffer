import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { SecurityComponent, SecurityDetail } from '@/lib/types';

import { SecurityDetailPage } from './SecurityDetailPage';

/**
 * Edit security on a multi-asset security waits for its look-through sleeves read (the sleeves
 * are saved with the security, and a Save before they land would replace them with an empty
 * list). Mocked at `fetch`; the same hook draws the phone's sheet, whose own suite repeats the
 * cases over its drawing.
 *
 * No money is written here: the PATCH body is the security's fields, the PUT its sleeves.
 */

const LEDGER = '00000000-0000-0000-0000-0000000000aa';
const SECURITY = '00000000-0000-0000-0000-0000000000f1';
const ONE = /\/securities\/[^/]+$/;
const COMPONENTS = /\/securities\/[^/]+\/components$/;

const DETAIL: SecurityDetail = {
    id: SECURITY, version: 3, ticker: 'FNDC', cusip: null, name: 'Fund C', assetClass: 'multi_asset',
    exchange: null, isActive: true, totalQuantity: 10, totalCostBasis: 100, latestPrice: 12,
    latestPriceAsOf: '2026-10-01', recentPrices: [], quoteSymbol: null, autoPrice: true,
    quoteSymbolPublic: true, vehicleType: null, region: null, equitySize: null, equityStyle: null,
    fiDuration: null, fiCredit: null, taxCharacter: null, classificationSource: null,
    classificationConfidence: null, priceCurrencyCode: 'USD', holdingsCurrencyCode: 'USD',
    shareDecimals: 4, hasMoneydanceImportedTrades: false,
    costBasisCurrencyCode: 'USD', costBasisRateUnavailable: [],
    marketValue: 120, marketValueCurrencyCode: 'USD', marketValueRateUnavailable: [],
    unrealizedGain: 20, unrealizedGainCurrencyCode: 'USD', unrealizedGainRateUnavailable: [],
};

const SLEEVES: SecurityComponent[] = [
    { assetClass: 'equity', region: 'us', weight: 60 },
    { assetClass: 'fixed_income', region: null, weight: 30 },
    { assetClass: 'cash', region: null, weight: 10 },
];

let stub: FetchStub;

function serve(detail: Partial<SecurityDetail>, components: unknown) {
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
        .on('GET', ONE, { ...DETAIL, ...detail })
        .on('GET', /\/securities\/[^/]+\/holdings$/, {
            accounts: [], totalQuantity: 0, totalCostBasis: 0, totalValue: 0, totalUnrealizedGain: 0, currencyCode: 'USD',
        })
        .on('GET', /\/securities\/[^/]+\/transactions$/, { items: [], cursorForOlder: null, totalCount: 0 })
        .on('GET', /\/securities\/[^/]+\/prices$/, { items: [], cursorForOlder: null, totalCount: 0, defaultCurrencyCode: 'USD' })
        .on('GET', COMPONENTS, components)
        .on('PATCH', ONE, { ...DETAIL, ...detail })
        .on('PUT', COMPONENTS, undefined);
}

function renderPage() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const page = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/securities/$securityId',
        component: SecurityDetailPage,
    });
    const router = createRouter({
        routeTree: root.addChildren([page]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/securities/${SECURITY}`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

async function openEdit() {
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit security' });
    return { user, dialog, save: within(dialog).getByRole('button', { name: 'Save' }) };
}

/** Every request that writes the security or its sleeves. */
const writes = () => stub.calls.filter((c) => c.method === 'PATCH' || c.method === 'PUT');

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    localStorage.clear();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Edit security on a multi-asset security: Save waits for the sleeves read', () => {
    it('refuses Save, by button and by Enter, until the read lands, then saves the sleeves it read', async () => {
        let release!: (rows: SecurityComponent[]) => void;
        serve({}, new Promise<SecurityComponent[]>((resolve) => { release = resolve; }));
        const { user, dialog, save } = await openEdit();

        // The read is in flight: nothing can send the save, and so nothing sends an empty sleeves list.
        expect(save).toBeDisabled();
        await user.click(save);
        await user.type(within(dialog).getByLabelText(/^Name/), '{Enter}');
        expect(writes()).toEqual([]);

        release(SLEEVES);
        await waitFor(() => expect(save).toBeEnabled());
        expect(within(dialog).getAllByRole('button', { name: 'Remove' })).toHaveLength(3);
        await user.click(save);

        await waitFor(() => expect(stub.callsTo('PUT', COMPONENTS)).toHaveLength(1));
        expect(stub.callsTo('PATCH', ONE)).toHaveLength(1);
        expect(stub.callsTo('PUT', COMPONENTS)[0]!.body).toEqual({ components: SLEEVES, version: 4 });
        expect(stub.unrouted).toEqual([]);
    });

    it('keeps Save refused when the read fails, prints why, and sends nothing', async () => {
        serve({}, problem(500, 'The sleeves could not be read.'));
        const { user, dialog, save } = await openEdit();

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('The sleeves could not be read.');
        expect(save).toBeDisabled();
        await user.click(save);
        await user.type(within(dialog).getByLabelText(/^Name/), '{Enter}');
        expect(writes()).toEqual([]);
    });

    it('asks for no sleeves and refuses nothing on a security that is not multi-asset', async () => {
        serve({ assetClass: 'equity' }, []);
        const { user, dialog, save } = await openEdit();

        expect(save).toBeEnabled();
        expect(within(dialog).queryByRole('alert')).toBeNull();
        await user.click(save);

        await waitFor(() => expect(stub.callsTo('PATCH', ONE)).toHaveLength(1));
        expect(stub.callsTo('GET', COMPONENTS)).toEqual([]);
        expect(stub.callsTo('PUT', COMPONENTS)).toEqual([]);
    });

    it('still clears the sleeves, once read, when the asset class is moved off multi-asset', async () => {
        serve({}, SLEEVES);
        const { user, dialog, save } = await openEdit();
        await waitFor(() => expect(within(dialog).getAllByRole('button', { name: 'Remove' })).toHaveLength(3));

        await user.selectOptions(within(dialog).getByLabelText('Asset class'), 'equity');
        await user.click(save);

        await waitFor(() => expect(stub.callsTo('PUT', COMPONENTS)).toHaveLength(1));
        expect(stub.callsTo('PUT', COMPONENTS)[0]!.body).toEqual({ components: [], version: 4 });
    });
});
