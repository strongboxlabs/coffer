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

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { SecurityDetail, SecurityPriceRow } from '@/lib/types';

import { SecurityDetailPage } from './SecurityDetailPage';

/**
 * FU-100 (ADR-0126) on the security page, mocked at `fetch`: the editor's PATCH and its
 * component PUT are sequenced (the second sends the version the first answered), a price
 * write names the security's version (a body member, or If-Match on a delete), and a
 * refusal for a stale one opens one dialog with three ways out.
 */

const LEDGER = '00000000-0000-0000-0000-0000000000aa';
const SECURITY = '00000000-0000-0000-0000-0000000000f1';
const PRICE = '00000000-0000-0000-0000-0000000000f2';

const DETAIL: SecurityDetail = {
    id: SECURITY, version: 3, ticker: 'SECA', cusip: null, name: 'Security A', assetClass: 'equity',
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

const ONE_SECURITY = /\/securities\/[^/]+$/;
const COMPONENTS = /\/securities\/[^/]+\/components$/;
const PRICES = /\/securities\/[^/]+\/prices$/;
const ONE_PRICE = /\/securities\/[^/]+\/prices\/[^/]+$/;

const CONFLICT = 'securities-version-conflict';
const conflictOf = (current: SecurityDetail | null, currentVersion = 9) => problem(
    409, 'This security was changed by someone else.', CONFLICT,
    { entity: 'securities', entityId: SECURITY, currentVersion, current },
);

let stub: FetchStub;
/** The security as the server holds it; a write that goes through moves its version on by one. */
let live: SecurityDetail;

function serve(opts: { components?: unknown[] } = {}) {
    live = { ...DETAIL };
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner' }])
        .on('GET', ONE_SECURITY, () => live)
        .on('GET', /\/securities\/[^/]+\/holdings$/, {
            accounts: [], totalQuantity: 0, totalCostBasis: 0, totalValue: 0, totalUnrealizedGain: 0, currencyCode: 'USD',
        })
        .on('GET', /\/securities\/[^/]+\/transactions$/, { items: [], cursorForOlder: null, totalCount: 0 })
        .on('GET', PRICES, { items: [PRICE_ROW], cursorForOlder: null, totalCount: 1, defaultCurrencyCode: 'USD' })
        .on('GET', COMPONENTS, opts.components ?? [])
        .on('PATCH', ONE_SECURITY, (call: StubbedCall) => {
            live = { ...live, version: (call.body as { version: number }).version + 1 };
            return undefined;
        })
        .on('PUT', COMPONENTS, (call: StubbedCall) => {
            live = { ...live, version: (call.body as { version: number }).version + 1 };
            return undefined;
        })
        .on('POST', PRICES, (call: StubbedCall) => {
            live = { ...live, version: (call.body as { version: number }).version + 1 };
            return { priceId: 'p-new' };
        })
        .on('PATCH', ONE_PRICE, (call: StubbedCall) => {
            live = { ...live, version: (call.body as { version: number }).version + 1 };
            return undefined;
        })
        .on('DELETE', ONE_PRICE, (call: StubbedCall) => {
            live = { ...live, version: Number(call.headers.get('If-Match')?.replaceAll('"', '')) + 1 };
            return undefined;
        });
}

function renderPage(tab?: 'prices') {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const page = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/securities/$securityId',
        component: SecurityDetailPage,
    });
    const other = (path: string) => createRoute({
        getParentRoute: () => root, path, component: () => <main>elsewhere</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([
            page,
            other('/ledgers/$ledgerId/securities'),
            other('/ledgers/$ledgerId'),
            other('/ledgers/$ledgerId/accounts/$accountId'),
        ]),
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
    return { queryClient };
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    localStorage.clear();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

async function openEditor() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit security' });
    return { user, dialog, ticker: within(dialog).getByLabelText(/^Ticker/) as HTMLInputElement };
}

const askedDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/ });
const patches = () => stub.callsTo('PATCH', ONE_SECURITY).map((c) => (c.body as { version: number }).version);

