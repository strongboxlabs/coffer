import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatPrice, formatShares, roundToMinorUnits } from '@/lib/money';
import type { HoldingsViewDto } from '@/lib/types';

import { HoldingsTable, PortfolioBar } from './HoldingsPanel';

/**
 * The desktop Portfolio bar and Positions table print what holdingsFigures decides,
 * over the boundary matrix (engineering standards 5.2.1): every position in every
 * currency of the money dimension, mocked at fetch. Every name and figure is synthetic.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const ACCOUNT_ID = '00000000-0000-0000-0000-000000000200';
const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

function withClient(node: ReactNode) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
}

function holdings(
    p: (typeof POSITIONS)[number],
    currency: ShapeCurrency,
    loss: boolean,
): HoldingsViewDto {
    const quantity = Number(p.quantity);
    const costPerShare = Number(p.buyPrice);
    const costBasis = roundToMinorUnits(quantity * costPerShare, currency);
    const currentValue = roundToMinorUnits(quantity * costPerShare * (loss ? 0.75 : 1.25), currency);
    const gain = currentValue - costBasis;
    const percent = loss ? -25 : 25;
    return {
        accountId: ACCOUNT_ID, accountName: 'Brokerage', currencyCode: currency,
        summary: {
            portfolioValue: currentValue, costBasis, unrealizedGain: gain, percentChange: percent,
            cashBalance: 50, total: currentValue + 50,
        },
        positions: [{
            securityId: 'sec-1', ticker: 'IDX', name: 'Index Fund', assetClass: null,
            quantity, costBasis, costPerShare, currentPrice: costPerShare * (loss ? 0.75 : 1.25),
            priceAsOf: '2026-05-15', currentValue, unrealizedGain: gain, percentChange: percent,
        }],
    };
}

function serve(dto: HoldingsViewDto) {
    return stubFetch().on('GET', /\/api\/ledgers\/[^/]+\/accounts\/[^/]+\/holdings$/, dto);
}

describe('PortfolioBar figures', () => {
    it.each(MATRIX)('prints the summary at the currency\'s places: %s', async (_, p, currency) => {
        const dto = holdings(p, currency, false);
        serve(dto);
        withClient(<PortfolioBar ledgerId={LEDGER_ID} accountId={ACCOUNT_ID} view="activity" onViewChange={() => undefined} />);

        // textContent, not a text match: a formatted figure can carry a no-break space.
        const total = (await screen.findByText('Total')).parentElement!;
        expect(total.textContent).toBe(`Total${formatCurrency(dto.summary.total, currency)}`);
        const unrealized = screen.getByText('Unrealized').parentElement!;
        const printed = within(unrealized).getByText(/\(25\.00%\)$/);
        expect(printed).toHaveClass('text-text');
        expect(printed.textContent).toContain(formatCurrency(dto.summary.unrealizedGain, currency));
    });

    it('draws a loss red', async () => {
        const [, p, currency] = MATRIX[0]!;
        serve(holdings(p, currency, true));
        withClient(<PortfolioBar ledgerId={LEDGER_ID} accountId={ACCOUNT_ID} view="activity" onViewChange={() => undefined} />);

        const unrealized = (await screen.findByText('Unrealized')).parentElement!;
        expect(within(unrealized).getByText(/\(-25\.00%\)$/)).toHaveClass('text-state-danger');
    });
});

describe('HoldingsTable figures', () => {
    it.each(MATRIX)('prints a position row at the currency\'s places: %s', async (_, p, currency) => {
        const dto = holdings(p, currency, false);
        const position = dto.positions[0]!;
        serve(dto);
        withClient(<HoldingsTable ledgerId={LEDGER_ID} accountId={ACCOUNT_ID} />);

        const row = (await screen.findByText('IDX')).closest('tr')!;
        const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
        expect(cells).toEqual([
            'IDXIndex Fund',
            formatShares(position.quantity),
            formatPrice(position.currentPrice!, currency),
            formatPrice(position.costPerShare, currency),
            formatCurrency(position.costBasis, currency),
            formatCurrency(position.currentValue, currency),
            formatCurrency(position.unrealizedGain, currency),
            '25.00%',
        ]);
    });

    it('prints an unpriced position\'s current figures as dashes', async () => {
        const [, p, currency] = MATRIX[0]!;
        const dto = holdings(p, currency, false);
        Object.assign(dto.positions[0]!, {
            currentPrice: null, currentValue: null, unrealizedGain: null, percentChange: null,
        });
        serve(dto);
        withClient(<HoldingsTable ledgerId={LEDGER_ID} accountId={ACCOUNT_ID} />);

        const row = (await screen.findByText('IDX')).closest('tr')!;
        const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
        expect([cells[2], cells[5], cells[6], cells[7]]).toEqual(['–', '–', '–', '–']);
    });
});
