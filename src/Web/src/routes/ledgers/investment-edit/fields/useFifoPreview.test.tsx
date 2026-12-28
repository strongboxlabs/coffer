import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import {
    PRODUCTION_99, TRANSFER_SHAPES, lotsAndReinvest, lotsOnly, type TransferShape,
} from '@/lib/boundaryTestFixtures';
import { formatCurrency } from '@/lib/money';
import type { LedgerInvestmentAction, OpenLotsDto } from '@/lib/types';
import { sharesTakenParts, useFifoPreview, type FifoPreview, type UseFifoPreviewArgs } from './useFifoPreview';

/**
 * The FIFO preview's state and sentences, apart from any drawing. Mocked at `fetch`, so the
 * real client builds the request and reads the answer. The ready state runs over the boundary
 * matrix (engineering standards 5.2.1): each position at each lot count, and the production,
 * exact-cover and midpoint shapes in a 0-, a 2- and a 3-place currency. Every figure is synthetic.
 */

const LOTS = /\/accounts\/brokerage-1\/securities\/security-1\/lots$/;

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function preview(over: Partial<UseFifoPreviewArgs> = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const args: UseFifoPreviewArgs = {
        action: 'sellx',
        brokerageAccountId: 'brokerage-1',
        ledgerId: 'ledger-1',
        securityId: 'security-1',
        sharesInput: 8,
        postedAt: '2014-02-01',
        excludeHeaderId: 'header-1',
        currency: 'USD',
        ...over,
    };
    return renderHook(() => useFifoPreview(args), { wrapper });
}

type Ready = Extract<FifoPreview, { state: 'ready' }>;

async function ready(over: Partial<UseFifoPreviewArgs> = {}): Promise<Ready> {
    const hook = preview(over);
    await waitFor(() => expect(hook.result.current.state).toBe('ready'));
    return hook.result.current as Ready;
}

const oneLot: OpenLotsDto = {
    lots: [{ lotId: 'leg-1', acquiredAt: '2014-01-10T00:00:00Z', quantity: 10, unitCost: 10 }],
    mayDiffer: false,
};

const shapeBody = (s: TransferShape, laterLot = true): OpenLotsDto => ({
    lots: laterLot ? lotsAndReinvest(s) : lotsOnly(s),
    mayDiffer: false,
});

describe('useFifoPreview: when there is nothing to preview', () => {
    it.each(['buy', 'buyx', 'dividend_cash', 'dividend_reinvest', 'divx', 'transfer', 'misc'] as const satisfies readonly LedgerInvestmentAction[])(
        '%s: is hidden and asks for nothing',
        async (action) => {
            const { result } = preview({ action });

            expect(result.current).toEqual({ state: 'hidden' });
            await Promise.resolve();
            expect(stub.calls).toHaveLength(0);
        },
    );

    it.each([
        ['no security', { securityId: null }],
        ['no shares yet', { sharesInput: null }],
        ['zero shares', { sharesInput: 0 }],
        ['shares that are not a number', { sharesInput: Number.NaN }],
    ] as const)('%s: is hidden and asks for nothing', async (_name, over) => {
        const { result } = preview(over);

        expect(result.current).toEqual({ state: 'hidden' });
        await Promise.resolve();
        expect(stub.calls).toHaveLength(0);
    });
});

describe('useFifoPreview: the request', () => {
    it("asks for a sale's lots on its date, without the sale being edited, at its place among sales", async () => {
        stub.on('GET', LOTS, oneLot);

        await ready();

        const [call] = stub.calls;
        expect(call!.search.get('as_of')).toBe('2014-02-01T00:00:00.000Z');
        expect(call!.search.get('exclude_header_id')).toBe('header-1');
        expect(call!.search.has('transfer')).toBe(false);
        expect(call!.search.get('detail')).toBe('true');
    });

    it("asks for a transfer's lots at its place among transfers, and for a new one leaves out no header", async () => {
        stub.on('GET', LOTS, oneLot);

        await ready({ action: 'transfer_shares', excludeHeaderId: null });

        const [call] = stub.calls;
        expect(call!.search.get('transfer')).toBe('true');
        expect(call!.search.has('exclude_header_id')).toBe(false);
    });

    it('asks about today when the date is blank', async () => {
        stub.on('GET', LOTS, oneLot);

        await ready({ postedAt: '' });

        expect(stub.calls[0]!.search.has('as_of')).toBe(false);
    });
});

