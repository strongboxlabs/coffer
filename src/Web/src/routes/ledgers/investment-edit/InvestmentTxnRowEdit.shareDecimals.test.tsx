import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from './validation';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';

/**
 * A typed share count is held to the security's share decimals (ADR-0120): the
 * editor refuses one with more places, names the security with a link to its page,
 * and leaves a derived count and an untouched stored count alone. Mocked at `fetch`.
 */

import { editorConflictFixture } from '@/routes/ledgers/register/shell/editorConflictFixture';

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';

const BROKERAGE: AccountSummary = {
    id: BROKERAGE_ID, name: 'Brokerage A', ledgerId: LEDGER_ID, parentId: null, accountType: 'investment',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null,
    needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
};

const security = (shareDecimals: number) => ({
    id: SECURITY_ID, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: null, exchange: null,
    isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD',
    shareDecimals,
});

const BUY: InvestmentTxnDraft = {
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-03', transactedAt: '', action: 'buy', payee: '',
    memo: '', checkNumber: '', securityId: SECURITY_ID, shares: 2, price: 50, amount: 100,
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
};

const PATCH = /\/investment-transactions\/[^/]+$/;

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE_ID, accountName: 'Brokerage A', currencyCode: 'USD',
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('PATCH', PATCH, []);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

async function renderEditor(shareDecimals: number, draft: InvestmentTxnDraft = BUY) {
    stub.on('GET', /\/securities$/, [security(shareDecimals)]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={queryClient}>
            <InvestmentTxnRowEdit
                ledgerId={LEDGER_ID}
                brokerageAccountId={BROKERAGE_ID}
                accounts={[BROKERAGE]}
                isTradeCommission={false}
                cols="1fr"
                onCancel={() => {}}
                mode={{ kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, initialDraft: draft, needsReview: false, onSaved: vi.fn() }}
            />
        </QueryClientProvider>,
    );
    // The security list settles before the field is judged against it.
    await waitFor(() => expect(stub.callsTo('GET', /\/securities$/).length).toBeGreaterThan(0));
    return {
        shares: await screen.findByLabelText('Shares') as HTMLInputElement,
        save: screen.getByRole('button', { name: 'Save' }),
    };
}

const typeShares = (input: HTMLElement, text: string) => fireEvent.change(input, { target: { value: text } });

