import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { todayInputValue } from '@/lib/dates';
import { useInvestmentTxnDraft } from './useInvestmentTxnDraft';

const CONTEXT = { action: 'buy', currency: 'USD' } as const;

function render() {
    return renderHook(() => useInvestmentTxnDraft({ brokerageAccountId: 'brokerage' }));
}

describe('a linked edit', () => {
    it('moves the draft and the two derived flags together', () => {
        const { result } = render();
        act(() => result.current.editLinked('shares', 12.5, CONTEXT));
        act(() => result.current.editLinked('price', 40, CONTEXT));
        expect(result.current.draft).toMatchObject({ shares: 12.5, price: 40, amount: 500 });
        expect(result.current.amountDerived).toBe(true);
        expect(result.current.sharesDerived).toBe(false);
    });

    it('builds on the edit before it when two land in one batch, as a render closure could not', () => {
        const { result } = render();
        act(() => {
            result.current.editLinked('shares', 4, CONTEXT);
            result.current.editLinked('price', 25, CONTEXT);
        });
        // The price edit saw the shares the first edit set, though no render ran between.
        expect(result.current.draft).toMatchObject({ shares: 4, price: 25, amount: 100 });
    });

    it('leaves the other setters\' updates in place', () => {
        const { result } = render();
        act(() => {
            result.current.setPayee('Stock A');
            result.current.editLinked('amount', 100, CONTEXT);
        });
        expect(result.current.draft).toMatchObject({ payee: 'Stock A', amount: 100 });
        expect(result.current.amountDerived).toBe(false);
    });

    it('keeps the flags through other edits and starts them clear', () => {
        const { result } = render();
        expect(result.current.sharesDerived).toBe(false);
        expect(result.current.amountDerived).toBe(false);
        act(() => result.current.editLinked('shares', 2, CONTEXT));
        act(() => result.current.editLinked('price', 3, CONTEXT));
        act(() => result.current.setMemo('note'));
        expect(result.current.amountDerived).toBe(true);
    });
});

describe('a reset', () => {
    it('returns the draft and both derived flags to a fresh start', () => {
        const { result } = render();
        act(() => result.current.editLinked('shares', 2, CONTEXT));
        act(() => result.current.editLinked('price', 3, CONTEXT));
        expect(result.current.amountDerived).toBe(true);

        act(() => result.current.reset());

        expect(result.current.draft).toMatchObject({ shares: null, price: null, amount: null });
        expect(result.current.amountDerived).toBe(false);
        expect(result.current.sharesDerived).toBe(false);
    });

    it('treats the stored Amount of the draft it returns to as authoritative', () => {
        const stored = {
            brokerageAccountId: 'brokerage', postedAt: '2026-05-03', transactedAt: '', action: 'buy',
            payee: '', memo: '', checkNumber: '', securityId: 'security', shares: 10, price: 10, amount: 100,
            categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
        } as const;
        const { result } = renderHook(() => useInvestmentTxnDraft({
            brokerageAccountId: 'brokerage', initial: stored,
        }));
        // Shares then Price work the Amount out again: it is now a derived one.
        act(() => result.current.editLinked('shares', 2, CONTEXT));
        act(() => result.current.editLinked('price', 3, CONTEXT));
        expect(result.current.amountDerived).toBe(true);

        act(() => result.current.reset());
        act(() => result.current.editLinked('price', 20, CONTEXT));

        // The stored Amount stands and the share count follows the new Price.
        expect(result.current.draft).toMatchObject({ amount: 100, price: 20, shares: 5 });
    });
});

describe('a new transaction\'s date', () => {
    const zone = process.env.TZ;
    afterEach(() => {
        vi.useRealTimers();
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
    });

    // An instant whose calendar day differs between UTC and the zone: the evening before in
    // a zone west of UTC, the morning after in one east of it.
    it.each([
        ['America/Los_Angeles', '2026-03-11T03:28:00Z', '2026-03-10'],
        ['Pacific/Auckland', '2026-03-10T23:30:00Z', '2026-03-11'],
    ])('is the day it is where the person is, in %s', (zoneName, instant, localDay) => {
        process.env.TZ = zoneName;
        vi.useFakeTimers();
        vi.setSystemTime(new Date(instant));

        const { result } = render();

        // Written the way the app's own "today" is, not hard-coded, and checked against the
        // day the zone names so the two cannot both be wrong the same way.
        expect(todayInputValue()).toBe(localDay);
        expect(result.current.draft.postedAt).toBe(todayInputValue());
        expect(result.current.draft.postedAt).not.toBe(instant.slice(0, 10));
    });
});
