import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { balancesAt } from '../../balances/balancesTestFixtures';
import { netWorthHistory } from '../../netWorth/netWorthTestFixtures';
import { installFrameHarness } from '../frameTestKit';
import { NetWorthPhone } from './NetWorthPhone';
import { renderView } from './kindsTestKit';

installFrameHarness();

// The Net worth chart's selection line on a phone (ADR-0135, "Report tables and drills"): the link to the
// balances stacks under the selected date's figures, as the two figures wrap, instead of squeezing in beside
// them. Every name and figure is invented. Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
});

const CHART = 'kind=net-worth&bucket=Month&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true&view=chart';

describe('the selection line', () => {
    it('stacks "Show balances →" under the figures, left aligned, in a column the figures fill', async () => {
        const user = userEvent.setup();
        renderView(NetWorthPhone, CHART, {
            netWorth: () => netWorthHistory(),
            balances: (call) => balancesAt(call.search.get('asOf')!),
        });
        await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        await user.click(screen.getByRole('button', { name: /^2026-10-31 · Assets/ }));

        const link = screen.getByRole('button', { name: 'Show balances →' });
        const line = link.parentElement!;
        expect(line).toHaveClass('flex-col', 'items-start');
        expect(line).not.toHaveClass('justify-between');
        expect(link.previousElementSibling).toHaveClass('w-full');
    });
});
