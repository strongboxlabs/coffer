import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import type { VirtuosoProps } from 'react-virtuoso';

import { formatLedgerDate } from '@/lib/dates';

import { installSecurityHarness, priceRow, renderSecurity, serveSecurity } from './securityPhoneTestKit';

/**
 * A ten-year daily price history (thousands of prices) on the Prices tab, over the real windowing
 * library, not the setup's stand-in that draws every row. jsdom has no layout, so the rows drawn
 * are the library's `initialItemCount`, which this wrapper gives it (the app's call does not set
 * one); the point held is that the tab hands the library its rows to window and draws only
 * the few the library asks for.
 */
vi.mock('react-virtuoso', async () => {
    const actual = await vi.importActual<typeof import('react-virtuoso')>('react-virtuoso');
    return {
        ...actual,
        Virtuoso: (props: VirtuosoProps<unknown, unknown>) =>
            createElement(actual.Virtuoso, { ...props, initialItemCount: props.initialItemCount ?? 12 }),
    };
});

installSecurityHarness();

const COUNT = 2500;

describe('SecurityPhone: a long price history', () => {
    it('draws a window of the 2,500 prices, newest first, and not all of them', async () => {
        const prices = Array.from({ length: COUNT }, (_, i) => priceRow(i + 1, {
            // One day apart, the newest last in the server's order, so the tab's own sort is what puts it first.
            asOf: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
            price: 100 + (i % 50),
        }));
        serveSecurity({ prices });
        renderSecurity('phone', 'prices');

        const panel = await screen.findByRole('tabpanel', { name: 'Prices' });
        await waitFor(() => expect(within(panel).getAllByText(/^High/).length).toBeGreaterThan(0));
        const drawn = within(panel).getAllByText(/^High/).length;
        expect(drawn).toBeGreaterThan(0);
        expect(drawn).toBeLessThan(COUNT);
        expect(drawn).toBeLessThanOrEqual(12);
        // Every price is held, windowed: the count under the tab is the whole of them.
        expect(screen.getByRole('tab', { name: /^Prices/ })).toHaveTextContent('Prices2,500');
        // The newest price is the first drawn: the last date of the history.
        const newest = new Date(Date.UTC(2020, 0, COUNT)).toISOString().slice(0, 10);
        const first = within(panel).getAllByRole('button', { name: /^Edit price for / })[0]!;
        expect(first).toHaveAttribute('aria-label', `Edit price for ${formatLedgerDate(newest)}`);
    });
});
