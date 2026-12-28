import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';

import { allocationByClass, equityHoldings } from '../../allocation/allocationTestFixtures';
import { account } from '../../netWorth/viewTestHarness';
import { AllocationPhone } from './AllocationPhone';
import { installKindHarness, renderKind } from './investmentTestKit';

installKindHarness();

// The ranked bars sit in one bordered card with a divider between buckets (ADR-0135), each row padded
// 16px at the sides, as the table under them is a bordered card.

describe('AllocationPhone bars card', () => {
    it('frames the bars in a bordered card with row dividers and padded rows', async () => {
        renderKind(AllocationPhone, 'kind=allocation&asOf=EndOfLastMonth&grouping=AssetClass&view=chart', (stub) => {
            stub.on('GET', /\/reports\/allocation$/, allocationByClass());
            stub.on('GET', /\/reports\/allocation\/holdings$/, equityHoldings());
        }, { accounts: [account({ id: 'acct-brokerage', name: 'Brokerage', accountType: 'investment' })] });

        const list = await screen.findByRole('list', { name: 'Asset allocation by asset class' });
        expect(list).toHaveClass('border', 'border-border', 'bg-surface', 'divide-y', 'divide-border', 'rounded');
        for (const button of within(list).getAllByRole('button')) {
            expect(button).toHaveClass('px-4', 'py-3', 'min-h-control-44px');
        }
    });
});
