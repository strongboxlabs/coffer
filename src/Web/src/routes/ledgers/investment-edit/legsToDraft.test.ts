import { describe, expect, it } from 'vitest';
import type { InvestmentRow } from '@/lib/types';
import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { legsToDraft } from './legsToDraft';
import { PRODUCTION_99, TRANSFER_SHAPES, naiveSumIsInexact, transferLegs } from '@/lib/boundaryTestFixtures';

const BROKERAGE = '11111111-1111-1111-1111-111111111111';
const SIBLING   = '22222222-2222-2222-2222-222222222222';
const CASH_CAT  = '33333333-3333-3333-3333-333333333333';
const FEE_CAT   = '44444444-4444-4444-4444-444444444444';
const XFER_DEST = '55555555-5555-5555-5555-555555555555';
const SECURITY  = '99999999-9999-9999-9999-999999999999';

const header = {
    postedAt: '2026-05-15T00:00:00Z',
    payee: 'Brokerage A',
    memo: 'qtr buy',
    checkNumber: null,
};

function mkLeg(
    overrides: Partial<InvestmentRow> & {
        accountId: string;
        amount: number;
    },
): InvestmentRow {
    return {
        ...NO_NOTES,
        kind: 'investment',
        id: crypto.randomUUID(),
        payee: header.payee,
        memo: header.memo,
        postedAt: header.postedAt,
        transactedAt: null,
        status: 'uncleared',
        isHidden: false,
        balanceAfter: null,
        currencyCode: 'USD',
        balanceCurrencyCode: 'USD',
        origin: 'manual',
        isPending: false,
        investmentAction: 'buy',
        externalId: null,
        checkNumber: null,
        counterpartyId: 'cp',
        txnGroupId: null,
        legIndex: 0,
        counterpartyAccountId: null,
        counterpartyAccountName: null,
        counterpartyAccountType: null,
        tags: [],
        headerId: 'h',
        clearedAt: null,
        clearedByUserId: null,
        createdAt: '2026-05-15T00:00:00Z',
        onlineMatchFitid: null,
        onlineMatchFiId: null,
        needsReview: false,
        securityId: null,
        securityTicker: null,
        securityName: null,
        quantity: null,
        unitPrice: null,
        postingRole: 'security',
        ingestActionHint: null,
        ingestSecurityId: null,
        ingestShares: null,
        ingestUnitPrice: null,
        ingestFee: null,
        ingestAmount: null,
        ingestSecurityTickerHint: null,
        categoryAccountId: null,
        categoryAccountName: null,
        categoryAccountType: null,
        transferAccountId: null,
        transferAccountName: null,
        transferAccountType: null,
        feeAmount: null,
        feeCategoryId: null,
        feeCategoryName: null,
        providerRawPayload: null,
    headerAccountNetAmount: null,
    version: 1,
        providerKey: null,
        isMergeWinner: false,
        importSource: null,
        derivedAction: null,
        accountPostingsOnHeader: 1,
        headerTotalPostings: 1,
        ...overrides,
    };
}

