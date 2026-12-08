import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as apiModule from '@/lib/api';
import type { InvestmentLotDto, LedgerInvestmentAction, OpenLotsDto } from '@/lib/types';
import { FifoPreviewPopover } from './FifoPreviewPopover';
import { formatCurrency, formatPrice } from '@/lib/money';
import {
    EXACT_COVER_11, PRODUCTION_99, TRANSFER_SHAPES, lotsAndReinvest, lotsOnly, type TransferShape,
} from '@/lib/boundaryTestFixtures';

/**
 * The preview measures a sale against the position on its own date, without
 * itself (FU-097). Asking for today's lots would make editing an old sale on a
 * since-closed account show "No open lots" and warn on every edit. Each asks
 * for the lots its save takes, a sale at its place among sales and a transfer
 * of shares at its place among transfers (ADR-0119). Its figures are exact, it
 * warns of nothing before the lots arrive, and it lists the lots as a table
 * (ADR-0119 D14).
 */
const lot: InvestmentLotDto = { lotId: 'leg-1', acquiredAt: '2014-01-10T00:00:00Z', quantity: 10, unitCost: 10 };
const body = (mayDiffer = false): OpenLotsDto => ({ lots: [lot], mayDiffer });

function renderPopover(
    sharesInput: number,
    currency: string | null = 'USD',
    action: LedgerInvestmentAction = 'sellx',
    excludeHeaderId: string | null = 'header-1',
    postedAt = '2014-02-01',
) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={queryClient}>
            <FifoPreviewPopover
                action={action}
                brokerageAccountId="brokerage-1"
                ledgerId="ledger-1"
                securityId="security-1"
                sharesInput={sharesInput}
                postedAt={postedAt}
                excludeHeaderId={excludeHeaderId}
                currency={currency}
            />
        </QueryClientProvider>,
    );
}

