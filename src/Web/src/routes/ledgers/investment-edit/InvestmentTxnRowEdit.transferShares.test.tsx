import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import { legsToDraft, type InvestmentLegView } from './legsToDraft';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { formatCurrency } from '@/lib/money';
import { TRANSFER_SHAPES, lotsAndReinvest, lotsOnly, transferLegs } from '@/lib/boundaryTestFixtures';
import type { AccountSummary } from '@/lib/types';

/**
 * A transfer of shares opened from its destination's register (ADR-0119 D14). Its
 * draft is oriented source to destination whichever register opened it, and every
 * field reads the draft's brokerage, the source: the lot preview lists the source's
 * lots, the destination picker holds the destination and leaves the source out, a
 * read-only "From" names the source, and the save sends source to destination with
 * the register it was opened from as ?account_id=. Mocked at `fetch`; every name here
 * is synthetic.
 */

import { editorConflictFixture } from '@/routes/ledgers/register/shell/editorConflictFixture';

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const SOURCE_ID = '00000000-0000-0000-0000-000000000201';
const SOURCE_HOLDINGS_ID = '00000000-0000-0000-0000-000000000211';
const DEST_ID = '00000000-0000-0000-0000-000000000202';
const DEST_HOLDINGS_ID = '00000000-0000-0000-0000-000000000212';
const OTHER_ID = '00000000-0000-0000-0000-000000000203';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';

const brokerage = (
    id: string, name: string, holdingsAccountId: string | null, currencyCode: string,
): AccountSummary => ({
    id, name, ledgerId: LEDGER_ID, parentId: null, accountType: 'investment', categoryKind: null,
    currencyCode, isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0,
    holdingsAccountId, version: 1, isTradeCommission: false,
});

// The destination keeps another currency, so the preview's costs say whose they are:
// the lots are the source's, in its currency.
const ACCOUNTS: AccountSummary[] = [
    brokerage(SOURCE_ID, 'Brokerage A', SOURCE_HOLDINGS_ID, 'USD'),
    brokerage(DEST_ID, 'Brokerage B', DEST_HOLDINGS_ID, 'EUR'),
    brokerage(OTHER_ID, 'Brokerage C', null, 'USD'),
];

const header = {
    postedAt: '2026-05-15T00:00:00Z',
    transactedAt: null,
    payee: null,
    memo: 'Moved in kind',
    checkNumber: null,
    tags: ['rollover'],
};

function leg(over: Partial<InvestmentLegView>): InvestmentLegView {
    return {
        accountId: '', amount: 0, postingRole: 'security', securityId: null, quantity: null,
        unitPrice: null, legIndex: 0, ...over,
    };
}

/** Ten shares moving from the source to the destination in two lots: each lot a
 *  posting on each side, the source's holdings leg negative, the destination's
 *  positive. */
const LEGS: InvestmentLegView[] = [
    leg({ accountId: SOURCE_ID, legIndex: 0 }),
    leg({ accountId: SOURCE_HOLDINGS_ID, amount: -400, securityId: SECURITY_ID, quantity: -4, legIndex: 0 }),
    leg({ accountId: SOURCE_ID, legIndex: 1 }),
    leg({ accountId: SOURCE_HOLDINGS_ID, amount: -600, securityId: SECURITY_ID, quantity: -6, legIndex: 1 }),
    leg({ accountId: DEST_ID, legIndex: 2 }),
    leg({ accountId: DEST_HOLDINGS_ID, amount: 400, securityId: SECURITY_ID, quantity: 4, legIndex: 2 }),
    leg({ accountId: DEST_ID, legIndex: 3 }),
    leg({ accountId: DEST_HOLDINGS_ID, amount: 600, securityId: SECURITY_ID, quantity: 6, legIndex: 3 }),
];

