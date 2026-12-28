import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';

import type { HoldingsPerformanceResult } from '@/types/report';

import { COMPOUND_FOOTNOTE, HOLDINGS_ONLY_FOOTNOTE } from '../../holdings-performance/holdingsPerformanceModel';
import { COLUMN_WORDS } from '../../holdings-performance/holdingsPerformanceWords';
import {
    BROKERAGE, RETIREMENT, holdingsResult, withBenchmark,
} from '../../holdings-performance/holdingsPerformanceTestFixtures';
import { account } from '../../netWorth/viewTestHarness';
import { HoldingsPerformancePhone } from './HoldingsPerformancePhone';
import { installKindHarness, renderKind } from './investmentTestKit';

/**
 * The order of the Holdings performance page on a phone (ADR-0135, "Holdings performance on a phone"): the
 * note about choosing holdings sits after the chart and its legend, and the column explanations come after
 * the footnotes under their own heading. Every name and figure is invented.
 */

installKindHarness();

const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];

function open(answer: HoldingsPerformanceResult = withBenchmark(holdingsResult())) {
    return renderKind(HoldingsPerformancePhone, 'kind=holdings-performance', (stub) => {
        stub.on('GET', /\/reports\/holdings-performance$/, answer);
    }, { accounts: ACCOUNTS });
}

const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('HoldingsPerformancePhone order', () => {
    it('says where holdings are chosen after the chart, before the table', async () => {
        open();
        const table = await screen.findByRole('table', { name: 'Holdings performance' });
        const chart = await screen.findByRole('img');
        const note = screen.getByText('Choose holdings to plot on the desktop layout.');

        expect(follows(chart, note)).toBe(true);
        expect(follows(note, table)).toBe(true);
    });

    it('prints the footnotes, then a Columns heading over the column explanations', async () => {
        open();
        await screen.findByRole('table', { name: 'Holdings performance' });
        const heading = screen.getByRole('heading', { name: 'Columns' });
        const terms = screen.getAllByRole('term')[0]!;
        expect(terms).toHaveTextContent('Income');

        expect(follows(screen.getByText(HOLDINGS_ONLY_FOOTNOTE), heading)).toBe(true);
        expect(follows(screen.getByText(COMPOUND_FOOTNOTE), heading)).toBe(true);
        expect(follows(heading, terms)).toBe(true);
        expect(screen.getAllByText(COLUMN_WORDS.income).length).toBeGreaterThan(0);
    });
});
