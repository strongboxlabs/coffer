import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { rateUnavailableTitle } from '@/lib/conversion';
import {
    formatCurrency,
    formatPrice,
    formatShares,
    formatSignedAmount,
    roundToMinorUnits,
} from '@/lib/money';
import type {
    AccountSummary,
    HoldingsViewDto,
    InvestmentRow,
    LedgerSummary,
    PositionDto,
    RateUnavailable,
} from '@/lib/types';

import { RegisterRouter } from '../../RegisterRouter';
import { SEARCH_DEBOUNCE_MS } from '../../shell/useDebouncedSearch';

/**
 * The investment register on a phone (the read side): rendered through the router with the
 * stored layout `phone`, mocked at `fetch`. Every name and figure is synthetic.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE = '00000000-0000-0000-0000-000000000200';
const HOLDINGS = '00000000-0000-0000-0000-000000000201';
const CATEGORY = '00000000-0000-0000-0000-000000000302';
const EURO = '00000000-0000-0000-0000-000000000303';
const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const ledger = (role: string): LedgerSummary => ({ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' });

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

function accountsIn(currency: string): AccountSummary[] {
    return [
        { ...base, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment', currencyCode: currency, holdingsAccountId: HOLDINGS },
        { ...base, id: CATEGORY, name: 'Dividends', accountType: 'category', categoryKind: 'income' },
        { ...base, id: EURO, name: 'Euro Savings', accountType: 'bank', currencyCode: 'EUR' },
    ];
}

let seq = 0;
const row = (over: Partial<InvestmentRow> = {}): InvestmentRow => {
    seq += 1;
    return {
        ...NO_NOTES,
        kind: 'investment', version: 1, id: `leg-${seq}`, accountId: BROKERAGE, payee: 'Payee One', amount: -420,
        postedAt: '2026-10-02T12:00:00Z', transactedAt: null, status: 'cleared', isHidden: false,
        balanceAfter: 6750.55, origin: 'manual', isPending: false, investmentAction: 'buy',
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        externalId: null, checkNumber: null, counterpartyId: 'cp-1', txnGroupId: null, legIndex: 0,
        counterpartyAccountId: null, counterpartyAccountName: null, counterpartyAccountType: null,
        headerId: `00000000-0000-0000-0000-0000000f${String(seq).padStart(4, '0')}`,
        clearedAt: null, clearedByUserId: null, createdAt: '2026-10-02T12:00:00Z',
        onlineMatchFitid: null, onlineMatchFiId: null, needsReview: false, securityId: 'sec-1',
        securityTicker: 'IDX', securityName: 'Index Fund', quantity: 10, unitPrice: 42, postingRole: 'security',
        ingestActionHint: null, ingestSecurityId: null, ingestShares: null, ingestUnitPrice: null,
        ingestFee: null, ingestAmount: null, ingestSecurityTickerHint: null, categoryAccountId: null,
        categoryAccountName: null, categoryAccountType: null, transferAccountId: null,
        transferAccountName: null, transferAccountType: null, feeAmount: null, feeCategoryId: null,
        feeCategoryName: null, providerRawPayload: null, headerAccountNetAmount: null, providerKey: null,
        isMergeWinner: false, importSource: null, derivedAction: 'buy', accountPostingsOnHeader: 1,
        headerTotalPostings: 2,
        ...over,
    };
};

const position = (over: Partial<PositionDto> = {}): PositionDto => ({
    securityId: 'sec-1', ticker: 'IDX', name: 'Index Fund', assetClass: null,
    quantity: 10, costBasis: 1800, costPerShare: 180, currentPrice: 200,
    priceAsOf: '2026-05-15', currentValue: 2000, unrealizedGain: 200, percentChange: 11.11,
    ...over,
});

const holdingsOf = (positions: PositionDto[], over: Partial<HoldingsViewDto['summary']> = {}): HoldingsViewDto => ({
    accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: 'USD',
    summary: {
        portfolioValue: 2000, costBasis: 1800, unrealizedGain: 200, percentChange: 11.11,
        cashBalance: 50, total: 2050, ...over,
    },
    positions,
});

interface Serve {
    role?: string;
    rows?: InvestmentRow[];
    currency?: string;
    holdings?: HoldingsViewDto;
    buckets?: { yearMonth: string; count: number; sampleHeaderId: string }[];
}

let stub: FetchStub;

function serve({ role = 'owner', rows = [row()], currency = 'USD', holdings, buckets = [] }: Serve = {}) {
    const dto = holdings ?? holdingsOf([position()]);
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger(role)])
        .on('GET', /\/accounts$/, accountsIn(currency))
        .on('GET', /\/securities$/, [{ id: 'sec-1', ticker: 'IDX', name: 'Index Fund' }])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, {
            entries: rows.map((r) => ({ kind: 'txn', txn: r, groupId: null, legs: null })),
            cursorForOlder: null, cursorForNewer: null,
        })
        .on('GET', /\/transactions\/index-buckets$/, buckets)
        .on('GET', /\/transactions\/status-counts$/, {
            all: rows.length, cleared: rows.length, uncleared: 0, reconciling: 0, scheduled: 0,
            needsReview: rows.filter((r) => r.needsReview).length, hidden: 0,
        })
        .on('GET', /\/transactions\/[^/]+\/legs$/, rows.slice(0, 1))
        .on('GET', /\/holdings$/, dto)
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, { count: 0, totalCount: 0, readOnlyCount: 0, sumOnAccount: 0 });
}

function renderAt(path = `/ledgers/${LEDGER_ID}/accounts/${BROKERAGE}`) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: RegisterRouter,
    });
    const ledgerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId',
        component: () => <main>ledger</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute, ledgerRoute]),
        history: createMemoryHistory({ initialEntries: [path] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

/** The one element whose own text is `text`, with a currency's no-break space read as a space. */
function leaf(root: HTMLElement, text: string): HTMLElement {
    const plain = (s: string | null) => (s ?? '').replace(/\u00a0/g, ' ');
    return within(root).getByText((_, el) => el !== null && el.children.length === 0 && plain(el.textContent) === plain(text));
}