describe('legsToDraft — a transfer of shares', () => {
    it.each([
        ['its source', SOURCE_ID],
        ['its destination', DEST_ID],
    ])('opened from %s is the source to the destination, the shares positive', (_, viewing) => {
        const draft = legsToDraft('transfer_shares', viewing, header, LEGS);
        expect(draft).toMatchObject({
            action: 'transfer_shares',
            brokerageAccountId: SOURCE_ID,
            transferAccountId: DEST_ID,
            securityId: SECURITY_ID,
            shares: 10,
            memo: 'Moved in kind',
            tags: ['rollover'],
        });
    });
});

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/securities$/, [{
            id: SECURITY_ID, ticker: 'SECA', cusip: null, name: 'Security A', assetClass: null, exchange: null,
            isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD',
        }])
        .on('GET', /\/holdings$/, (call: { path: string }) => ({
            accountId: call.path.split('/')[5], accountName: 'Brokerage', currencyCode: 'USD',
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        }))
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('GET', /\/lots$/, (call: { path: string }) => ({
            // Each account's lots are its own, so the preview shows whose it read.
            lots: call.path.includes(SOURCE_ID)
                ? [{ lotId: 'lot-source', acquiredAt: '2019-01-01T00:00:00Z', quantity: 10, unitCost: 100 }]
                : [{ lotId: 'lot-dest', acquiredAt: '2023-01-01T00:00:00Z', quantity: 10, unitCost: 300 }],
            mayDiffer: false,
        }))
        .on('PATCH', /\/investment-transactions\/[^/]+$/, { entries: [] });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function renderFrom(registerAccountId: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onSaved = vi.fn();
    render(
        <QueryClientProvider client={queryClient}>
            <InvestmentTxnRowEdit
                ledgerId={LEDGER_ID}
                brokerageAccountId={registerAccountId}
                accounts={ACCOUNTS}
                isTradeCommission={false}
                cols="1fr"
                onCancel={() => {}}
                mode={{
                    kind: 'edit', conflict: editorConflictFixture,
                    headerId: HEADER_ID,
                    initialDraft: legsToDraft('transfer_shares', registerAccountId, header, LEGS),
                    needsReview: false,
                    onSaved,
                }}
            />
        </QueryClientProvider>,
    );
    return { onSaved };
}

const preview = () => screen.findByRole('region', { name: 'In-kind lot transfer preview' });