describe('legsToDraft', () => {
    it('recovers a simple Buy (no fee)', () => {
        const legs = [
            // Cash side: brokerage cash paid out
            mkLeg({ accountId: BROKERAGE, amount: -1000, postingRole: 'security' }),
            // Holdings side: the shares bought, at a price that multiplies out
            // to the cash paid
            mkLeg({
                accountId: SIBLING,
                amount: 1000,
                postingRole: 'security',
                securityId: SECURITY,
                quantity: 10,
                unitPrice: 100,
            }),
        ];

        const draft = legsToDraft('buy', BROKERAGE, header, legs);

        expect(draft.action).toBe('buy');
        expect(draft.brokerageAccountId).toBe(BROKERAGE);
        expect(draft.securityId).toBe(SECURITY);
        expect(draft.shares).toBe(10);
        expect(draft.price).toBe(100);
        expect(draft.amount).toBe(1000);
        expect(draft.feeAccountId).toBeNull();
        expect(draft.feeAmount).toBeNull();
        expect(draft.categoryAccountId).toBeNull();
        expect(draft.transferAccountId).toBeNull();
        expect(draft.postedAt).toBe('2026-05-15');
        expect(draft.payee).toBe('Brokerage A');
    });

    it('recovers a Buy with a fee posting', () => {
        const legs = [
            mkLeg({ accountId: BROKERAGE, amount: -1000, postingRole: 'security' }),
            mkLeg({
                accountId: SIBLING,
                amount: 1000,
                postingRole: 'security',
                securityId: SECURITY,
                quantity: 10,
                unitPrice: 100,
            }),
            mkLeg({ accountId: BROKERAGE, amount: -7, postingRole: 'fee' }),
            mkLeg({ accountId: FEE_CAT,   amount: 7,  postingRole: 'fee' }),
        ];

        const draft = legsToDraft('buy', BROKERAGE, header, legs);

        expect(draft.feeAccountId).toBe(FEE_CAT);
        expect(draft.feeAmount).toBe(7);
    });

    it('recovers a Dividend cash (income pair, no security pair)', () => {
        const legs = [
            // Cash side: dividend credited to brokerage cash
            mkLeg({ accountId: BROKERAGE, amount: 50, postingRole: 'income' }),
            // Income category side
            mkLeg({
                accountId: CASH_CAT,
                amount: -50,
                postingRole: 'income',
                securityId: SECURITY,
            }),
        ];

        const draft = legsToDraft('dividend_cash', BROKERAGE, header, legs);

        expect(draft.action).toBe('dividend_cash');
        expect(draft.categoryAccountId).toBe(CASH_CAT);
        expect(draft.amount).toBe(50);
        // No security-pair holdings leg → shares + price remain null.
        expect(draft.shares).toBeNull();
        expect(draft.price).toBeNull();
    });

    it('recovers a Transfer (cash <-> cash, no security)', () => {
        const legs = [
            mkLeg({ accountId: BROKERAGE, amount: -250, postingRole: 'transfer' }),
            mkLeg({ accountId: XFER_DEST, amount: 250,  postingRole: 'transfer' }),
        ];

        const draft = legsToDraft('transfer', BROKERAGE, header, legs);

        expect(draft.action).toBe('transfer');
        expect(draft.transferAccountId).toBe(XFER_DEST);
        expect(draft.amount).toBe(-250);
        expect(draft.securityId).toBeNull();
        expect(draft.categoryAccountId).toBeNull();
    });

    it('recovers a DividendXfr (income + transfer)', () => {
        const legs = [
            mkLeg({ accountId: BROKERAGE, amount: 100, postingRole: 'income' }),
            mkLeg({
                accountId: CASH_CAT,
                amount: -100,
                postingRole: 'income',
                securityId: SECURITY,
            }),
            mkLeg({ accountId: BROKERAGE, amount: -100, postingRole: 'transfer' }),
            mkLeg({ accountId: XFER_DEST, amount: 100,  postingRole: 'transfer' }),
        ];

        const draft = legsToDraft('divx', BROKERAGE, header, legs);

        expect(draft.categoryAccountId).toBe(CASH_CAT);
        expect(draft.transferAccountId).toBe(XFER_DEST);
        expect(draft.amount).toBe(100);
    });

    it('returns null for header-string fields when missing', () => {
        const legs = [mkLeg({ accountId: BROKERAGE, amount: 0, postingRole: 'security' })];
        const draft = legsToDraft(
            'buy', BROKERAGE,
            { postedAt: '2026-01-01T00:00:00Z', payee: null, memo: null, checkNumber: null },
            legs,
        );
        expect(draft.payee).toBe('');
        expect(draft.memo).toBe('');
        expect(draft.checkNumber).toBe('');
    });
});

// ADR-0116 D8: the register opens the editor through this function, and the
// investment PATCH sends a blank tax date as null. A tax date entered on the
// posted day must seed the field, or an untouched save would clear it.
describe('legsToDraft — the tax date', () => {
    const buyLegs = () => [
        mkLeg({ accountId: BROKERAGE, amount: -1000, postingRole: 'security' }),
        mkLeg({
            accountId: SIBLING, amount: 1000, postingRole: 'security',
            securityId: SECURITY, quantity: 10, unitPrice: 100,
        }),
    ];

    it('seeds a tax date entered on the posted day', () => {
        const draft = legsToDraft(
            'buy', BROKERAGE, { ...header, transactedAt: header.postedAt }, buyLegs());
        expect(draft.transactedAt).toBe('2026-05-15');
    });

    it('seeds a tax date on another day', () => {
        const draft = legsToDraft(
            'buy', BROKERAGE, { ...header, transactedAt: '2026-05-12T00:00:00Z' }, buyLegs());
        expect(draft.transactedAt).toBe('2026-05-12');
    });

    it('leaves the field blank when none was entered', () => {
        const draft = legsToDraft('buy', BROKERAGE, { ...header, transactedAt: null }, buyLegs());
        expect(draft.transactedAt).toBe('');
    });

    it('seeds a share transfer\'s tax date entered on the posted day', () => {
        const OTHER_BROKERAGE = '66666666-6666-6666-6666-666666666666';
        const OTHER_SIBLING = '77777777-7777-7777-7777-777777777777';
        const draft = legsToDraft('transfer_shares', BROKERAGE, { ...header, transactedAt: header.postedAt }, [
            mkLeg({ accountId: BROKERAGE, amount: 0, postingRole: 'security', legIndex: 0 }),
            mkLeg({
                accountId: SIBLING, amount: -1000, postingRole: 'security', legIndex: 0,
                securityId: SECURITY, quantity: -10,
            }),
            mkLeg({ accountId: OTHER_BROKERAGE, amount: 0, postingRole: 'security', legIndex: 1 }),
            mkLeg({
                accountId: OTHER_SIBLING, amount: 1000, postingRole: 'security', legIndex: 1,
                securityId: SECURITY, quantity: 10,
            }),
        ]);
        expect(draft.action).toBe('transfer_shares');
        expect(draft.transactedAt).toBe('2026-05-15');
    });
});