/** Wait for the phone page and its first card. */
async function settled(): Promise<HTMLElement> {
    await screen.findByRole('heading', { level: 1, name: 'Brokerage A' });
    const [card] = await screen.findAllByRole('button', { name: /^Actions for / });
    return card!.parentElement as HTMLElement;
}

/** Let every request a gesture started return and render, so a negative is not checked early. */
async function flush() {
    for (let i = 0; i < 3; i++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    window.localStorage.setItem('coffer.layout', 'phone');
});
afterEach(() => {
    window.localStorage.removeItem('coffer.layout');
    vi.unstubAllGlobals();
});

describe('the router', () => {
    it('draws the phone page for an investment account when the layout is phone', async () => {
        serve();
        renderAt();
        await settled();

        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}`);
        expect(screen.getByRole('region', { name: 'Transactions' })).toBeInTheDocument();
        expect(screen.queryByRole('grid')).toBeNull();
        expect(stub.unrouted).toEqual([]);
    });

    it('draws the desktop page when the layout key is absent', async () => {
        window.localStorage.removeItem('coffer.layout');
        serve();
        renderAt();

        expect(await screen.findByRole('grid', { name: 'Transactions' })).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Back' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Transactions' })).toBeNull();
    });

    it('waits on a loading state while the accounts load, never the bank page', async () => {
        serve();
        let release!: (accounts: AccountSummary[]) => void;
        const held = new Promise<AccountSummary[]>((resolve) => { release = resolve; });
        stub.on('GET', /\/accounts$/, () => held);
        renderAt();

        expect(await screen.findByText('Loading…')).toBeInTheDocument();
        await flush();
        expect(screen.queryByRole('grid')).toBeNull();
        expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
        // The bank page would have started reading a register by now; nothing is mounted.
        expect(stub.callsTo('GET', /\/transactions$/)).toEqual([]);
        expect(stub.callsTo('GET', /\/holdings$/)).toEqual([]);

        release(accountsIn('USD'));
        await settled();
    });
});

describe('a card', () => {
    it.each(MATRIX)('prints its figures at the currency\'s places: %s', async (_, p, currency) => {
        const quantity = Number(p.quantity);
        const price = Number(p.buyPrice);
        const amount = -roundToMinorUnits(quantity * price, currency);
        serve({
            currency,
            rows: [row({
                quantity, unitPrice: price, amount, balanceAfter: 5000.5, feeAmount: 4.95,
                currencyCode: currency, balanceCurrencyCode: currency,
            })],
        });
        renderAt();
        const card = await settled();

        const text = card.textContent ?? '';
        expect(text).toContain(`${formatShares(quantity)} sh @ ${formatPrice(price, currency)}`);
        expect(text).toContain(formatSignedAmount(amount, currency));
        expect(text).toContain(`fee ${formatCurrency(4.95, currency)}`);
        expect(text).toContain(`Balance${formatCurrency(5000.5, currency)}`);
    });

    // Frame 1: the fee sits right-aligned beside the shares line of a trade, under the Amount.
    it.each(MATRIX)('prints a sale\'s fee right-aligned on the shares line: %s', async (_, p, currency) => {
        const quantity = Number(p.quantity);
        const price = Number(p.buyPrice);
        const amount = roundToMinorUnits(quantity * price, currency);
        serve({
            currency,
            rows: [row({
                investmentAction: 'sell', derivedAction: 'sell', quantity: -quantity, unitPrice: price, amount,
                feeAmount: 4.95, currencyCode: currency, balanceCurrencyCode: currency,
            })],
        });
        renderAt();
        const card = await settled();

        const fee = leaf(card, `fee ${formatCurrency(4.95, currency)}`);
        const shares = leaf(card, `${formatShares(quantity)} sh @ ${formatPrice(price, currency)}`);
        expect(fee.parentElement).toBe(shares.parentElement);
        // The desktop's Amount subtitle is sans, not mono.
        expect(fee).toHaveClass('ml-auto');
        expect(fee).not.toHaveClass('font-mono');
        expect(fee.compareDocumentPosition(shares) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    });

    it.each(MATRIX)('prints a transfer\'s fee right-aligned under its amount, with no shares line: %s', async (_, p, currency) => {
        const amount = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        serve({
            currency,
            rows: [row({
                investmentAction: 'transfer', derivedAction: 'transfer', securityId: null, securityTicker: null,
                securityName: null, quantity: 0, unitPrice: 0, amount, feeAmount: 4.95,
                transferAccountId: EURO, transferAccountName: 'Euro Savings', transferAccountType: 'bank',
                currencyCode: currency, balanceCurrencyCode: currency,
            })],
        });
        renderAt();
        const card = await settled();

        const fee = leaf(card, `fee ${formatCurrency(4.95, currency)}`);
        expect(fee).toHaveClass('ml-auto');
        expect(fee).not.toHaveClass('font-mono');
        expect(fee.parentElement!.textContent).toBe(fee.textContent);
        expect(card.textContent).not.toMatch(/ sh @ /);
    });

    it('prints a production share count exactly, on its own line', async () => {
        serve({ rows: [row({ quantity: 123456.789012, unitPrice: 8.1, amount: -1000000 })] });
        renderAt();
        const card = await settled();

        expect(within(card).getByText('123,456.789012 sh @ $8.10')).toBeInTheDocument();
    });

    it('names the action, the security, the payee and the date', async () => {
        serve({ rows: [row({ payee: 'Broker trade' })] });
        renderAt();
        const card = await settled();

        expect(within(card).getByText('Buy')).toBeInTheDocument();
        expect(within(card).getByText('IDX · Index Fund')).toBeInTheDocument();
        expect(within(card).getByText('Broker trade')).toBeInTheDocument();
        expect(within(card).getByRole('img', { name: 'Cleared' })).toBeInTheDocument();
    });

    it('marks a needs-review hint row with a warn chip and a label', async () => {
        serve({
            rows: [row({
                needsReview: true, investmentAction: null, derivedAction: null, ingestActionHint: 'buy',
                securityId: null, securityTicker: null, securityName: null, quantity: null, unitPrice: null,
            })],
        });
        renderAt();
        const card = await settled();

        expect(within(card).getByText('↗ Buy')).toBeInTheDocument();
        expect(within(card).getByText('Needs review')).toBeInTheDocument();
        expect(card).toHaveAttribute('data-needs-review', 'true');
    });

    it('shows a read-only row\'s badge and a tag line', async () => {
        serve({
            rows: [row({
                isReadOnly: true, notesKind: 'eventCounterpartOne', tags: ['Q4', 'Gifts'],
                categoryAccountId: CATEGORY, categoryAccountName: 'Dividends', categoryAccountType: 'category',
            })],
        });
        renderAt();
        const card = await settled();

        expect(within(card).getByText('↗ Investment')).toBeInTheDocument();
        expect(within(card).getByText('Dividends')).toBeInTheDocument();
        expect(card.textContent).toContain('Q4, Gifts');
    });

    it('draws a debit red and a scheduled row without the red', async () => {
        serve({
            rows: [
                row({ payee: 'Past', amount: -10, postedAt: '2026-10-02T12:00:00Z' }),
                row({ payee: 'Future', amount: -20, postedAt: '2999-01-01T12:00:00Z' }),
            ],
        });
        renderAt();
        await settled();

        const cards = screen.getAllByRole('button', { name: /^Actions for / }).map((b) => b.parentElement!);
        const past = cards.find((c) => c.textContent?.includes('Past'))!;
        const future = cards.find((c) => c.textContent?.includes('Future'))!;
        expect(within(past).getByText(formatSignedAmount(-10, 'USD'))).toHaveClass('text-state-danger');
        expect(within(future).getByText(formatSignedAmount(-20, 'USD'))).not.toHaveClass('text-state-danger');
        expect(future).toHaveAttribute('data-scheduled', 'true');
        expect(within(future).getByRole('img', { name: 'Scheduled' })).toBeInTheDocument();
    });

    // The register's row state is the whole row's: a scheduled row is italic and subtle, a part
    // with a colour of its own (the chips, the date, the Balance) keeps it and takes the italic,
    // and the Amount drops the red.
    it.each(MATRIX)('draws a scheduled row italic and subtle as a whole, and a past row\'s plain: %s', async (_, p, currency) => {
        const quantity = Number(p.quantity);
        const price = Number(p.buyPrice);
        const amount = -roundToMinorUnits(quantity * price, currency);
        const figures = { quantity, unitPrice: price, amount, balanceAfter: 5000.5, currencyCode: currency, balanceCurrencyCode: currency };
        serve({
            currency,
            rows: [
                row({ ...figures, payee: 'Past', postedAt: '2026-10-02T12:00:00Z' }),
                row({ ...figures, payee: 'Future', postedAt: '2999-01-01T12:00:00Z', memo: 'Planned', feeAmount: 4.95 }),
            ],
        });
        renderAt();
        await settled();

        const cards = screen.getAllByRole('button', { name: /^Actions for / }).map((b) => b.parentElement!);
        const futureCard = cards.find((c) => c.textContent?.includes('Future'))!;
        const pastCard = cards.find((c) => c.textContent?.includes('Past'))!;
        const parts = (card: HTMLElement) => ({
            amount: leaf(card, formatSignedAmount(amount, currency)),
            date: leaf(card, card.textContent!.includes('Future') ? 'Jan 1, 2999' : 'Oct 2, 2026'),
            balance: leaf(card, formatCurrency(5000.5, currency)),
            chip: within(card).getByText('Buy'),
        });

        expect(futureCard).toHaveClass('italic', 'text-text-subtle');
        expect(pastCard).not.toHaveClass('italic');
        expect(pastCard).not.toHaveClass('text-text-subtle');
        // Every part sits inside the italic card; none restates the italic or the subtle colour.
        const future = parts(futureCard);
        for (const el of Object.values(future)) {
            expect(el.closest('.italic')).toBe(futureCard);
            expect(el).not.toHaveClass('italic');
        }
        expect(future.amount).not.toHaveClass('text-state-danger');
        expect(future.amount).not.toHaveClass('text-text');
        // Parts with a colour of their own keep it, as on the register's row.
        expect(future.date).toHaveClass('text-text');
        expect(future.balance).toHaveClass('text-text');
        expect(leaf(pastCard, formatSignedAmount(amount, currency))).toHaveClass('text-state-danger');
        expect(parts(pastCard).chip.closest('.italic')).toBeNull();
    });

    // A box that cuts a long name (`truncate`) also cuts the slant of an italic last letter, so a
    // scheduled row's cut texts keep 2px of room after them (the payee and memo are held here).
    it('keeps room after a scheduled row\'s cut text, for the slant of its last letter', async () => {
        serve({
            rows: [row({
                payee: 'Scheduled purchase', memo: 'Monthly investment', postedAt: '2999-01-01T12:00:00Z', feeAmount: 4.95,
            })],
        });
        renderAt();
        await settled();

        const card = screen.getAllByRole('button', { name: /^Actions for / })[0]!.parentElement!;
        expect(card).toHaveClass('italic');
        const payee = leaf(card, 'Scheduled purchase');
        const memo = leaf(card, 'Monthly investment');
        for (const el of [payee, memo]) {
            const cut = el.classList.contains('truncate') ? el : el.closest('.truncate');
            expect(cut, el.textContent ?? '').not.toBeNull();
            expect(cut).toHaveClass('pr-0.5');
        }
    });

    it('fades a hidden row subtle, as the register\'s row does', async () => {
        serve({ rows: [row({ payee: 'Hidden one', isHidden: true }), row({ payee: 'Shown one' })] });
        renderAt();
        await settled();

        const cards = screen.getAllByRole('button', { name: /^Actions for / }).map((b) => b.parentElement!);
        expect(cards.find((c) => c.textContent?.includes('Hidden one'))).toHaveClass('text-text-subtle', 'opacity-60');
        expect(cards.find((c) => c.textContent?.includes('Shown one'))).not.toHaveClass('opacity-60');
    });

    it('opens the "no rate" sentence from a balance that needs a rate', async () => {
        const missing: RateUnavailable[] = [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-12-01', reason: 'rate_unavailable' }];
        serve({ rows: [row({ balanceAfter: null, balanceRateUnavailable: missing })] });
        renderAt();
        const card = await settled();

        await userEvent.click(within(card).getByRole('button', { name: 'no rate' }));
        const sheet = await screen.findByRole('dialog', { name: 'No rate' });
        expect(sheet).toHaveTextContent(rateUnavailableTitle(missing));
        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

// A viewer's register reads only. The write items an editor and an owner see are in
// InvestmentRegisterPhone.write.test.tsx.
describe.each([
    { role: 'viewer' },
])('the row sheet for $role', ({ role }) => {
    it('offers only Show other side and Show raw data, and no write anywhere', async () => {
        serve({ role, rows: [row({ counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Dividends' })] });
        renderAt();
        const card = await settled();

        expect(screen.queryByRole('button', { name: /new transaction/i })).toBeNull();
        expect(within(card).queryByTitle('Cycle reconciliation status')).toBeNull();

        await userEvent.click(within(card).getByRole('button', { name: /^Actions for / }));
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        const names = within(sheet).getAllByRole('button').map((b) => b.textContent?.trim());
        expect(names).toEqual(['', 'Show other side', 'Show raw data']);
        expect(within(sheet).getByRole('button', { name: 'Close' })).toBeInTheDocument();
        for (const write of ['Accept', 'Edit', 'Duplicate', 'Create reminder', 'Delete']) {
            expect(within(sheet).queryByRole('button', { name: new RegExp(write) })).toBeNull();
        }
    });
});

describe('the row sheet', () => {
    it('opens the raw data as a sheet and closes with its button', async () => {
        serve({ rows: [row({ counterpartyAccountId: CATEGORY })] });
        renderAt();
        const card = await settled();

        await userEvent.click(within(card).getByRole('button', { name: /^Actions for / }));
        await userEvent.click(await screen.findByRole('button', { name: 'Show raw data' }));

        const raw = await screen.findByRole('dialog', { name: /Raw/ });
        expect(raw).toHaveTextContent('"headerId"');
        await userEvent.click(within(raw).getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('names the transfer\'s direction and figure, the provenance and the merge', async () => {
        serve({
            rows: [row({
                investmentAction: 'transfer', derivedAction: 'transfer', securityId: null, securityTicker: null,
                securityName: null, quantity: null, unitPrice: null, amount: 2000,
                transferAccountId: EURO, transferAccountName: 'Euro Savings', transferAccountType: 'bank',
                transferAmount: -1840, transferCurrencyCode: 'EUR',
                origin: 'file_import', providerKey: 'ofx', isMergeWinner: true,
            })],
        });
        renderAt();
        const card = await settled();

        await userEvent.click(within(card).getByRole('button', { name: /^Actions for / }));
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        expect(sheet).toHaveTextContent('File import · OFX · merged ←');
        expect(sheet).toHaveTextContent(`Sent from Euro Savings · ${formatCurrency(-1840, 'EUR')}`);
    });

    it('prints what sync detected on a hint row', async () => {
        serve({
            rows: [row({
                needsReview: true, investmentAction: null, derivedAction: null, ingestActionHint: 'buy',
                securityId: null, securityTicker: null, securityName: null, quantity: null, unitPrice: null,
            })],
        });
        renderAt();
        const card = await settled();

        await userEvent.click(within(card).getByRole('button', { name: /^Actions for / }));
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        expect(sheet).toHaveTextContent('Detected Buy from sync');
    });

    it('prints why a read-only row is read-only', async () => {
        serve({ rows: [row({ isReadOnly: true, notesKind: 'eventCounterpartOne' })] });
        renderAt();
        const card = await settled();

        await userEvent.click(within(card).getByRole('button', { name: /^Actions for / }));
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        expect(sheet).toHaveTextContent('Part of an investment transaction in another account');
    });

    it('rings the card whose sheet is open and clears the ring on close', async () => {
        serve({ rows: [row()] });
        renderAt();
        const card = await settled();
        expect(card.style.boxShadow).toBe('');

        await userEvent.click(within(card).getByRole('button', { name: /^Actions for / }));
        await screen.findByRole('dialog');
        expect(card.style.boxShadow).toContain('var(--color-accent)');

        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(card.style.boxShadow).toBe('');
    });
});

describe('arrival', () => {
    const ANCHOR = '00000000-0000-0000-0000-0000000fa001';

    it('rings the arrival row only, and clears the ring on the next touch', async () => {
        const wanted = row({ payee: 'Anchored', headerId: ANCHOR });
        serve({ rows: [row({ payee: 'Bystander' }), wanted] });
        renderAt(`/ledgers/${LEDGER_ID}/accounts/${BROKERAGE}?focus=${ANCHOR}`);
        await settled();

        const anchored = document.querySelector<HTMLElement>(`[data-headerid="${ANCHOR}"]`)!;
        await waitFor(() => expect(anchored.style.boxShadow).toContain('var(--color-accent)'));
        const others = [...document.querySelectorAll<HTMLElement>('[data-headerid]')].filter((e) => e !== anchored);
        expect(others.map((e) => e.style.boxShadow)).toEqual(['']);

        fireEvent.pointerDown(document.body);
        await waitFor(() => expect(anchored.style.boxShadow).toBe(''));
    });

    it('rings nothing when the server did not place the anchor', async () => {
        serve({ rows: [row({ payee: 'Unrelated' })] });
        renderAt(`/ledgers/${LEDGER_ID}/accounts/${BROKERAGE}?focus=${ANCHOR}`);
        const card = await settled();

        await flush();
        expect(card.style.boxShadow).toBe('');
    });
});

describe('the portfolio bar and the Holdings view', () => {
    it('prints the summary and names the position count on the switch', async () => {
        serve({ holdings: holdingsOf([position()]) });
        renderAt();
        await settled();

        expect(await screen.findByText(formatCurrency(2050, 'USD'))).toBeInTheDocument();
        expect(screen.getByText('Unrealized').parentElement).toHaveTextContent(`${formatCurrency(200, 'USD')}(11.11%)`);
        expect(screen.getByRole('button', { name: 'Holdings (1)' })).toBeInTheDocument();
    });

    it.each(MATRIX)('prints the bar and the position card at the currency\'s places: %s', async (_, p, currency) => {
        const quantity = Number(p.quantity);
        const price = Number(p.buyPrice);
        const costBasis = roundToMinorUnits(quantity * price, currency);
        const currentValue = roundToMinorUnits(quantity * price * 2, currency);
        serve({
            currency,
            holdings: {
                ...holdingsOf([
                    position({
                        quantity, costPerShare: price, costBasis, currentPrice: price * 2, currentValue,
                        unrealizedGain: roundToMinorUnits(currentValue - costBasis, currency), percentChange: 100,
                    }),
                ], { portfolioValue: currentValue, cashBalance: 0, total: currentValue, costBasis }),
                currencyCode: currency,
            },
        });
        renderAt();
        await settled();

        // Total and Portfolio are the same figure here, so the bar prints it twice.
        // (Matched on the figure's exact characters: a currency's symbol may carry a no-break space.)
        const figure = formatCurrency(currentValue, currency);
        await waitFor(() => expect(
            screen.getAllByText((_, el) => el !== null && el.children.length === 0 && el.textContent === figure),
        ).toHaveLength(2));

        await userEvent.click(await screen.findByRole('button', { name: 'Holdings (1)' }));
        const card = (await screen.findByText('IDX')).closest('div[class*="border-b"]') as HTMLElement;
        const text = card.textContent ?? '';
        expect(text).toContain(formatShares(quantity));
        expect(text).toContain(`Price${formatPrice(price * 2, currency)}`);
        expect(text).toContain(`Cost / Share${formatPrice(price, currency)}`);
        expect(text).toContain(`Cost Basis${formatCurrency(costBasis, currency)}`);
        expect(text).toContain(formatCurrency(currentValue, currency));
    });

    it('opens a "no rate" sheet from a portfolio figure that waits on a rate', async () => {
        const missing: RateUnavailable[] = [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-12-01', reason: 'rate_unavailable' }];
        serve({
            holdings: holdingsOf([position()], {
                total: null, portfolioValue: null, unrealizedGain: null, percentChange: null, rateUnavailable: missing,
            }),
        });
        renderAt();
        await settled();

        const buttons = await screen.findAllByRole('button', { name: 'no rate' });
        expect(buttons.length).toBeGreaterThanOrEqual(3);
        await userEvent.click(buttons[0]!);
        expect(await screen.findByRole('dialog', { name: 'No rate' })).toHaveTextContent(rateUnavailableTitle(missing));
    });

    it('switches to the position cards and back, with the list gone while away', async () => {
        serve({
            holdings: holdingsOf([
                position(),
                position({
                    securityId: 'sec-2', ticker: 'BND', name: 'Bond Fund', currentPrice: 98.4, priceCurrencyCode: 'EUR',
                    currentValue: 4920, accountValue: 5348.04, unrealizedGain: 138.04, percentChange: 2.65,
                }),
                position({
                    securityId: 'sec-3', ticker: null, name: 'Unpriced Fund', currentPrice: null, currentValue: null,
                    unrealizedGain: null, percentChange: null,
                }),
            ]),
        });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'Holdings (3)' }));
        expect(screen.queryByRole('button', { name: /^Actions for / })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Show: / })).toBeNull();

        const foreign = (await screen.findByText('BND')).closest('div[class*="border-b"]') as HTMLElement;
        expect(foreign).toHaveTextContent(formatCurrency(5348.04, 'USD'));
        expect(foreign).toHaveTextContent(formatCurrency(4920, 'EUR'));
        expect(foreign).toHaveTextContent(formatPrice(98.4, 'EUR'));

        const unpriced = screen.getByText('Unpriced Fund').closest('div[class*="border-b"]') as HTMLElement;
        for (const label of ['Price', 'Unrealized', '% Change']) {
            const line = within(unpriced).getByText(label).parentElement!;
            expect(line).toHaveTextContent('–');
        }

        await userEvent.click(screen.getByRole('button', { name: 'Activity' }));
        expect(await screen.findByRole('button', { name: /^Actions for / })).toBeInTheDocument();
    });

    // The desktop's holdings view prints its labels in small capitals, a position's name medium
    // and its Current Value at normal weight; the phone keeps those cues at its own sizes.
    it('prints the labels in small capitals, a position\'s name medium and its value at normal weight', async () => {
        serve({ holdings: holdingsOf([position()]) });
        renderAt();
        await settled();

        for (const label of ['Total', 'Portfolio', 'Cash', 'Unrealized']) {
            const el = await screen.findByText(label);
            expect(el).toHaveClass('uppercase', 'font-semibold', 'tracking-wider', 'text-text-muted');
        }
        // The Total is the one figure the register's summary sets strong.
        expect(screen.getByText('Total').nextElementSibling).toHaveClass('font-semibold');
        expect(screen.getByText('Cash').nextElementSibling).not.toHaveClass('font-semibold');

        await userEvent.click(await screen.findByRole('button', { name: 'Holdings (1)' }));
        const card = (await screen.findByText('IDX')).closest('div[class*="border-b"]') as HTMLElement;
        expect(within(card).getByText('IDX')).toHaveClass('font-medium');
        expect(within(card).getByText('IDX')).not.toHaveClass('font-semibold');
        const value = within(card).getByText('Current Value');
        expect(value).toHaveClass('uppercase', 'tracking-wider');
        expect(value.nextElementSibling).not.toHaveClass('font-semibold');
        expect(within(card).getByText('Shares')).toHaveClass('uppercase');
    });

    it('draws a loss red', async () => {
        serve({
            holdings: holdingsOf([position({ currentValue: 1500, unrealizedGain: -300, percentChange: -16.67 })], {
                unrealizedGain: -300, percentChange: -16.67,
            }),
        });
        renderAt();
        await settled();

        const unrealized = (await screen.findByText('Unrealized')).parentElement!;
        expect(within(unrealized).getByText(/-16\.67%/).parentElement).toHaveClass('text-state-danger');
    });

    it('says so when the account holds nothing', async () => {
        serve({ holdings: holdingsOf([]) });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'Holdings (0)' }));
        expect(await screen.findByText('No holdings yet.')).toBeInTheDocument();
        expect(screen.getByText('Add an investment transaction to populate this view.')).toBeInTheDocument();
    });

    it('names the failure when the portfolio cannot be read', async () => {
        serve();
        stub.on('GET', /\/holdings$/, problem(500, 'The portfolio could not be read.'));
        renderAt();
        await settled();

        const alerts = await screen.findAllByRole('alert');
        expect(alerts[0]).toHaveTextContent('The portfolio could not be read.');
    });
});

describe('the states of the list', () => {
    it('says the account is empty and points at the sync, not at an import here', async () => {
        serve({ rows: [] });
        renderAt();
        await screen.findByRole('heading', { level: 1, name: 'Brokerage A' });

        expect(await screen.findByText('No transactions in this account.')).toBeInTheDocument();
        expect(screen.getByText('Import a statement on the desktop layout, or wait for the next sync.')).toBeInTheDocument();
    });

    it('names a failed read of the register', async () => {
        serve();
        stub.on('GET', /\/transactions$/, problem(500, 'The register could not be read.'));
        renderAt();
        await screen.findByRole('heading', { level: 1, name: 'Brokerage A' });

        const alert = await screen.findByText('The register could not be read.');
        expect(alert).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Actions for / })).toBeNull();
    });

    // Select needs loaded rows, so a failed read offers none. New transaction stays, as on the
    // desktop register, whose controls bar keeps its New button over a failed list (ADR-0134
    // named change 16).
    it('offers no Select over a failed read, and keeps New transaction as the desktop does', async () => {
        serve();
        stub.on('GET', /\/transactions$/, problem(500, 'The register could not be read.'));
        renderAt();
        await screen.findByRole('heading', { level: 1, name: 'Brokerage A' });
        await screen.findByText('The register could not be read.');

        expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
        expect(screen.getByRole('button', { name: 'New transaction' })).toBeInTheDocument();
    });
});

describe('Show, Sort, Filter and Search', () => {
    it('draws Show and Sort at 14px with a 4px gap, and Filter as a funnel', async () => {
        serve();
        renderAt();
        await settled();

        for (const name of [/^Show: /, /^Sort: /]) {
            expect(screen.getByRole('button', { name })).toHaveClass('text-sm', 'gap-1', 'px-2');
        }
        expect(screen.getByRole('button', { name: 'Filter' }).querySelector('svg.lucide-funnel')).not.toBeNull();
    });

    it('picks a view from the Show sheet, with the counts, and applies it', async () => {
        serve({ rows: [row({ needsReview: true })] });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'Show: All 1' }));
        const sheet = await screen.findByRole('dialog', { name: 'Show' });
        const views = within(sheet).getAllByRole('radio').map((r) => r.textContent?.replace('✓', ''));
        expect(views).toEqual([
            'All1', 'Cleared1', 'Uncleared0', 'Reconciling0', 'Scheduled0', 'Needs review1', 'Hidden0',
        ]);
        expect(within(sheet).getByRole('radio', { name: /^All/ })).toHaveAttribute('aria-checked', 'true');

        await userEvent.click(within(sheet).getByRole('radio', { name: /^Needs review/ }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(await screen.findByRole('button', { name: 'Show: Needs review 1' })).toBeInTheDocument();
    });

    it('picks a sort and flips it by picking it again', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Sort: Date' }));
        const sheet = await screen.findByRole('dialog', { name: 'Sort' });
        expect(within(sheet).getAllByRole('radio').map((r) => r.textContent?.replace(/[↑↓]/, ''))).toEqual([
            'Date', 'Amount', 'Payee', 'Category', 'Security', 'Shares', 'Price', 'Action',
        ]);
        expect(within(sheet).getByRole('radio', { name: /^Date/ })).toHaveTextContent('↓');

        await userEvent.click(within(sheet).getByRole('radio', { name: /^Shares/ }));
        expect(await screen.findByRole('button', { name: 'Sort: Shares' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Sort: Shares' })).toHaveTextContent('↓');

        await userEvent.click(screen.getByRole('button', { name: 'Sort: Shares' }));
        await userEvent.click(await screen.findByRole('radio', { name: /^Shares/ }));
        expect(await screen.findByRole('button', { name: 'Sort: Shares' })).toHaveTextContent('↑');
    });

    it('filters by a date, counts it on the button and in a chip, and clears it', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        fireEvent.change(within(sheet).getByLabelText('Date from'), { target: { value: '2026-01-01' } });
        expect(await screen.findByRole('dialog', { name: 'Filter · 1' })).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Done' }));

        expect(await screen.findByRole('button', { name: 'Filter · 1' })).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/transactions$/).some((c) => c.search.get('date_from') === '2026-01-01')).toBe(true);
        const chip = await screen.findByRole('button', { name: /^Remove filter: / });
        await userEvent.click(chip);
        await waitFor(() => expect(screen.queryByRole('button', { name: /^Remove filter: / })).toBeNull());
        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
    });

    it('picks a category on the sheet\'s second page and removes it with its pill', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Categories' }));
        const page = await screen.findByRole('dialog', { name: 'Categories' });
        await userEvent.click(within(page).getByRole('checkbox', { name: /Dividends/ }));
        await userEvent.click(within(page).getByRole('button', { name: 'Done' }));

        const pills = await screen.findByRole('list', { name: 'Category' });
        expect(within(pills).getByText('Dividends')).toBeInTheDocument();
        await userEvent.click(within(pills).getByRole('button', { name: 'Remove Dividends' }));
        await waitFor(() => expect(screen.queryByRole('list', { name: 'Category' })).toBeNull());
    });

    it('applies a search on Enter, pins it, and clears it', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'dividend{Enter}');

        const pinned = await screen.findByRole('button', { name: 'Search: dividend' });
        expect(screen.getByRole('button', { name: 'Search transactions' })).toHaveAttribute('aria-pressed', 'true');
        expect(stub.callsTo('GET', /\/transactions$/).some((c) => c.search.get('search') === 'dividend')).toBe(true);
        // Search is not counted on the Filter button.
        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
        expect(pinned).toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Search: dividend' })).toBeNull());
        expect(screen.getByRole('button', { name: 'Search transactions' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('draws the Search button as the Filter button when a filter applies, accent text on the soft accent, and leaves it plain otherwise', async () => {
        serve();
        renderAt();
        await settled();
        const plain = screen.getByRole('button', { name: 'Search transactions' });
        expect(plain).toHaveClass('bg-surface', 'text-text');
        expect(plain).not.toHaveClass('bg-accent-soft');

        await userEvent.click(plain);
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'dividend{Enter}');

        await screen.findByRole('button', { name: 'Search: dividend' });
        const applied = screen.getByRole('button', { name: 'Search transactions' });
        expect(applied).toHaveClass('bg-accent-soft', 'border-accent', 'text-accent');
        expect(applied).not.toHaveClass('bg-accent');
        expect(applied).not.toHaveClass('text-text-inverse');
    });

    it('does not apply a search that was cleared before the pause ended', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'abc');
        await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, SEARCH_DEBOUNCE_MS + 200));
        });
        await flush();

        expect(stub.callsTo('GET', /\/transactions$/).some((c) => c.search.get('search') === 'abc')).toBe(false);
        expect(screen.queryByRole('button', { name: 'Search: abc' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Search transactions' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('re-reads nothing when the search is cleared with nothing applied', async () => {
        serve();
        renderAt();
        await settled();
        await flush();
        const before = stub.callsTo('GET', /\/transactions$/).length;

        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        await flush();

        expect(stub.callsTo('GET', /\/transactions$/)).toHaveLength(before);
    });

    it('clears the search too when the Filter sheet\'s Clear all is pressed, as the desktop\'s Clear all does', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'dividend{Enter}');
        await screen.findByRole('button', { name: 'Search: dividend' });

        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        fireEvent.change(within(sheet).getByLabelText('Date from'), { target: { value: '2026-01-01' } });
        const edited = await screen.findByRole('dialog', { name: 'Filter · 1' });
        await userEvent.click(within(edited).getByRole('button', { name: 'Clear all' }));

        // The sheet's own count is back to none (its title drops the count)...
        await screen.findByRole('dialog', { name: 'Filter' });
        await userEvent.click(screen.getByRole('button', { name: 'Done' }));
        await flush();

        // ...and so is the search: nothing is pinned, and the next read carries none.
        expect(screen.queryByRole('button', { name: 'Search: dividend' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Search transactions' })).toHaveAttribute('aria-pressed', 'false');
        const reads = stub.callsTo('GET', /\/transactions$/);
        expect(reads[reads.length - 1]!.search.get('search')).toBeNull();
    });

    it('offers Clear all while only a search applies, and clears it', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'dividend{Enter}');
        await screen.findByRole('button', { name: 'Search: dividend' });

        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        const clearAll = within(sheet).getByRole('button', { name: 'Clear all' });
        expect(clearAll).not.toHaveAttribute('disabled');
        await userEvent.click(clearAll);
        await flush();

        expect(screen.queryByRole('button', { name: 'Search: dividend' })).toBeNull();
        expect(within(await screen.findByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Clear all' })).toBeDisabled();
    });

    it('words the second page as the desktop list does', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Categories' }));
        const page = await screen.findByRole('dialog', { name: 'Categories' });
        const box = within(page).getByRole('searchbox', { name: 'Search categories' });
        expect(box).toHaveAttribute('placeholder', 'Search categories…');

        await userEvent.type(box, 'zzz');
        expect(within(page).getByText('No matches')).toBeInTheDocument();
    });
});

describe('More and Jump to date', () => {
    const BUCKETS = [
        { yearMonth: '2026-10', count: 3, sampleHeaderId: '00000000-0000-0000-0000-0000000b0010' },
        { yearMonth: '2026-03', count: 2, sampleHeaderId: '00000000-0000-0000-0000-0000000b0003' },
    ];

    it('offers no More button while there is nothing in it', async () => {
        serve({ buckets: [BUCKETS[0]!] });
        renderAt();
        await settled();

        expect(screen.getByRole('button', { name: /^Sort/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });

    it('jumps to the nearest month, and refuses an empty date', async () => {
        serve({ buckets: BUCKETS });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Jump to date' }));
        const sheet = await screen.findByRole('dialog', { name: 'Jump to date' });

        await userEvent.click(within(sheet).getByRole('button', { name: 'Jump' }));
        expect(await within(sheet).findByRole('alert')).toHaveTextContent('Pick a date.');

        fireEvent.change(within(sheet).getByLabelText('Date'), { target: { value: '2026-04-15' } });
        await userEvent.click(within(sheet).getByRole('button', { name: 'Jump' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => {
            expect(stub.callsTo('GET', /\/transactions$/).some(
                (c) => c.search.get('starting_at_header_id') === BUCKETS[1]!.sampleHeaderId
                    || [...c.search.values()].includes(BUCKETS[1]!.sampleHeaderId),
            )).toBe(true);
        });
    });
});