/** The real api client over a stubbed `fetch`, so the URL it sends is asserted. */
function stubFetch(response: OpenLotsDto) {
    const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(response), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

function sentQuery(fetchMock: ReturnType<typeof vi.fn>): URLSearchParams {
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('/api/ledgers/ledger-1/accounts/brokerage-1/securities/security-1/lots?');
    const query = new URLSearchParams(url.slice(url.indexOf('?') + 1));
    // Every ask opts in to `{ lots, mayDiffer }`: without it the server answers the
    // plain array an app from before `mayDiffer` reads (ADR-0119 D14).
    expect(query.get('detail')).toBe('true');
    return query;
}

/** The preview once its lots have arrived: anchored on its count, never the loading frame. */
async function settled(name: string): Promise<HTMLElement> {
    await screen.findByText(/^(Will (move|close) \d+ lots?|No open lots)$/);
    return screen.getByRole('region', { name });
}
const transferPreview = () => settled('In-kind lot transfer preview');
const salePreview = () => settled('FIFO lot consumption preview');

/** The body rows of the preview's table, each as its cells' text. */
function rows(region: HTMLElement): string[][] {
    const table = within(region).getByRole('table');
    return within(table).getAllByRole('row').slice(1)
        .map((r) => within(r).getAllByRole('cell').map((c) => c.textContent ?? ''));
}

/** The open-lots reply for a shape: its lots, then the same day's reinvestment, or, with
 *  `laterLot` false, its lots alone. */
const shapeBody = (s: TransferShape, laterLot = true): OpenLotsDto => ({
    lots: laterLot ? lotsAndReinvest(s) : lotsOnly(s),
    mayDiffer: false,
});

describe('FifoPreviewPopover', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("asks for the lots open on the sale's date, without the sale being edited", async () => {
        const fetchMock = stubFetch(body());

        renderPopover(8);

        expect(await screen.findByText('Will close 1 lot')).toBeTruthy();
        // The instant the save sends for that date (UTC midnight), and the row's own id.
        const query = sentQuery(fetchMock);
        expect(query.get('as_of')).toBe('2014-02-01T00:00:00.000Z');
        expect(query.get('exclude_header_id')).toBe('header-1');
        expect(query.has('transfer')).toBe(false);
        // Anchored on the plan above, so this is the settled frame, not the loading one.
        expect(screen.queryByText(/Exceeds the position held on this date/)).toBeNull();
    });

    it('asks for a transfer the lots its save plans, at its own place', async () => {
        const fetchMock = stubFetch(body());

        renderPopover(8, 'USD', 'transfer_shares');

        expect(await screen.findByText('Will move 1 lot')).toBeTruthy();
        const query = sentQuery(fetchMock);
        expect(query.get('transfer')).toBe('true');
        expect(query.get('exclude_header_id')).toBe('header-1');
        expect(screen.queryByText(/the lots saved may differ/)).toBeNull();
    });

    it('says plainly when a new transfer may save other lots than the ones shown', async () => {
        const fetchMock = stubFetch(body(true));

        renderPopover(8, 'USD', 'transfer_shares', null);

        expect(await screen.findByText(/the lots saved may differ from these/)).toBeTruthy();
        expect(screen.getByText(/Another transfer of these shares/)).toBeTruthy();
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        const query = sentQuery(fetchMock);
        expect(query.get('transfer')).toBe('true');
        expect(query.has('exclude_header_id')).toBe(false);
    });

    it('says a new sale may save other lots when another sale leaves that day', async () => {
        const fetchMock = stubFetch(body(true));

        renderPopover(8, 'USD', 'sell', null);

        expect(await screen.findByText(/Another sale of these shares leaves this account on this date/)).toBeTruthy();
        expect(screen.queryByText(/Another transfer/)).toBeNull();
        const query = sentQuery(fetchMock);
        expect(query.has('transfer')).toBe(false);
        expect(query.has('exclude_header_id')).toBe(false);
    });

    it('warns, before Save, that a sale larger than that position will be refused, by exactly the excess', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue(body());

        renderPopover(12.001);

        expect(await screen.findByText('Exceeds the position held on this date by 2.001 sh. Save will be refused.')).toBeTruthy();
    });

    it("prints each lot's cost and the total basis in the brokerage's currency", async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue(body());

        renderPopover(8, 'EUR');

        const region = await salePreview();
        expect(within(region).getByText('Will close 1 lot')).toBeTruthy();
        expect(rows(region)).toEqual([
            ['2014-01-10', '8 of 10', formatPrice(10, 'EUR'), formatCurrency(80, 'EUR')],
        ]);
        expect(within(region).getByText('Total basis closed')).toBeTruthy();
        expect(screen.queryByText(/\$/)).toBeNull();
    });

    it('prints no cost while the brokerage currency is not known', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue(body());

        renderPopover(8, null);

        expect(await screen.findByText('Will close 1 lot')).toBeTruthy();
        expect(screen.getByText('Total basis closed')).toBeTruthy();
        expect(screen.queryByText(/[$€£]/)).toBeNull();
        expect(screen.queryByText(/80\.00/)).toBeNull();
    });

    it('lists the lots as a table with a heading per column', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue(body());

        renderPopover(8, 'USD', 'transfer_shares');

        const region = await transferPreview();
        const headers = within(within(region).getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent);
        expect(headers).toEqual(['Acquired', 'Shares', 'Unit cost', 'Basis']);
    });

    it('shows a lot taken in part as the shares taken of the shares held, at one count of places', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue({
            lots: [{ lotId: 'l1', acquiredAt: '2014-01-10T00:00:00Z', quantity: 300, unitCost: 2 }],
            mayDiffer: false,
        });

        renderPopover(120.5, 'USD', 'transfer_shares');

        expect(rows(await transferPreview())[0]![1]).toBe('120.5 of 300.0');
    });

    it('prints every row of a column at one count of places: the most any row needs, a cost at most six', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue({
            lots: [
                { lotId: 'p1', acquiredAt: '2016-03-01T00:00:00Z', quantity: 120.5, unitCost: 30.12037 },
                { lotId: 'p2', acquiredAt: '2018-07-02T00:00:00Z', quantity: 300.25, unitCost: 30.120123456789 },
                { lotId: 'p3', acquiredAt: '2021-11-15T00:00:00Z', quantity: 75.125, unitCost: 102.5 },
            ],
            mayDiffer: false,
        });

        renderPopover(450, 'USD', 'sell');

        const table = rows(await salePreview());
        expect(table.map((r) => r[1])).toEqual(['120.500', '300.250', '29.250 of 75.125']);
        expect(table.map((r) => r[2])).toEqual(['$30.120370', '$30.120123', '$102.500000']);
    });

    it('lists every lot in its scrolling box, with no line counting them, however many there are', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots')
            .mockResolvedValueOnce(shapeBody(PRODUCTION_99))
            .mockResolvedValueOnce(shapeBody(EXACT_COVER_11, false))
            .mockResolvedValueOnce(body());

        const many = renderPopover(Number(PRODUCTION_99.shares), 'USD', 'transfer_shares');
        const manyRegion = await transferPreview();
        expect(rows(manyRegion)).toHaveLength(99);
        expect(within(manyRegion).getByRole('table').parentElement).toHaveClass('max-h-fixed-256px', 'overflow-auto');
        expect(within(manyRegion).queryByText(/Showing|scroll for more/)).toBeNull();
        many.unmount();

        const eleven = renderPopover(Number(EXACT_COVER_11.shares), 'USD', 'transfer_shares');
        const elevenRegion = await transferPreview();
        expect(rows(elevenRegion)).toHaveLength(11);
        expect(within(elevenRegion).queryByText(/Showing|scroll for more/)).toBeNull();
        eleven.unmount();

        renderPopover(8, 'USD', 'transfer_shares');
        await transferPreview();
        expect(screen.queryByText(/Showing|scroll for more/)).toBeNull();
    });

    it('caps its width and draws its scrollbar in the theme', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue(body());

        renderPopover(8, 'USD', 'transfer_shares');

        const region = await transferPreview();
        expect(region).toHaveClass('max-w-fixed-560px');
        expect(within(region).getByRole('table').parentElement).toHaveClass('scrollbar-themed', 'overflow-auto');
    });

    it("prints a column's costs at the currency's places when none needs more", async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue({
            lots: [
                { lotId: 'p1', acquiredAt: '2016-03-01T00:00:00Z', quantity: 2, unitCost: 10 },
                { lotId: 'p2', acquiredAt: '2018-07-02T00:00:00Z', quantity: 3, unitCost: 12.5 },
            ],
            mayDiffer: false,
        });

        renderPopover(5, 'USD', 'transfer_shares');

        const table = rows(await transferPreview());
        expect(table.map((r) => r[1])).toEqual(['2', '3']);
        expect(table.map((r) => r[2])).toEqual(['$10.00', '$12.50']);
    });

    it('reads the shortfall out as an error and the may-differ line as an advisory', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue(body(true));

        renderPopover(12.001, 'USD', 'sell', null);

        const region = await salePreview();
        expect(within(region).getByRole('alert').textContent).toMatch(/^Exceeds the position held on this date by 2\.001/);
        expect(within(region).getByRole('status').textContent).toMatch(/^Another sale of these shares/);
    });

    // Two lots whose bases are each half a cent: each row rounds to a cent, and the sale
    // stores their exact sum, one cent, rounded once.
    const halfCents: OpenLotsDto = {
        lots: [
            { lotId: 'l1', acquiredAt: '2014-01-10T00:00:00Z', quantity: 1, unitCost: 0.005 },
            { lotId: 'l2', acquiredAt: '2014-01-17T00:00:00Z', quantity: 1, unitCost: 0.005 },
        ],
        mayDiffer: false,
    };

    it("says a sale's total is rounded once when its rows' bases do not add up to it", async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue(halfCents);

        renderPopover(2, 'USD', 'sell');

        const region = await salePreview();
        expect(rows(region).map((r) => r[3])).toEqual([formatCurrency(0.01, 'USD'), formatCurrency(0.01, 'USD')]);
        expect(within(region).getByText(/^Total basis closed/).textContent).toContain(formatCurrency(0.01, 'USD'));
        expect(within(region).getByText(/the total is their exact sum rounded once/)).toBeTruthy();
    });

    it('says nothing of rounding when the rows add up, or for a transfer, whose total is its rows', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValueOnce(body()).mockResolvedValueOnce(halfCents);

        const sale = renderPopover(8, 'USD', 'sell');
        await salePreview();
        expect(screen.queryByText(/rounded once/)).toBeNull();
        sale.unmount();

        renderPopover(2, 'USD', 'transfer_shares');
        const region = await transferPreview();
        expect(within(region).getByText(/^Total basis carried/).textContent).toContain(formatCurrency(0.02, 'USD'));
        expect(screen.queryByText(/rounded once/)).toBeNull();
    });
});