describe('the security editor and its version', () => {
    it('sends the version the page read with the PATCH', async () => {
        serve();
        renderPage();
        const { user, dialog } = await openEditor();

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toEqual([3]));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit security' })).toBeNull());
        expect(stub.callsTo('PUT', COMPONENTS)).toHaveLength(0);
        expect(stub.unrouted).toEqual([]);
    });

    it('sends the component PUT the version the PATCH answered', async () => {
        serve({ components: [{ assetClass: 'equity', region: null, weight: 100 }] });
        live = { ...live, assetClass: 'multi_asset' };
        renderPage();
        const { user, dialog } = await openEditor();
        await waitFor(() => expect(within(dialog).getAllByRole('button', { name: 'Remove' })).toHaveLength(1));

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PUT', COMPONENTS)).toHaveLength(1));
        expect(patches()).toEqual([3]);
        expect((stub.callsTo('PUT', COMPONENTS)[0]!.body as { version: number }).version).toBe(4);
        expect(stub.unrouted).toEqual([]);
    });

    it('a PATCH that committed is not lost to a refused component PUT: the page is refreshed, the dialog says what is saved, and Keep mine resends only the sleeves', async () => {
        serve({ components: [{ assetClass: 'equity', region: null, weight: 100 }] });
        live = { ...live, assetClass: 'multi_asset' };
        renderPage();
        const { user, dialog } = await openEditor();
        await waitFor(() => expect(within(dialog).getAllByRole('button', { name: 'Remove' })).toHaveLength(1));
        let refuse = true;
        stub.on('PUT', COMPONENTS, (call: StubbedCall) => {
            if (refuse) { refuse = false; return conflictOf({ ...live, version: 9 }, 9); }
            live = { ...live, version: (call.body as { version: number }).version + 1 };
            return undefined;
        });
        const reads = stub.callsTo('GET', ONE_SECURITY).length;

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        const asked = await askedDialog();
        expect(asked).toHaveTextContent('Your changes to the security\u2019s fields are saved');
        expect(asked).not.toHaveTextContent('None of the fields you changed differ');
        // What the PATCH committed reaches the page behind the editor even before an answer.
        await waitFor(() => expect(stub.callsTo('GET', ONE_SECURITY).length).toBeGreaterThan(reads));

        await user.click(within(asked).getByRole('button', { name: 'Keep mine' }));
        await waitFor(() => expect(stub.callsTo('PUT', COMPONENTS)).toHaveLength(2));
        expect((stub.callsTo('PUT', COMPONENTS)[1]!.body as { version: number }).version).toBe(9);
        expect(patches()).toEqual([3]);
    });

    it('Cancel on the refused component PUT leaves the editor open, with the page showing what was saved', async () => {
        serve({ components: [{ assetClass: 'equity', region: null, weight: 100 }] });
        live = { ...live, assetClass: 'multi_asset' };
        renderPage();
        const { user, dialog } = await openEditor();
        await waitFor(() => expect(within(dialog).getAllByRole('button', { name: 'Remove' })).toHaveLength(1));
        stub.on('PUT', COMPONENTS, () => conflictOf({ ...live, version: 9 }, 9));
        const reads = stub.callsTo('GET', ONE_SECURITY).length;

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await user.click(within(await askedDialog()).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(stub.callsTo('GET', ONE_SECURITY).length).toBeGreaterThan(reads));
        expect(screen.getByRole('dialog', { name: 'Edit security' })).toBeInTheDocument();
    });

    it('a refusal shows only the fields that differ, and Cancel leaves the editor open with the edit', async () => {
        serve();
        renderPage();
        const { user, dialog, ticker } = await openEditor();
        stub.on('PATCH', ONE_SECURITY, () => conflictOf({ ...DETAIL, version: 9, ticker: 'SECC' }));

        await user.clear(ticker);
        await user.type(ticker, 'SECB');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        const asked = await askedDialog();
        expect(within(asked).getByRole('rowheader', { name: 'Ticker' })).toBeInTheDocument();
        expect(within(asked).getAllByRole('rowheader')).toHaveLength(1);
        expect(within(asked).getByText('SECB')).toBeInTheDocument();
        expect(within(asked).getByText('SECC')).toBeInTheDocument();

        await user.click(within(asked).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while you were editing/ })).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Edit security' })).toBeInTheDocument();
        expect(ticker).toHaveValue('SECB');
        expect(patches()).toEqual([3]);
    });

    it('Use current re-seats the editor from the security as it is, and sends nothing more', async () => {
        serve();
        renderPage();
        const { user, dialog, ticker } = await openEditor();
        stub.on('PATCH', ONE_SECURITY, () => conflictOf({ ...DETAIL, version: 9, ticker: 'SECC' }));

        await user.clear(ticker);
        await user.type(ticker, 'SECB');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await user.click(within(await askedDialog()).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while you were editing/ })).toBeNull());
        const reseated = await screen.findByRole('dialog', { name: 'Edit security' });
        expect(within(reseated).getByLabelText(/^Ticker/)).toHaveValue('SECC');
        expect(patches()).toEqual([3]);

        // The next save names the version the security is at now.
        stub.on('PATCH', ONE_SECURITY, (call: StubbedCall) => {
            live = { ...live, version: (call.body as { version: number }).version + 1 };
            return undefined;
        });
        await user.click(within(reseated).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(patches()).toEqual([3, 9]));
    });

    it('Keep mine sends again at the current version, and the next edit names the one it answered', async () => {
        serve();
        renderPage();
        const { user, dialog } = await openEditor();
        let refuse = true;
        stub.on('PATCH', ONE_SECURITY, (call: StubbedCall) => {
            if (refuse) { refuse = false; return conflictOf({ ...DETAIL, version: 9, name: 'Security Z' }); }
            live = { ...live, version: (call.body as { version: number }).version + 1 };
            return undefined;
        });

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await user.click(within(await askedDialog()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches()).toEqual([3, 9]));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit security' })).toBeNull());
        await waitFor(() => expect(live.version).toBe(10));

        // The page now holds the security at the version the retry made.
        const again = await openEditor();
        await again.user.click(within(again.dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(patches()).toEqual([3, 9, 10]));
    });

    it('a second refusal asks again', async () => {
        serve();
        renderPage();
        const { user, dialog } = await openEditor();
        let refusals = 0;
        stub.on('PATCH', ONE_SECURITY, (call: StubbedCall) => {
            refusals += 1;
            if (refusals === 1) return conflictOf({ ...DETAIL, version: 9, name: 'Security Z' }, 9);
            if (refusals === 2) return conflictOf({ ...DETAIL, version: 11, name: 'Security Y' }, 11);
            live = { ...live, version: (call.body as { version: number }).version + 1 };
            return undefined;
        });

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await user.click(within(await askedDialog()).getByRole('button', { name: 'Keep mine' }));
        const second = await askedDialog();
        expect(within(second).getByText('Security Y')).toBeInTheDocument();
        await user.click(within(second).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches()).toEqual([3, 9, 11]));
    });

    it('a security that is gone offers no Keep mine, and Use current closes the editor', async () => {
        serve();
        renderPage();
        const { user, dialog } = await openEditor();
        stub.on('PATCH', ONE_SECURITY, () => conflictOf(null));

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        const asked = await askedDialog();
        expect(within(asked).queryByRole('button', { name: 'Keep mine' })).toBeNull();
        await user.click(within(asked).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit security' })).toBeNull());
        expect(patches()).toEqual([3]);
    });
});

