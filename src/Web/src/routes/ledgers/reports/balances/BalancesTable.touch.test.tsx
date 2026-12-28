import { describe, expect, it } from 'vitest';
import { render, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import type { ReactElement } from 'react';

import { balancesAt } from './balancesTestFixtures';
import { BalancesTable } from './BalancesTable';

/**
 * The Balances table on a phone (ADR-0135 D2): a row is the 44px target and no more. A cell holding a
 * 44px link or fold button adds no vertical padding of its own, or the row would be 8px taller than the
 * target; the desktop's cells keep theirs. Every name and figure is invented.
 */

async function inRouter(ui: ReactElement) {
    const root = createRootRoute();
    const route = createRoute({ getParentRoute: () => root, path: '/', component: () => ui });
    const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: ['/'] }) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const view = render(<RouterProvider router={router as any} />);
    await waitFor(() => expect(view.container.querySelector('table')).not.toBeNull());
    return view;
}

const draw = (touch: boolean, variant: 'report' | 'panel') => (
    <BalancesTable ledgerId="ledger-1" result={balancesAt()} variant={variant} label="Balances" touch={touch ? true : undefined} />
);

const bodyCells = (container: HTMLElement) =>
    within(container).getAllByRole('row').slice(1).flatMap((row) => Array.from(row.children) as HTMLElement[]);

describe.each(['report', 'panel'] as const)('the %s variant', (variant) => {
    it('draws every body cell with no vertical padding on a phone, so a row is its 44px target', async () => {
        const view = await inRouter(draw(true, variant));

        const cells = bodyCells(view.container);
        expect(cells.length).toBeGreaterThan(4);
        for (const cell of cells) {
            expect(cell.className).toMatch(/(^|\s)py-0(\s|$)/);
            expect(cell.className).not.toMatch(/(^|\s)py-1(\.5)?(\s|$)/);
        }
        for (const row of within(view.container).getAllByRole('row')) expect(row).toHaveClass('h-control-44px');
    });

    it('keeps the desktop\'s cell padding without touch', async () => {
        const view = await inRouter(draw(false, variant));

        for (const cell of bodyCells(view.container)) {
            expect(cell.className).toMatch(/(^|\s)py-1(\.5)?(\s|$)/);
            expect(cell.className).not.toMatch(/(^|\s)py-0(\s|$)/);
        }
    });
});