describe('FifoPreviewPopover before and without its lots', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it.each(['transfer_shares', 'sellx'] as const)('%s: says it is loading, and warns of nothing, until the lots arrive', async (action) => {
        let answer!: (dto: OpenLotsDto) => void;
        vi.spyOn(apiModule, 'fetchOpenLots').mockReturnValue(new Promise((resolve) => { answer = resolve; }));

        renderPopover(8, 'USD', action);

        expect(await screen.findByText('Loading the lots held on this date…')).toBeTruthy();
        expect(screen.queryByText(/Exceeds/)).toBeNull();
        expect(screen.queryByText('No open lots')).toBeNull();
        expect(screen.queryByRole('table')).toBeNull();

        answer(body());
        expect(await screen.findByText(action === 'sellx' ? 'Will close 1 lot' : 'Will move 1 lot')).toBeTruthy();
        expect(screen.queryByText('Loading the lots held on this date…')).toBeNull();
        expect(screen.queryByText(/Exceeds/)).toBeNull();
    });

    it('says the lots could not be read when the read fails, rather than warning of a shortfall', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockRejectedValue(new Error('boom'));

        renderPopover(8, 'USD', 'transfer_shares');

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'The lots held on this date could not be read, so this transfer cannot be previewed. Save still checks them.');
        expect(screen.queryByText(/Exceeds/)).toBeNull();
        expect(screen.queryByText('No open lots')).toBeNull();
    });

    it('says there are no open lots, and the shortfall, once an empty answer arrives', async () => {
        vi.spyOn(apiModule, 'fetchOpenLots').mockResolvedValue({ lots: [], mayDiffer: false });

        renderPopover(45678.913, 'USD', 'transfer_shares');

        expect(await screen.findByText('No open lots')).toBeTruthy();
        expect(screen.getByText('Exceeds the position held on this date by 45,678.913 sh. Save will be refused.')).toBeTruthy();
    });
});

