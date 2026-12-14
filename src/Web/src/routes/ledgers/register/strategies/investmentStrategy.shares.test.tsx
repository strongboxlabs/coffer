import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { LARGE_FRACTIONAL, POSITIONS, PRODUCTION_99, TRANSFER_SHAPES } from '@/lib/boundaryTestFixtures';
import type { InvestmentRow } from '@/lib/types';

import { investmentStrategy } from './investmentStrategy';

/**
 * The investment register's SECURITY · SHARES @ PRICE cell prints the exact count stored,
 * trimmed of trailing zeros, not rounded to four places (ADR-0119 D14), over the boundary
 * matrix and the transfer shapes (engineering standards 5.2.1). Every figure is synthetic.
 */

const row = (quantity: number, unitPrice: number): InvestmentRow => ({
    ...NO_NOTES,
    kind: 'investment', version: 1, id: 'leg-1', accountId: 'brokerage', payee: null, amount: 0,
    postedAt: '2026-05-15T00:00:00Z', transactedAt: null, status: 'uncleared', isHidden: false,
    balanceAfter: 0, origin: 'manual', isPending: false, investmentAction: 'transfer_shares', externalId: null,
    currencyCode: 'USD',
    balanceCurrencyCode: 'USD',
    checkNumber: null, counterpartyId: 'cp', txnGroupId: null, legIndex: 0, counterpartyAccountId: null,
    counterpartyAccountName: null, counterpartyAccountType: null, headerId: 'h', clearedAt: null,
    clearedByUserId: null, createdAt: '2026-05-15T00:00:00Z', onlineMatchFitid: null, onlineMatchFiId: null,
    needsReview: false, securityId: 'sec', securityTicker: 'IDX', securityName: 'Index Fund', quantity,
    unitPrice, postingRole: 'security', ingestActionHint: null, ingestSecurityId: null,
    ingestShares: null, ingestUnitPrice: null, ingestFee: null, ingestAmount: null,
    ingestSecurityTickerHint: null, categoryAccountId: null, categoryAccountName: null,
    categoryAccountType: null, transferAccountId: null, transferAccountName: null,
    transferAccountType: null, feeAmount: null, feeCategoryId: null, feeCategoryName: null,
    providerRawPayload: null, headerAccountNetAmount: null, providerKey: null, isMergeWinner: false,
    importSource: null, derivedAction: null, accountPostingsOnHeader: 1, headerTotalPostings: 2,
});

/** The cell's second line: `N sh @ <price>`. */
function sharesLine(quantity: number, unitPrice: number): string {
    const { container } = render(<>{investmentStrategy.renderSlot7(row(quantity, unitPrice), 'USD')}</>);
    const line = container.querySelectorAll('span')[1]?.textContent ?? '';
    return line.slice(0, line.indexOf(' sh @ '));
}

describe('the investment register\'s shares figure', () => {
    it('prints a six-place count and a three-place count exactly', () => {
        expect(sharesLine(Number(LARGE_FRACTIONAL.quantity), 8.1)).toBe('123,456.789012');
        expect(sharesLine(-Number(PRODUCTION_99.shares), 30.120123456789)).toBe('45,678.913');
    });

    it.each(POSITIONS.map((p) => [p.name, p] as const))('prints the %s position\'s count as stored', (_, p) => {
        expect(sharesLine(Number(p.quantity), Number(p.buyPrice)).replaceAll(',', '')).toBe(p.quantity);
    });

    it.each(TRANSFER_SHAPES.map((s) => [s.name, s] as const))('prints the count %s moves as stored', (_, s) => {
        expect(sharesLine(-Number(s.shares), s.lots[0]!.unitCost).replaceAll(',', '')).toBe(s.shares);
    });
});
