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
import type { SecurityDetail, SecurityPriceRow } from '@/lib/types';

import { SecurityDetailPage } from './SecurityDetailPage';

/**
 * A save the server refuses with no code of its own (a failure, a security that is gone) is told to
 * the reader in both editors, never left as a dialog that did nothing. A refusal with a code keeps
 * the sentence or field it has always had. Mocked at `fetch`; the same hooks draw the phone's sheets.
 *
 * No money is written here: the bodies are the security's fields and a price, which is not money.
 */

const LEDGER = '00000000-0000-0000-0000-0000000000aa';
const SECURITY = '00000000-0000-0000-0000-0000000000f1';
const PRICE = '00000000-0000-0000-0000-0000000000f2';
const ONE = /\/securities\/[^/]+$/;
const COMPONENTS = /\/securities\/[^/]+\/components$/;
const PRICES = /\/securities\/[^/]+\/prices$/;
const ONE_PRICE = /\/securities\/[^/]+\/prices\/[^/]+$/;

const DETAIL: SecurityDetail = {
    id: SECURITY, version: 3, ticker: 'SECA', cusip: null, name: 'Security A', assetClass: 'multi_asset',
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

const PRICE_ROW: SecurityPriceRow = {
    id: PRICE, asOf: '2026-10-01', price: 12, currencyCode: 'USD', high: null, low: null,
    volume: null, source: 'manual', unbacked: false,
};

let stub: FetchStub;

function serve() {
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
        .on('GET', ONE, DETAIL)
        .on('GET', /\/securities\/[^/]+\/holdings$/, {
            accounts: [], totalQuantity: 0, totalCostBasis: 0, totalValue: 0, totalUnrealizedGain: 0, currencyCode: 'USD',
        })
        .on('GET', /\/securities\/[^/]+\/transactions$/, { items: [], cursorForOlder: null, totalCount: 0 })
        .on('GET', PRICES, { items: [PRICE_ROW], cursorForOlder: null, totalCount: 1, defaultCurrencyCode: 'USD' })
        .on('GET', COMPONENTS, [{ assetClass: 'equity', region: null, weight: 100 }])
        .on('PATCH', ONE, undefined)
        .on('PUT', COMPONENTS, undefined)
        .on('POST', PRICES, { priceId: 'p-new' })
        .on('PATCH', ONE_PRICE, undefined)
        .on('DELETE', ONE_PRICE, undefined);
}

function renderPage(tab?: 'prices') {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const page = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/securities/$securityId',
        component: SecurityDetailPage,
    });
    const router = createRouter({
        routeTree: root.addChildren([page]),
        history: createMemoryHistory({
            initialEntries: [`/ledgers/${LEDGER}/securities/${SECURITY}${tab ? `?tab=${tab}` : ''}`],
        }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    localStorage.clear();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Edit security: a save the server refuses', () => {
    async function openEdit() {
        serve();
        renderPage();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Edit' }));
        const dialog = await screen.findByRole('dialog', { name: 'Edit security' });
        const save = within(dialog).getByRole('button', { name: 'Save' });
        await waitFor(() => expect(save).toBeEnabled());
        return { user, dialog, save };
    }

    it('says why a refusal with no code failed, and keeps the dialog open', async () => {
        const { user, dialog, save } = await openEdit();
        stub.on('PATCH', ONE, problem(500, 'The server could not save the security.'));

        await user.click(save);

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('The server could not save the security.');
        expect(screen.getByRole('dialog', { name: 'Edit security' })).toBeInTheDocument();
        expect(stub.callsTo('PUT', COMPONENTS)).toEqual([]);
    });

    it('says why when the sleeves, saved second, are the part that failed', async () => {
        const { user, dialog, save } = await openEdit();
        stub.on('PUT', COMPONENTS, problem(500, 'The sleeves could not be saved.'));

        await user.click(save);

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('The sleeves could not be saved.');
        expect(stub.callsTo('PATCH', ONE)).toHaveLength(1);
    });

    it('keeps a coded refusal on its field, and prints it nowhere else', async () => {
        const { user, dialog, save } = await openEdit();
        stub.on('PATCH', ONE, problem(422, 'A security with this ticker already exists.', 'security-duplicate-ticker'));

        await user.click(save);

        const alerts = await within(dialog).findAllByRole('alert');
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toHaveTextContent('A security with this ticker already exists in this ledger.');
    });
});

describe('the price dialog: a write the server refuses with no code', () => {
    async function openEdit() {
        serve();
        renderPage('prices');
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: /^Edit price for/ }));
        const dialog = await screen.findByRole('dialog', { name: 'Edit price' });
        return { user, dialog };
    }

    it('says why a save failed', async () => {
        const { user, dialog } = await openEdit();
        stub.on('PATCH', ONE_PRICE, problem(500, 'The server could not save the price.'));

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('The server could not save the price.');
    });

    it('says why a delete failed, with the question closed behind it', async () => {
        const { user, dialog } = await openEdit();
        stub.on('DELETE', ONE_PRICE, problem(500, 'The server could not delete the price.'));

        await user.click(within(dialog).getByRole('button', { name: 'Delete price' }));
        const confirm = await screen.findByRole('dialog', { name: 'Delete price?' });
        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete price?' })).toBeNull());
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('The server could not delete the price.');
    });

    it('keeps a coded refusal\'s own sentence', async () => {
        const { user, dialog } = await openEdit();
        stub.on('PATCH', ONE_PRICE, problem(422, 'High below low.', 'security-price-high-low-invalid'));

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('High must be greater than or equal to Low.');
    });
});