describe('a transfer of shares opened from its destination\'s register', () => {
    it('previews the source\'s lots, and reads the source\'s holdings and counterparties', async () => {
        renderFrom(DEST_ID);

        const tooltip = await preview();
        expect(await within(tooltip).findByText('2019-01-01')).toBeInTheDocument();
        expect(screen.queryByText('2023-01-01')).not.toBeInTheDocument();
        // Ten shares at the source lot's cost, in the source's currency.
        expect(tooltip).toHaveTextContent(formatCurrency(1000, 'USD'));
        expect(tooltip).not.toHaveTextContent(formatCurrency(1000, 'EUR'));
        await waitFor(() => expect(stub.callsTo('GET', /\/lots$/).length).toBeGreaterThan(0));
        expect(stub.callsTo('GET', /\/lots$/).map((c) => c.path))
            .toEqual(stub.callsTo('GET', /\/lots$/).map(() =>
                `/api/ledgers/${LEDGER_ID}/accounts/${SOURCE_ID}/securities/${SECURITY_ID}/lots`));
        expect(stub.callsTo('GET', /\/holdings$/).map((c) => c.path))
            .toEqual([`/api/ledgers/${LEDGER_ID}/accounts/${SOURCE_ID}/holdings`]);
        expect(stub.callsTo('GET', /\/frequent-counterparties$/).map((c) => c.path))
            .toEqual([`/api/ledgers/${LEDGER_ID}/accounts/${SOURCE_ID}/frequent-counterparties`]);
        expect(stub.unrouted).toEqual([]);
    });

    it('names the source read-only beside the destination, which the picker holds and offers, leaving the source out', async () => {
        const user = userEvent.setup();
        renderFrom(DEST_ID);

        const picker = await screen.findByRole('combobox', { name: 'Transfer destination' });
        expect(picker).toHaveValue('Brokerage B');
        await user.clear(picker);
        await user.type(picker, 'Brokerage');
        const options = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
        expect(options.some((o) => o.includes('Brokerage B'))).toBe(true);
        expect(options.some((o) => o.includes('Brokerage C'))).toBe(true);
        expect(options.some((o) => o.includes('Brokerage A'))).toBe(false);

        const from = screen.getByLabelText('From');
        expect(from).toHaveValue('Brokerage A');
        expect(from).toHaveAttribute('readonly');
    });

    it('says the shares are the count moved', async () => {
        renderFrom(DEST_ID);

        expect(await screen.findByText('positive (shares moved)')).toBeInTheDocument();
        expect(screen.queryByText('positive (shares acquired)')).not.toBeInTheDocument();
    });

    it('saves source to destination, answered for the destination\'s register, memo and tags untouched', async () => {
        const { onSaved } = renderFrom(DEST_ID);

        await screen.findByLabelText('Memo');
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
        const [patch] = stub.callsTo('PATCH', /\/investment-transactions\//);
        expect(patch!.path).toBe(`/api/ledgers/${LEDGER_ID}/investment-transactions/${HEADER_ID}`);
        expect(patch!.search.get('account_id')).toBe(DEST_ID);
        expect(patch!.body).toMatchObject({
            brokerageAccountId: SOURCE_ID,
            transferAccountId: DEST_ID,
            action: 'transfer_shares',
            securityId: SECURITY_ID,
            shares: 10,
        });
        // An untouched save writes neither: the event's one memo and tag set stay as
        // both registers show them.
        expect(patch!.body).not.toHaveProperty('memo');
        expect(patch!.body).not.toHaveProperty('tags');
    });

    it('sends an edited memo, which is the event\'s, so the register it was edited from shows it', async () => {
        renderFrom(DEST_ID);

        const memo = await screen.findByLabelText('Memo');
        expect(memo).toHaveValue('Moved in kind');
        fireEvent.change(memo, { target: { value: 'Rolled over' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', /\/investment-transactions\//)).toHaveLength(1));
        const [patch] = stub.callsTo('PATCH', /\/investment-transactions\//);
        expect(patch!.search.get('account_id')).toBe(DEST_ID);
        expect(patch!.body).toMatchObject({ brokerageAccountId: SOURCE_ID, memo: 'Rolled over' });
    });
});

describe('a transfer of shares opened from its destination\'s register, changed to another action', () => {
    const action = () => screen.getByLabelText('Action');

    it('is saved on the register\'s own brokerage, not silently on the source', async () => {
        const { onSaved } = renderFrom(DEST_ID);

        await screen.findByLabelText('From');
        fireEvent.change(action(), { target: { value: 'buy' } });
        // Nothing names the source any more: the row is this register's.
        expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '1000' } });
        fireEvent.blur(screen.getByLabelText('Amount'));
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
        const [patch] = stub.callsTo('PATCH', /\/investment-transactions\//);
        expect(patch!.search.get('account_id')).toBe(DEST_ID);
        expect(patch!.body).toMatchObject({ brokerageAccountId: DEST_ID, action: 'buy', securityId: SECURITY_ID });
        // The holdings and counterparties are read for the brokerage the row is now on.
        await waitFor(() => expect(stub.callsTo('GET', /\/holdings$/).map((c) => c.path))
            .toContain(`/api/ledgers/${LEDGER_ID}/accounts/${DEST_ID}/holdings`));
    });

    it('as a cash transfer reads destination to source, and changed back is the source to the destination again', async () => {
        renderFrom(DEST_ID);

        await screen.findByLabelText('From');
        fireEvent.change(action(), { target: { value: 'transfer' } });
        expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
        // The transfer account was the destination, which is now the brokerage: it
        // takes the source, the brokerage being left, rather than a transfer to itself.
        expect(screen.getByRole('combobox', { name: 'Transfer destination' })).toHaveValue('Brokerage A');

        fireEvent.change(action(), { target: { value: 'transfer_shares' } });
        expect(screen.getByLabelText('From')).toHaveValue('Brokerage A');
        expect(screen.getByRole('combobox', { name: 'Transfer destination' })).toHaveValue('Brokerage B');
    });
});

/**
 * The production shapes at every magnitude (engineering standards 5.2.1): a transfer of
 * 1, 11 or 99 lots of three-place counts at twelve-place unit costs, the same day's
 * reinvestment open right after them, opened from either register. The Shares field is
 * the exact count, the preview moves exactly those lots with no warning, and an untouched
 * save sends the count as stored.
 */
describe.each(TRANSFER_SHAPES.map((s) => [s.name, s] as const))('a transfer of shares, %s', (_, shape) => {
    const ids = {
        source: SOURCE_ID, sourceHoldings: SOURCE_HOLDINGS_ID,
        dest: DEST_ID, destHoldings: DEST_HOLDINGS_ID, security: SECURITY_ID,
    };
    const shapeHeader = { ...header, postedAt: `${shape.postedAt}T00:00:00Z` };

    // The source keeps the shape's currency, which its lots' costs are in.
    const shapeAccounts = ACCOUNTS.map((a) => (a.id === SOURCE_ID ? { ...a, currencyCode: shape.currency } : a));

    function renderShape(registerAccountId: string, laterLot = true) {
        stub.on('GET', /\/lots$/, {
            lots: laterLot ? lotsAndReinvest(shape) : lotsOnly(shape),
            mayDiffer: false,
        });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const onSaved = vi.fn();
        render(
            <QueryClientProvider client={queryClient}>
                <InvestmentTxnRowEdit
                    ledgerId={LEDGER_ID}
                    brokerageAccountId={registerAccountId}
                    accounts={shapeAccounts}
                    isTradeCommission={false}
                    cols="1fr"
                    onCancel={() => {}}
                    mode={{
                        kind: 'edit', conflict: editorConflictFixture,
                        headerId: HEADER_ID,
                        initialDraft: legsToDraft('transfer_shares', registerAccountId, shapeHeader,
                            transferLegs(shape, ids)),
                        needsReview: false,
                        onSaved,
                    }}
                />
            </QueryClientProvider>,
        );
        return { onSaved };
    }

    it.each([
        ['its source', SOURCE_ID, true], ['its destination', DEST_ID, true],
        ['its source, no lot after them,', SOURCE_ID, false], ['its destination, no lot after them,', DEST_ID, false],
    ] as const)(
        'opened from %s shows the exact count, and a preview of exactly its lots with no warning',
        async (_side, viewing, laterLot) => {
            renderShape(viewing, laterLot);

            expect(await screen.findByLabelText('Shares')).toHaveValue(Number(shape.shares));
            expect((screen.getByLabelText('Shares') as HTMLInputElement).value).toBe(shape.shares);
            const count = shape.lots.length;
            expect(await screen.findByText(`Will move ${count} lot${count === 1 ? '' : 's'}`)).toBeInTheDocument();
            const region = screen.getByRole('region', { name: 'In-kind lot transfer preview' });
            // toHaveTextContent folds the region's whitespace (a code's no-break space), not ours.
            expect(region).toHaveTextContent(
                `Total basis carried ${formatCurrency(Number(shape.basis), shape.currency)}`.replace(/\s+/g, ' '));
            expect(within(region).queryByText(/Exceeds/)).toBeNull();
            expect(within(region).getAllByRole('row')).toHaveLength(count + 1);
        },
    );

    it.each([['its source', SOURCE_ID], ['its destination', DEST_ID]])(
        'saved untouched from %s sends the count as stored',
        async (_side, viewing) => {
            const { onSaved } = renderShape(viewing);

            await screen.findByText(/^Will move \d+ lots?$/);
            fireEvent.click(screen.getByRole('button', { name: 'Save' }));

            await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
            const [patch] = stub.callsTo('PATCH', /\/investment-transactions\//);
            expect(patch!.body).toMatchObject({
                brokerageAccountId: SOURCE_ID, transferAccountId: DEST_ID, action: 'transfer_shares',
            });
            expect(String((patch!.body as { shares: number }).shares)).toBe(shape.shares);
        },
    );
});

describe('a transfer of shares opened from its source\'s register', () => {
    it('shows no "From", previews the source\'s lots and leaves the source out of the picker', async () => {
        const user = userEvent.setup();
        renderFrom(SOURCE_ID);

        expect(await within(await preview()).findByText('2019-01-01')).toBeInTheDocument();
        expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
        const picker = screen.getByRole('combobox', { name: 'Transfer destination' });
        expect(picker).toHaveValue('Brokerage B');
        await user.clear(picker);
        await user.type(picker, 'Brokerage');
        const options = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
        expect(options.some((o) => o.includes('Brokerage A'))).toBe(false);
        expect(options.some((o) => o.includes('Brokerage B'))).toBe(true);
    });
});
