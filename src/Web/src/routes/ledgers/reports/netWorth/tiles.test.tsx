import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { formatCurrency } from '@/lib/money';

import { widgetDomId } from '../../home/homeContext';
import { homeStub, layoutWithTiles, renderHome } from '../../home/homeTestFixtures';
import { balancesAt } from '../balances/balancesTestFixtures';
import { netWorthHistory, point } from './netWorthTestFixtures';

// The Net worth and Account balances reports on a home tile (ADR-0118, call 16),
// through the real page, API client and router, the server mocked at fetch. A tile
// opens nothing but its report. Every name and figure is invented.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const usd = (n: number) => formatCurrency(n, 'USD');

/** A tile's frame, by its widget id (the home Net worth widget shares the heading). */
const frameOf = (id: string) => waitFor(() => {
    const frame = document.getElementById(widgetDomId(id));
    expect(frame).not.toBeNull();
    return frame!;
});

describe('the Net worth tile', () => {
    const ID = 'report:catalog:net-worth';

    it('draws the report\'s chart for its own range, and its figures open nothing', async () => {
        const s = homeStub({ prefs: layoutWithTiles([{ id: ID }]) });
        s.on('GET', /\/reports\/net-worth-history$/, (call: StubbedCall) => (call.search.get('dateMode') === 'Sliding'
            ? netWorthHistory()
            // The home screen's own Net worth widget asks a fixed range.
            : netWorthHistory({ points: [point('2026-10-31', 1, 0, 1, null), point('2026-11-28', 1, 0, 1, 0)] })));
        renderHome();

        const panel = await frameOf(ID);
        expect(await within(panel).findByRole('heading', { level: 2, name: 'Net worth · year to date' })).toBeInTheDocument();
        expect(await within(panel).findByRole('img', { name: /^Net worth at 11 points/ })).toBeInTheDocument();
        const asked = s.callsTo('GET', /\/reports\/net-worth-history$/).find((c) => c.search.get('dateMode') === 'Sliding')!.search;
        expect(asked.get('bucket')).toBe('Month');
        expect(asked.get('windowUnit')).toBe('Year');
        expect(within(panel).queryByRole('button', { name: /^2026-10-31/ })).toBeNull();
        expect(within(panel).getByRole('link', { name: 'Open report →' })).toBeInTheDocument();
    });
});

describe('the Account balances tile', () => {
    const ID = 'report:catalog:balances';

    it('shows the report\'s net worth on its date', async () => {
        const s = homeStub({ prefs: layoutWithTiles([{ id: ID }]) });
        s.on('GET', /\/reports\/balances$/, balancesAt('2026-11-28'));
        renderHome();

        const panel = await frameOf(ID);
        expect(await within(panel).findByRole('heading', { level: 2, name: 'Account balances · as of today' })).toBeInTheDocument();
        expect(await within(panel).findByText(usd(323_795.13))).toBeInTheDocument();
        expect(within(panel).getByText('Net worth on 2026-11-28')).toBeInTheDocument();
        expect(within(panel).getByText('Club Treasury is not counted in net worth.')).toBeInTheDocument();
        expect(s.callsTo('GET', /\/reports\/balances$/).at(-1)!.search.get('asOf')).toBe('Today');
        expect(screen.queryAllByRole('link', { name: 'Club Treasury' })).toEqual([]);
    });
});