describe('FifoPreviewPopover over the boundary shapes', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    // With the same day's reinvestment open after the lots (a residue would take it) and
    // with nothing after them (a residue would warn "Exceeds … by 0 sh", the reported
    // 11-lot defect).
    it.each(TRANSFER_SHAPES.flatMap((s) => [
        [s.name, 'the reinvestment after them', s, true],
        [s.name, 'no lot after them', s, false],
    ] as const))(
        '%s, %s: moves exactly its lots at their basis, with no warning',
        async (_name, _after, s, laterLot) => {
            stubFetch(shapeBody(s, laterLot));

            renderPopover(Number(s.shares), s.currency, 'transfer_shares', 'header-1', s.postedAt);

            const region = await transferPreview();
            const count = s.lots.length;
            expect(within(region).getByText(`Will move ${count} lot${count === 1 ? '' : 's'}`)).toBeTruthy();
            // toHaveTextContent folds the region's whitespace (a code's no-break space), not ours.
            expect(region).toHaveTextContent(`Total basis carried ${formatCurrency(Number(s.basis), s.currency)}`.replace(/\s+/g, ' '));
            expect(within(region).queryByText(/Exceeds/)).toBeNull();
            expect(within(region).queryByText(/No open lots/)).toBeNull();

            const table = rows(region);
            expect(table).toHaveLength(count);
            expect(table.map((r) => r[3])).toEqual(s.lots.map((l) => formatCurrency(Number(l.basisText), s.currency)));
            // Each lot whole: its own count, every place it carries, no "of".
            expect(table.every((r) => !r[1]!.includes(' of '))).toBe(true);
            expect(table.at(-1)![0]).toBe(s.lots.at(-1)!.acquiredAt.slice(0, 10));
        },
    );

    it('the reported 11-lot shape: 34,183.166 shares over exactly its lots, no "Exceeds … by 0 sh"', async () => {
        stubFetch(shapeBody(EXACT_COVER_11, false));

        renderPopover(34183.166, 'USD', 'transfer_shares');

        const region = await transferPreview();
        expect(within(region).getByText('Will move 11 lots')).toBeTruthy();
        expect(region).not.toHaveTextContent(/Exceeds|Save will be refused/);
    });

    it('production shape: 99 lots of 45,678.913 shares read as such', async () => {
        stubFetch(shapeBody(PRODUCTION_99));

        renderPopover(45678.913, 'USD', 'transfer_shares');

        const region = await transferPreview();
        expect(within(region).getByText('Will move 99 lots')).toBeTruthy();
        expect(region).toHaveTextContent(`Total basis carried ${formatCurrency(Number(PRODUCTION_99.basis), 'USD')}`);
        expect(within(region).queryByText(/Exceeds/)).toBeNull();
        // Each lot's count, grouped and exact.
        expect(rows(region)[0]![1]).toBe(Number(PRODUCTION_99.lots[0]!.quantityText).toLocaleString('en-US', { maximumFractionDigits: 12 }));
    });
});
