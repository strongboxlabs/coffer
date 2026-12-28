import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { SecuritySummary } from '@/lib/types';
import { rankSecurities, securityLabel } from '../securityRanking';
import { SecurityField } from './SecurityField';

// The desktop security picker and rankSecurities (the list the phone sheet shows) take their
// rules from one place. Whatever is typed, the rows, the divider and the create row agree.
// Every name is synthetic.

const security = (id: string, ticker: string | null, name: string): SecuritySummary => ({
    id, ticker, name, cusip: null, assetClass: null, exchange: null, isActive: true,
    totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD',
    shareDecimals: 12,
} as SecuritySummary);

const SECURITIES = [
    security('s1', 'AAA', 'Alpha Fund'),
    security('s2', 'BBB', 'Beta Fund'),
    security('s3', null, 'Cash Sweep'),
    security('s4', 'DDD', 'Delta Index'),
    security('s5', 'EEE', 'Epsilon Fund'),
];

const HELD = new Set(['s4', 's2']);

/** What the open desktop list shows, top to bottom: option labels, with the divider
 *  as a marker where it is drawn. */
function listedRows(): string[] {
    const listbox = screen.getByRole('listbox');
    return Array.from(listbox.children).map((row) =>
        row.getAttribute('role') === 'separator' ? '---' : (row.textContent ?? ''),
    );
}

/** The same list as rankSecurities gives it, in the desktop's row order. */
function expectedRows(query: string, held: ReadonlySet<string> | undefined): string[] {
    const ranked = rankSecurities({ securities: SECURITIES, query, holdingsSecurityIds: held });
    const rows = ranked.items.map(securityLabel);
    if (ranked.dividerIndex > 0) rows.splice(ranked.dividerIndex, 0, '---');
    if (ranked.createQuery !== null) {
        if (ranked.items.length > 0) rows.push('---');
        rows.push(`+ Create new security "${ranked.createQuery}"`);
    }
    return rows;
}

async function typeInto(query: string, held: ReadonlySet<string> | undefined) {
    render(
        <SecurityField
            securities={SECURITIES}
            valueId={null}
            onChangeId={() => {}}
            holdingsSecurityIds={held}
            onCreate={() => {}}
        />,
    );
    const input = screen.getByRole('combobox', { name: 'Security' });
    await userEvent.click(input);
    if (query) await userEvent.type(input, query);
    return input;
}

describe('SecurityField lists what rankSecurities lists', () => {
    it.each([
        ['empty query, nothing held', '', undefined],
        ['empty query, holdings first with a divider', '', HELD],
        ['a query matching held and other securities', 'fund', HELD],
        ['a query matching only a held security', 'ddd', HELD],
        ['a query matching nothing: only the create row', 'qqq', HELD],
        ['a query with a typed name and no holdings', 'epsilon', undefined],
    ] as const)('%s', async (_name, query, held) => {
        await typeInto(query, held);

        expect(listedRows()).toEqual(expectedRows(query, held));
    });

    it('offers the create row with the typed text only while something is typed', async () => {
        await typeInto('qqq', HELD);

        const listbox = screen.getByRole('listbox');
        expect(within(listbox).getAllByRole('option')).toHaveLength(1);
        expect(within(listbox).getByRole('option').textContent).toBe('+ Create new security "qqq"');
    });
});
