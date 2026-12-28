import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import type { ReactElement } from 'react';

import { allocationByClass } from '../allocation/allocationTestFixtures';
import { AllocationTable } from '../allocation/AllocationTable';
import { balancesAt } from '../balances/balancesTestFixtures';
import { BalancesTable } from '../balances/BalancesTable';
import { gainsByTreatmentQuarterly } from '../gains/gainsTestFixtures';
import { GainsTable } from '../gains/GainsTable';
import { YTD_POINTS } from '../netWorth/netWorthTestFixtures';
import { NetWorthTable } from '../netWorth/NetWorthTable';
import { portfolioByAccount, portfolioBySecurity } from '../portfolio/portfolioTestFixtures';
import { PortfolioTable } from '../portfolio/PortfolioTable';
import { ReturnsTable } from '../ReturnsTable';

/**
 * The investment reports' tables drawn for a phone (ADR-0135 D2): each takes `touch`, which makes its rows
 * and figures 44px, holds its first column and header, and sits it in the sideways scroller. Without it
 * a table is the desktop's, which each report's own tests hold. The tables draw their own markup, so
 * each is held here to the same four things. Every name and figure is invented.
 */

/** What jsdom does not lay out: the table is `held` wide in a scroller `shown` wide. */
function overflow(held: number, shown: number) {
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => held });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => shown });
}

afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
    Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

async function inRouter(ui: ReactElement) {
    const root = createRootRoute();
    const route = createRoute({ getParentRoute: () => root, path: '/', component: () => ui });
    const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: ['/'] }) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const view = render(<RouterProvider router={router as any} />);
    await waitFor(() => expect(view.container.querySelector('table')).not.toBeNull());
    return view;
}

const point = (periodEnd: string, index: number | null) => ({
    periodEnd, index, indexUnavailableReason: null, periodReturn: index === null ? null : 0.0123, periodReturnUnavailableReason: null,
    coveredDays: 30, gain: index === null ? null : 123.45, gainUnavailableReason: null, mwrTrailingYear: index === null ? null : 0.05,
    mwrUnavailableReason: null, rateUnavailable: [], benchmark: index === null ? null : 101.5, benchmarkUnavailableReason: null,
    benchmarkUnavailableDate: null, benchmarkRateUnavailable: [],
});
const SERIES = [{
    scope: 'ledger' as const, accountIds: null, accountId: null, accountName: null, currencyCode: 'USD',
    points: [point('2026-01-31T00:00:00Z', 100), point('2026-02-28T00:00:00Z', 101.23)],
}];

interface Case {
    name: string;
    /** The scroller's name when it overflows. */
    label: string;
    draw: (touch: boolean) => ReactElement;
    /** Does the table open figures, so its figures are 44px buttons? */
    drills: boolean;
    /** A table whose body rows are not tap targets draws them at its own height; the head row stays 44px. */
    readRows?: string;
}

const CASES: Case[] = [
    {
        name: 'NetWorthTable', label: 'Net worth at each date', drills: true,
        draw: (touch) => <NetWorthTable points={YTD_POINTS} currency="USD" today="2026-11-28" drilled={null} onOpen={() => {}} touch={touch ? true : undefined} scrollClassName="overflow-auto" />,
    },
    {
        name: 'PortfolioTable', label: 'Holdings', drills: true,
        draw: (touch) => <PortfolioTable result={portfolioBySecurity()} label="Holdings" drilled={null} onOpen={() => {}} touch={touch ? true : undefined} scrollClassName="overflow-auto" />,
    },
    {
        name: 'PortfolioTable by account', label: 'Holdings', drills: true,
        draw: (touch) => <PortfolioTable result={portfolioByAccount()} label="Holdings" drilled={null} onOpen={() => {}} touch={touch ? true : undefined} />,
    },
    {
        name: 'GainsTable', label: 'Gains', drills: true,
        draw: (touch) => <GainsTable result={gainsByTreatmentQuarterly()} grouping="TaxTreatment" label="Gains" drilled={null} onOpen={() => {}} touch={touch ? true : undefined} scrollClassName="overflow-auto" />,
    },
    {
        name: 'AllocationTable', label: 'Allocation', drills: true,
        draw: (touch) => {
            const result = allocationByClass();
            return <AllocationTable result={result} rows={result.buckets} grouping="AssetClass" label="Allocation" drilled={null} onOpen={() => {}} touch={touch ? true : undefined} scrollClassName="overflow-auto" />;
        },
    },
    {
        name: 'ReturnsTable', label: 'Returns', drills: false, readRows: 'h-control-30px',
        draw: (touch) => <ReturnsTable series={SERIES} sinceInception={false} touch={touch ? true : undefined} scrollClassName="overflow-auto" />,
    },
];