// ADR-0114 D14: a saved transaction is never refilled. The transfer account's own leg
// seeds the second amount as its magnitude, fixed, so a transfer between currencies opens
// with both stored amounts.
describe('legsToDraft — the second amount', () => {
    it('seeds a transfer\'s other leg as stored, fixed', () => {
        const draft = legsToDraft('transfer', BROKERAGE, header, [
            mkLeg({ accountId: BROKERAGE, amount: 90, postingRole: 'transfer' }),
            mkLeg({ accountId: XFER_DEST, amount: -100.25, postingRole: 'transfer' }),
        ]);
        expect(draft).toMatchObject({ amount: 90, transferAmount: 100.25, transferAmountFixed: true });
    });

    it('seeds a BuyXfr\'s transfer leg, the trade amount\'s pair, not the fee', () => {
        const draft = legsToDraft('buyx', BROKERAGE, header, [
            mkLeg({ accountId: SIBLING, amount: 90, postingRole: 'security', securityId: SECURITY, quantity: 10, unitPrice: 9 }),
            mkLeg({ accountId: BROKERAGE, amount: -90, postingRole: 'security' }),
            mkLeg({ accountId: BROKERAGE, amount: 90, postingRole: 'transfer' }),
            mkLeg({ accountId: XFER_DEST, amount: -100, postingRole: 'transfer' }),
            mkLeg({ accountId: FEE_CAT, amount: 5, postingRole: 'fee' }),
            mkLeg({ accountId: BROKERAGE, amount: -5, postingRole: 'fee' }),
        ]);
        expect(draft.transferAmount).toBe(100);
    });

    it('seeds nothing on an action that carries no second amount', () => {
        const draft = legsToDraft('dividend_cash', BROKERAGE, header, [
            mkLeg({ accountId: BROKERAGE, amount: 12, postingRole: 'income', securityId: SECURITY }),
            mkLeg({ accountId: CASH_CAT, amount: -12, postingRole: 'income', securityId: SECURITY }),
        ]);
        expect(draft.amount).toBe(12);
        expect(draft).not.toHaveProperty('transferAmount');
    });
});

// A transfer of shares over the boundary shapes (engineering standards 5.2.1): its lots
// sum, exactly, to the count stored, whichever register opens it. Summed as doubles, many
// three-place lots come to a count a hair off, which the Shares field would show and the
// lot preview would walk into the next lot.
describe('legsToDraft — a transfer of shares over the boundary shapes', () => {
    const OTHER_BROKERAGE = '66666666-6666-6666-6666-666666666666';
    const OTHER_SIBLING = '77777777-7777-7777-7777-777777777777';
    const ids = {
        source: BROKERAGE, sourceHoldings: SIBLING, dest: OTHER_BROKERAGE, destHoldings: OTHER_SIBLING,
        security: SECURITY,
    };

    it.each(TRANSFER_SHAPES.flatMap((s) => [
        [s.name, 'its source', BROKERAGE, s] as const,
        [s.name, 'its destination', OTHER_BROKERAGE, s] as const,
    ]))('%s, opened from %s, is the exact count moved, source to destination', (_n, _side, viewing, shape) => {
        const draft = legsToDraft('transfer_shares', viewing, header, transferLegs(shape, ids));

        expect(String(draft.shares)).toBe(shape.shares);
        expect(draft).toMatchObject({
            brokerageAccountId: BROKERAGE, transferAccountId: OTHER_BROKERAGE, securityId: SECURITY, price: null,
        });
    });

    it('needs the exact sum: the production shape\'s lots add up, as doubles, to another count', () => {
        expect(naiveSumIsInexact(PRODUCTION_99)).toBe(true);
        expect(String(legsToDraft('transfer_shares', BROKERAGE, header, transferLegs(PRODUCTION_99, ids)).shares))
            .toBe('45678.913');
    });
});