describe('a price write and the security\'s version', () => {
    it('sends the version in the body of an add and an edit, and in If-Match on a delete', async () => {
        serve();
        renderPage('prices');
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: '+ Add price' }));
        let dialog = await screen.findByRole('dialog', { name: 'Add price' });
        await user.type(within(dialog).getByLabelText('Price *'), '13');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add price' })).toBeNull());
        expect((stub.callsTo('POST', PRICES)[0]!.body as { version: number }).version).toBe(3);

        // Each write moves the security on; the next names the version the page reread.
        await waitFor(() => expect(live.version).toBe(4));
        await user.click(await screen.findByRole('button', { name: /^Edit price for / }));
        dialog = await screen.findByRole('dialog', { name: 'Edit price' });
        const price = within(dialog).getByLabelText('Price *');
        await user.clear(price);
        await user.type(price, '14');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit price' })).toBeNull());
        expect((stub.callsTo('PATCH', ONE_PRICE)[0]!.body as { version: number }).version).toBe(4);

        await waitFor(() => expect(live.version).toBe(5));
        await user.click(await screen.findByRole('button', { name: /^Edit price for / }));
        dialog = await screen.findByRole('dialog', { name: 'Edit price' });
        await user.click(within(dialog).getByRole('button', { name: 'Delete price' }));
        const confirm = await screen.findByRole('dialog', { name: 'Delete price?' });
        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(stub.callsTo('DELETE', ONE_PRICE)).toHaveLength(1));
        expect(stub.callsTo('DELETE', ONE_PRICE)[0]!.headers.get('If-Match')).toBe('"5"');
        expect(stub.unrouted).toEqual([]);
    });

    it('names the security\'s version as the dialog opened on it, not one a refetch brought in meanwhile', async () => {
        serve();
        const { queryClient } = renderPage('prices');
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: '+ Add price' }));
        const dialog = await screen.findByRole('dialog', { name: 'Add price' });
        await user.type(within(dialog).getByLabelText('Price *'), '13');
        // Another price is written elsewhere while the dialog is open, and the page reads the security again.
        live = { ...live, version: 8 };
        const reads = stub.callsTo('GET', ONE_SECURITY).length;
        await queryClient.invalidateQueries({ queryKey: ['security', LEDGER, SECURITY] });
        await waitFor(() => expect(stub.callsTo('GET', ONE_SECURITY).length).toBeGreaterThan(reads));
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('POST', PRICES)).toHaveLength(1));
        expect((stub.callsTo('POST', PRICES)[0]!.body as { version: number }).version).toBe(3);
    });

    it('a refused delete asks, and Keep mine deletes at the current version', async () => {
        serve();
        renderPage('prices');
        const user = userEvent.setup();
        let refuse = true;
        stub.on('DELETE', ONE_PRICE, (call: StubbedCall) => {
            if (refuse) { refuse = false; return conflictOf({ ...DETAIL, version: 9 }); }
            live = { ...live, version: Number(call.headers.get('If-Match')?.replaceAll('"', '')) + 1 };
            return undefined;
        });

        await user.click(await screen.findByRole('button', { name: /^Edit price for / }));
        const dialog = await screen.findByRole('dialog', { name: 'Edit price' });
        await user.click(within(dialog).getByRole('button', { name: 'Delete price' }));
        const confirm = await screen.findByRole('dialog', { name: 'Delete price?' });
        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));

        const asked = await askedDialog();
        expect(asked).toHaveTextContent('delete');
        await user.click(within(asked).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('DELETE', ONE_PRICE)).toHaveLength(2));
        expect(stub.callsTo('DELETE', ONE_PRICE).map((c) => c.headers.get('If-Match'))).toEqual(['"3"', '"9"']);
    });

    it('Use current on a refused price save sends nothing more and closes the dialog', async () => {
        serve();
        renderPage('prices');
        const user = userEvent.setup();
        stub.on('POST', PRICES, () => conflictOf({ ...DETAIL, version: 9 }));

        await user.click(await screen.findByRole('button', { name: '+ Add price' }));
        const dialog = await screen.findByRole('dialog', { name: 'Add price' });
        await user.type(within(dialog).getByLabelText('Price *'), '13');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await user.click(within(await askedDialog()).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add price' })).toBeNull());
        expect(stub.callsTo('POST', PRICES)).toHaveLength(1);
    });
});