describe('useFifoPreview: before and without its lots', () => {
    it('says it is loading, and warns of nothing, until the lots arrive', async () => {
        let answer!: (dto: OpenLotsDto) => void;
        stub.on('GET', LOTS, () => new Promise<OpenLotsDto>((resolve) => { answer = resolve; }));

        const { result } = preview({ action: 'transfer_shares' });

        await waitFor(() => expect(stub.calls).toHaveLength(1));
        expect(result.current).toEqual({
            state: 'loading',
            label: 'In-kind lot transfer preview',
            message: 'Loading the lots held on this date…',
        });

        answer(oneLot);
        await waitFor(() => expect(result.current.state).toBe('ready'));
    });

    it.each([
        ['transfer_shares', 'In-kind lot transfer preview', 'transfer'],
        ['sell', 'FIFO lot consumption preview', 'sale'],
    ] as const)('%s: says the lots could not be read, rather than warning of a shortfall', async (action, label, noun) => {
        stub.on('GET', LOTS, problem(500, 'Down.'));

        const { result } = preview({ action });

        await waitFor(() => expect(result.current.state).toBe('error'));
        expect(result.current).toEqual({
            state: 'error',
            label,
            message: `The lots held on this date could not be read, so this ${noun} cannot be previewed. Save still checks them.`,
        });
    });
});