describe.each(CASES)('$name', ({ label, draw, drills, readRows }) => {
    it('makes every tap row 44px and holds its first column, under touch', () => {
        render(draw(true));

        const rows = screen.getAllByRole('row');
        expect(rows.length).toBeGreaterThan(1);
        expect(rows[0]).toHaveClass('h-control-44px');
        for (const row of rows.slice(1)) expect(row).toHaveClass(readRows ?? 'h-control-44px');
        const firstCells = rows.map((r) => r.querySelector('th, td')!);
        expect(firstCells.some((c) => c.className.includes('sticky') && c.className.includes('left-0'))).toBe(true);
    });

    it('draws the held first cell on the table\'s own ground, not on a tint, under touch', () => {
        render(draw(true));

        const held = screen.getAllByRole('row')
            .map((r) => r.querySelector('th, td')!)
            .filter((c) => c.className.includes('sticky') && c.className.includes('left-0') && c.className.includes('z-10'));
        expect(held.length).toBeGreaterThan(0);
        for (const cell of held) {
            expect(cell).toHaveClass('bg-surface');
            expect(cell).not.toHaveClass('bg-surface-muted');
        }
    });

    if (drills) {
        it('makes the figures it opens 44px buttons, under touch', () => {
            render(draw(true));

            const figures = screen.getAllByRole('button').filter((b) => b.className.includes('h-control-44px'));
            expect(figures.length).toBeGreaterThan(0);
        });
    }

    it('sits in a named, focusable scroller with a fade and a bar when its columns overflow, under touch', () => {
        overflow(900, 300);
        render(draw(true));

        const region = screen.getByRole('region', { name: label });
        expect(region).toHaveAttribute('tabindex', '0');
        expect(within(region).getByRole('table')).toBeInTheDocument();
        expect(screen.getByTestId('phone-data-table-fade')).toBeInTheDocument();
        expect(screen.getByTestId('phone-data-table-position')).toBeInTheDocument();
    });

    it('is no scroller while its columns fit, under touch', () => {
        overflow(300, 300);
        render(draw(true));

        // Anchored on the table, drawn in the same render.
        expect(screen.getByRole('table')).toBeInTheDocument();
        expect(screen.queryByRole('region', { name: label })).toBeNull();
        expect(screen.queryByTestId('phone-data-table-fade')).toBeNull();
        expect(screen.queryByTestId('phone-data-table-position')).toBeNull();
    });

    it('has no 44px control and no scroller card without touch', () => {
        overflow(900, 300);
        render(draw(false));

        expect(screen.getByRole('table')).toBeInTheDocument();
        expect(document.querySelector('[class*="control-44px"]')).toBeNull();
        expect(screen.queryByTestId('phone-data-table-position')).toBeNull();
        expect(screen.queryByRole('region', { name: label })).toBeNull();
    });
});

describe('BalancesTable', () => {
    const draw = (touch: boolean, variant: 'report' | 'panel') => (
        <BalancesTable ledgerId="ledger-1" result={balancesAt()} variant={variant} label="Balances" touch={touch ? true : undefined} scrollClassName="overflow-auto" />
    );

    it('makes the report variant\'s rows 44px, its account links and folds touch size, in a scroller card', async () => {
        overflow(900, 300);
        const view = await inRouter(draw(true, 'report'));

        const rows = within(view.container).getAllByRole('row');
        for (const row of rows) expect(row).toHaveClass('h-control-44px');
        expect(within(view.container).getByRole('region', { name: 'Balances' })).toHaveAttribute('tabindex', '0');
        const links = within(view.container).getAllByRole('link');
        expect(links.length).toBeGreaterThan(0);
        for (const link of links) expect(link).toHaveClass('min-h-control-44px');
    });

    it('draws the panel variant\'s rows 44px but edge to edge, with no card of its own', async () => {
        overflow(900, 300);
        const view = await inRouter(draw(true, 'panel'));

        for (const row of within(view.container).getAllByRole('row')) expect(row).toHaveClass('h-control-44px');
        // The home panel is the card; a second one inside it would double the border.
        expect(view.container.querySelector('table')).not.toBeNull();
        expect(screen.queryByTestId('phone-data-table-position')).toBeNull();
        expect(screen.queryByRole('region', { name: 'Balances' })).toBeNull();
    });

    it('has no 44px control without touch', async () => {
        overflow(900, 300);
        const view = await inRouter(draw(false, 'report'));

        expect(within(view.container).getAllByRole('row').length).toBeGreaterThan(1);
        expect(view.container.querySelector('[class*="control-44px"]')).toBeNull();
        expect(screen.queryByTestId('phone-data-table-position')).toBeNull();
    });
});

describe('a figure hovered', () => {
    it.each(CASES.filter((c) => c.drills))('says what it opens on $name, and says nothing under touch', async ({ draw }) => {
        const user = userEvent.setup();
        const desktop = render(draw(false));
        await user.hover(screen.getAllByRole('button').find((b) => b.closest('td') !== null)!);
        // The control: the same hover on the desktop table draws the hint.
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
        desktop.unmount();

        render(draw(true));
        const target = screen.getAllByRole('button').find((b) => b.closest('td') !== null)!;
        await user.hover(target);
        expect(target).toHaveClass('h-control-44px');
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(target).not.toHaveAttribute('aria-describedby');
    });
});
