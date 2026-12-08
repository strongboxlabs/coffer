import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, waitFor, within } from '@testing-library/react';

import { widgetDomId } from '../../home/homeContext';
import { homeStub, layoutWithTiles, renderHome } from '../../home/homeTestFixtures';
import { mortgageSchedule, scheduleIn } from './loanTestFixtures';

// The Loan schedule report on a home tile (ADR-0118, call 16), through the real page,
// API client and router, the server mocked at fetch. A tile opens nothing but its
// report. Every name and figure is invented.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const ID = 'report:catalog:loan-schedule';
const frameOf = (id: string) => waitFor(() => {
    const frame = document.getElementById(widgetDomId(id));
    expect(frame).not.toBeNull();
    return frame!;
});

describe('the Loan schedule tile', () => {
    it('shows the next payment, its date, and the payoff date, and opens nothing but its report', async () => {
        const s = homeStub({ prefs: layoutWithTiles([{ id: ID }]) });
        s.on('GET', /\/reports\/loan-schedule$/, mortgageSchedule());
        renderHome();

        const panel = await frameOf(ID);
        expect(await within(panel).findByRole('heading', { level: 2, name: 'Loan schedule · Home Mortgage' })).toBeInTheDocument();
        const body = await waitFor(() => {
            const b = panel.querySelector('[data-report-tile-body]');
            expect(b).toHaveTextContent('Next payment');
            return b as HTMLElement;
        });
        expect(body).toHaveTextContent('Next payment$1,737.33on 2026-12-01');
        expect(body).toHaveTextContent('Paid off2049-08-01');
        expect(s.callsTo('GET', /\/reports\/loan-schedule$/).at(-1)!.search.get('today')).toBe('2026-11-28');
        // The tile's figures open nothing; the panel's one link is its report.
        expect(within(body).queryAllByRole('button')).toHaveLength(0);
        expect(within(body).queryAllByRole('link')).toHaveLength(0);
        expect(within(panel).getAllByRole('link').map((l) => l.textContent)).toEqual(['Open report →']);
    });

    it('says why a loan has no schedule, with nothing to press', async () => {
        const s = homeStub({ prefs: layoutWithTiles([{ id: ID }]) });
        s.on('GET', /\/reports\/loan-schedule$/, scheduleIn('no_terms'));
        renderHome();

        const panel = await frameOf(ID);
        const words = await within(panel).findByText('This loan has no terms yet. Add its loan terms.');
        expect(within(words).queryAllByRole('button')).toHaveLength(0);
    });
});