describe('useFifoPreview: the figures and sentences', () => {
    it("heads a sale 'Will close', a transfer 'Will move', with the total basis closed or carried", async () => {
        stub.on('GET', LOTS, oneLot);

        const sale = await ready({ action: 'sell', sharesInput: 8 });
        expect(sale.label).toBe('FIFO lot consumption preview');
        expect(sale.headline).toBe('Will close 1 lot');
        expect(sale.basisCaption).toBe('Total basis closed');
        expect(sale.totalBasis).toBe(formatCurrency(80, 'USD'));
        expect(sale.tableCaption).toBe('Lots the sale closes, oldest first');

        const transfer = await ready({ action: 'transfer_shares', sharesInput: 8 });
        expect(transfer.label).toBe('In-kind lot transfer preview');
        expect(transfer.headline).toBe('Will move 1 lot');
        expect(transfer.basisCaption).toBe('Total basis carried');
        expect(transfer.tableCaption).toBe('Lots the transfer moves, oldest first');
    });

    it('shows a lot taken in part as the shares taken of the shares held', async () => {
        stub.on('GET', LOTS, oneLot);

        const p = await ready({ sharesInput: 8 });

        expect(p.rows).toEqual([
            { lotId: 'leg-1', acquired: '2014-01-10', shares: '8 of 10', unitCost: '$10.00', basis: '$80.00' },
        ]);
    });

    it('gives the total basis as a number too, the figure a summary prints elsewhere', async () => {
        stub.on('GET', LOTS, oneLot);

        const p = await ready({ action: 'transfer_shares', sharesInput: 8 });

        expect(p.totalBasisValue).toBe(80);
        expect(p.totalBasis).toBe(formatCurrency(p.totalBasisValue, 'USD'));
    });

    it('splits a row\'s shares into the count taken and the count open, for a part of a lot only', async () => {
        stub.on('GET', LOTS, oneLot);

        const part = await ready({ sharesInput: 8 });
        const whole = await ready({ sharesInput: 10 });

        expect(sharesTakenParts(part.rows[0]!.shares)).toEqual({ taken: '8', availableLine: 'of 10' });
        expect(sharesTakenParts(whole.rows[0]!.shares)).toEqual({ taken: '10', availableLine: null });
    });

    it('splits grouped and fractional counts as they are printed', () => {
        expect(sharesTakenParts('45,678.913 of 99,999.123456')).toEqual({ taken: '45,678.913', availableLine: 'of 99,999.123456' });
        expect(sharesTakenParts('0.5')).toEqual({ taken: '0.5', availableLine: null });
    });

    it('is hidden while no action is picked', () => {
        const { result } = preview({ action: null });

        expect(result.current).toEqual({ state: 'hidden' });
        expect(stub.callsTo('GET', LOTS)).toHaveLength(0);
    });

    it('takes the magnitude of the shares typed, as a disposal is typed negative', async () => {
        stub.on('GET', LOTS, oneLot);

        const p = await ready({ sharesInput: -8 });

        expect(p.rows[0]!.shares).toBe('8 of 10');
    });

    it('warns, before Save, of exactly the excess over the position held', async () => {
        stub.on('GET', LOTS, oneLot);

        const p = await ready({ sharesInput: 12.001 });

        expect(p.shortfallSentence).toBe('Exceeds the position held on this date by 2.001 sh. Save will be refused.');
    });

    it('says there are no open lots, with the whole count as the shortfall, for an empty answer', async () => {
        stub.on('GET', LOTS, { lots: [], mayDiffer: false });

        const p = await ready({ action: 'transfer_shares', sharesInput: 45678.913 });

        expect(p.headline).toBe('No open lots');
        expect(p.rows).toEqual([]);
        expect(p.shortfallSentence).toBe('Exceeds the position held on this date by 45,678.913 sh. Save will be refused.');
    });

    it('says another disposal the same day may change which lots are saved, by noun', async () => {
        stub.on('GET', LOTS, { ...oneLot, mayDiffer: true });

        expect((await ready({ action: 'sell' })).mayDifferSentence)
            .toBe('Another sale of these shares leaves this account on this date, so the lots saved may differ from these.');
        expect((await ready({ action: 'transfer_shares' })).mayDifferSentence)
            .toBe('Another transfer of these shares leaves this account on this date, so the lots saved may differ from these.');
    });

    it('has no advisory or warning when the lots cover the shares and nothing else leaves', async () => {
        stub.on('GET', LOTS, oneLot);

        const p = await ready({ sharesInput: 10 });

        expect(p.shortfallSentence).toBeNull();
        expect(p.mayDifferSentence).toBeNull();
        expect(p.roundingSentence).toBeNull();
    });

    // Two lots whose bases are each half a cent: each row rounds to a cent, and a sale
    // stores their exact sum, one cent, rounded once.
    const halfCents: OpenLotsDto = {
        lots: [
            { lotId: 'l1', acquiredAt: '2014-01-10T00:00:00Z', quantity: 1, unitCost: 0.005 },
            { lotId: 'l2', acquiredAt: '2014-01-17T00:00:00Z', quantity: 1, unitCost: 0.005 },
        ],
        mayDiffer: false,
    };

    it("says a sale's total is rounded once when its rows' bases do not add up to it", async () => {
        stub.on('GET', LOTS, halfCents);

        const p = await ready({ action: 'sell', sharesInput: 2 });

        expect(p.rows.map((r) => r.basis)).toEqual([formatCurrency(0.01, 'USD'), formatCurrency(0.01, 'USD')]);
        expect(p.totalBasis).toBe(formatCurrency(0.01, 'USD'));
        expect(p.roundingSentence).toBe(
            "Each lot's basis is rounded; the total is their exact sum rounded once, as the sale stores it.");
    });

    it('says nothing of rounding for a transfer, whose total is its rows', async () => {
        stub.on('GET', LOTS, halfCents);

        const p = await ready({ action: 'transfer_shares', sharesInput: 2 });

        expect(p.totalBasis).toBe(formatCurrency(0.02, 'USD'));
        expect(p.roundingSentence).toBeNull();
    });

    it('prints no cost while the brokerage currency is not known', async () => {
        stub.on('GET', LOTS, oneLot);

        const p = await ready({ currency: null, sharesInput: 8 });

        expect(p.totalBasis).toBe('');
        expect(p.rows[0]).toMatchObject({ unitCost: '', basis: '', shares: '8 of 10' });
    });

    it('prints every row of a column at one count of places, a cost at most six', async () => {
        stub.on('GET', LOTS, {
            lots: [
                { lotId: 'p1', acquiredAt: '2016-03-01T00:00:00Z', quantity: 120.5, unitCost: 30.12037 },
                { lotId: 'p2', acquiredAt: '2018-07-02T00:00:00Z', quantity: 300.25, unitCost: 30.120123456789 },
                { lotId: 'p3', acquiredAt: '2021-11-15T00:00:00Z', quantity: 75.125, unitCost: 102.5 },
            ],
            mayDiffer: false,
        });

        const p = await ready({ sharesInput: 450 });

        expect(p.rows.map((r) => r.shares)).toEqual(['120.500', '300.250', '29.250 of 75.125']);
        expect(p.rows.map((r) => r.unitCost)).toEqual(['$30.120370', '$30.120123', '$102.500000']);
    });
});