describe('the investment editor holds a typed share count to the security\'s share decimals', () => {
    it('refuses more places, names the security with a link to its page, and does not save', async () => {
        const { shares, save } = await renderEditor(4);

        typeShares(shares, '1.23456');

        const message = await screen.findByText(/allows 4 decimal places in shares\./);
        expect(message).toHaveTextContent("Fund A allows 4 decimal places in shares. Change it on the security's page.");
        const link = screen.getByRole('link', { name: 'Fund A' });
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/securities/${SECURITY_ID}`);
        expect(shares).toHaveAttribute('aria-invalid', 'true');
        expect(save).toBeDisabled();
        fireEvent.click(save);
        expect(stub.callsTo('PATCH', PATCH)).toHaveLength(0);
    });

    it('says "1 decimal place" for one and "0 decimal places" for none', async () => {
        const { shares } = await renderEditor(1);
        typeShares(shares, '1.25');
        expect(await screen.findByText(/allows 1 decimal place in shares\./)).toBeInTheDocument();

        typeShares(shares, '1.5');
        await waitFor(() => expect(screen.queryByText(/allows 1 decimal place/)).toBeNull());
    });

    it('says "0 decimal places" on a whole-share security', async () => {
        const { shares } = await renderEditor(0);

        typeShares(shares, '0.5');

        expect(await screen.findByText(/allows 0 decimal places in shares\./)).toBeInTheDocument();
    });

    it.each([['1.2345'], ['1.50'], ['10'], ['0.1']])('accepts %s places or fewer, trailing zeros not counted', async (typed) => {
        const { shares, save } = await renderEditor(4);

        typeShares(shares, typed);
        fireEvent.click(save);

        await waitFor(() => expect(stub.callsTo('PATCH', PATCH)).toHaveLength(1));
        expect((stub.callsTo('PATCH', PATCH)[0]!.body as { shares: number }).shares).toBe(Number(typed));
        expect(screen.queryByText(/decimal places? in shares/)).toBeNull();
    });

    it('does not limit a count the editor derived from the amount and price, and says so to the server', async () => {
        // Amount over price at six places: more than this security's four.
        const { shares, save } = await renderEditor(4, { ...BUY, shares: null, price: null, amount: 100 });

        fireEvent.change(await screen.findByLabelText('Price'), { target: { value: '3' } });

        await waitFor(() => expect(shares.value).toBe('33.333333'));
        expect(screen.queryByText(/decimal places? in shares/)).toBeNull();
        expect(save).toBeEnabled();
        fireEvent.click(save);
        await waitFor(() => expect(stub.callsTo('PATCH', PATCH)).toHaveLength(1));
        expect(stub.callsTo('PATCH', PATCH)[0]!.body).toMatchObject({ shares: 33.333333, sharesDerived: true });
    });

    it('limits that count once it is typed over', async () => {
        const { shares } = await renderEditor(4, { ...BUY, shares: null, price: null, amount: 100 });
        fireEvent.change(await screen.findByLabelText('Price'), { target: { value: '3' } });
        await waitFor(() => expect(shares.value).toBe('33.333333'));

        typeShares(shares, '33.33333');

        expect(await screen.findByText(/allows 4 decimal places in shares\./)).toBeInTheDocument();
    });

    it('does not judge a stored count left as it opened, and sends it without the derived mark', async () => {
        const { shares, save } = await renderEditor(2, { ...BUY, shares: 1.23456789, price: 10, amount: 12.35 });

        expect(shares.value).toBe('1.23456789');
        expect(screen.queryByText(/decimal places? in shares/)).toBeNull();
        expect(save).toBeEnabled();
        fireEvent.click(save);

        await waitFor(() => expect(stub.callsTo('PATCH', PATCH)).toHaveLength(1));
        const body = stub.callsTo('PATCH', PATCH)[0]!.body as { shares: number };
        expect(body.shares).toBe(1.23456789);
        expect(body).not.toHaveProperty('sharesDerived');
    });

    it('judges the stored count again once it is changed', async () => {
        const { shares } = await renderEditor(2, { ...BUY, shares: 1.23456789, price: 10, amount: 12.35 });

        typeShares(shares, '1.234');

        expect(await screen.findByText(/allows 2 decimal places in shares\./)).toBeInTheDocument();
    });
});

describe('the places limit across securities, occurrences and a second tab', () => {
    const OTHER_ID = '00000000-0000-0000-0000-000000000901';
    const other = (shareDecimals: number) => ({
        ...security(shareDecimals), id: OTHER_ID, ticker: 'FNDB', name: 'Fund B',
    });

    it('opens the security\'s page in a new tab, so the draft is kept', async () => {
        const { shares } = await renderEditor(4);

        typeShares(shares, '1.23456');

        const link = await screen.findByRole('link', { name: 'Fund A' });
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/securities/${SECURITY_ID}`);
        expect(link).toHaveAttribute('target', '_blank');
        expect(link.getAttribute('rel')).toContain('noopener');
    });

    it('clears the message when the window is focused again and the security now allows the places', async () => {
        const { shares, save } = await renderEditor(2);
        typeShares(shares, '1.234');
        await screen.findByText(/allows 2 decimal places in shares\./);

        // The setting is raised on the security's page in the other tab.
        stub.on('GET', /\/securities$/, [security(4)]);
        act(() => {
            focusManager.setFocused(false);
            focusManager.setFocused(true);
        });

        await waitFor(() => expect(screen.queryByText(/decimal places? in shares/)).toBeNull());
        expect(shares.value).toBe('1.234');
        expect(save).toBeEnabled();
    });

    it('judges a stored count again once another security is picked', async () => {
        stub.on('GET', /\/securities$/, [security(12), other(2)]);
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={queryClient}>
                <InvestmentTxnRowEdit
                    ledgerId={LEDGER_ID}
                    brokerageAccountId={BROKERAGE_ID}
                    accounts={[BROKERAGE]}
                    isTradeCommission={false}
                    cols="1fr"
                    onCancel={() => {}}
                    mode={{
                        kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, needsReview: false, onSaved: vi.fn(),
                        initialDraft: { ...BUY, shares: 1.23456, price: 10, amount: 12.35 },
                    }}
                />
            </QueryClientProvider>,
        );
        const picker = await screen.findByRole('combobox', { name: 'Security' });
        await waitFor(() => expect(stub.callsTo('GET', /\/securities$/).length).toBeGreaterThan(0));
        expect(screen.queryByText(/decimal places? in shares/)).toBeNull();

        await userEvent.clear(picker);
        await userEvent.type(picker, 'FNDB');
        await userEvent.click(await screen.findByRole('option', { name: 'FNDB · Fund B' }));

        expect(await screen.findByText(/allows 2 decimal places in shares\./)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Fund B' })).toBeInTheDocument();
    });

    describe('a reminder occurrence, which opens on its template\'s count', () => {
        async function renderFire(initialIsStored?: boolean) {
            stub.on('GET', /\/securities$/, [security(2)]);
            const onSubmit = vi.fn();
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            render(
                <QueryClientProvider client={queryClient}>
                    <InvestmentTxnRowEdit
                        ledgerId={LEDGER_ID}
                        brokerageAccountId={BROKERAGE_ID}
                        accounts={[BROKERAGE]}
                        isTradeCommission={false}
                        cols="1fr"
                        onCancel={() => {}}
                        mode={{
                            kind: 'fire', onSubmit,
                            initialDraft: { ...BUY, shares: 1.23456, price: 10, amount: 12.35 },
                            ...(initialIsStored === undefined ? {} : { initialIsStored }),
                        }}
                    />
                </QueryClientProvider>,
            );
            await waitFor(() => expect(stub.callsTo('GET', /\/securities$/).length).toBeGreaterThan(0));
            return {
                onSubmit,
                shares: await screen.findByLabelText('Shares') as HTMLInputElement,
                post: screen.getByRole('button', { name: /^(Save|Post)/ }),
            };
        }

        it('posts the template\'s count untouched, and judges it once changed', async () => {
            const { onSubmit, shares, post } = await renderFire();

            expect(screen.queryByText(/decimal places? in shares/)).toBeNull();
            expect(post).toBeEnabled();
            fireEvent.click(post);
            expect(onSubmit).toHaveBeenCalledTimes(1);
            expect(onSubmit.mock.calls[0]![0]).toMatchObject({ shares: 1.23456 });

            typeShares(shares, '1.2345');
            expect(await screen.findByText(/allows 2 decimal places in shares\./)).toBeInTheDocument();
        });

        it('holds a copied count to the limit when the draft is a reminder create, not a stored template', async () => {
            const { post } = await renderFire(false);

            expect(await screen.findByText(/allows 2 decimal places in shares\./)).toBeInTheDocument();
            expect(post).toBeDisabled();
        });
    });
});