describe('useFifoPreview over the boundary shapes', () => {
    // With the same day's reinvestment open after the lots (a residue would take it) and
    // with nothing after them (a residue would warn "Exceeds ... by 0 sh").
    it.each(TRANSFER_SHAPES.flatMap((s) => [
        [s.name, s.currency, 'the reinvestment after them', s, true],
        [s.name, s.currency, 'no lot after them', s, false],
    ] as const))(
        '%s in %s, %s: a transfer moves exactly its lots at their basis, with no warning',
        async (_name, _currency, _after, s, laterLot) => {
            stub.on('GET', LOTS, shapeBody(s, laterLot));

            const p = await ready({
                action: 'transfer_shares', sharesInput: Number(s.shares), currency: s.currency, postedAt: s.postedAt,
            });

            const count = s.lots.length;
            expect(p.headline).toBe(`Will move ${count} lot${count === 1 ? '' : 's'}`);
            expect(p.totalBasis).toBe(formatCurrency(Number(s.basis), s.currency));
            expect(p.shortfallSentence).toBeNull();
            expect(p.rows).toHaveLength(count);
            expect(p.rows.map((r) => r.basis)).toEqual(
                s.lots.map((l) => formatCurrency(Number(l.basisText), s.currency)));
            // Each lot whole: its own count, every place it carries, no "of".
            expect(p.rows.every((r) => !r.shares.includes(' of '))).toBe(true);
            expect(p.rows.at(-1)!.acquired).toBe(s.lots.at(-1)!.acquiredAt.slice(0, 10));
        },
    );

    it.each(TRANSFER_SHAPES.map((s) => [s.name, s.currency, s] as const))(
        '%s in %s: a sale closes the same lots, and warns of nothing',
        async (_name, _currency, s) => {
            stub.on('GET', LOTS, shapeBody(s, false));

            const p = await ready({
                action: 'sellx', sharesInput: Number(s.shares), currency: s.currency, postedAt: s.postedAt,
            });

            const count = s.lots.length;
            expect(p.headline).toBe(`Will close ${count} lot${count === 1 ? '' : 's'}`);
            expect(p.rows).toHaveLength(count);
            expect(p.shortfallSentence).toBeNull();
        },
    );

    it('production shape: 99 lots of 45,678.913 shares read as such', async () => {
        stub.on('GET', LOTS, shapeBody(PRODUCTION_99));

        const p = await ready({ action: 'transfer_shares', sharesInput: Number(PRODUCTION_99.shares) });

        expect(p.headline).toBe('Will move 99 lots');
        expect(p.rows[0]!.shares).toBe(
            Number(PRODUCTION_99.lots[0]!.quantityText).toLocaleString('en-US', { maximumFractionDigits: 12 }));
    });
});
