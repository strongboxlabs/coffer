import { describe, expect, it } from 'vitest';
import type { InvestmentLotDto } from '@/lib/types';
import { dec, toPlainString, type Decimal } from '@/lib/decimal';
import { TRANSFER_SHAPES, lotsAndReinvest, lotsOnly } from '@/lib/boundaryTestFixtures';
import { computeFifoPlan } from './FifoPreviewPopover';

/**
 * The lot walk the preview shows, exact (ADR-0119 D14). Every case runs over the
 * boundary shapes (engineering standards 5.2.1): a transfer of 1, 11 or 99 lots of
 * three-place counts at twelve-place unit costs, at each magnitude of Boundary.cs, with
 * the same day's reinvestment open after them.
 */

const t = (d: Decimal) => toPlainString(d);

const lotsOf = lotsAndReinvest;

const cases = TRANSFER_SHAPES.map((s) => [s.name, s] as const);

describe('computeFifoPlan over the boundary shapes', () => {
    it.each(cases)('%s: takes exactly its lots, and not the reinvestment beside them', (_, s) => {
        const plan = computeFifoPlan(lotsOf(s), dec(s.shares), s.currency, 'per-lot');

        expect(plan.consumed.map((c) => c.lotId)).toEqual(s.lots.map((l) => l.lotId));
        expect(plan.consumed.every((c) => t(c.taken) === t(c.available))).toBe(true);
        expect(t(plan.shortfall)).toBe('0');
    });

    it.each(cases)('%s: carries each lot\'s basis rounded at the currency, and their sum', (_, s) => {
        const plan = computeFifoPlan(lotsOf(s), dec(s.shares), s.currency, 'per-lot');

        expect(plan.consumed.map((c) => toPlainString(c.basis, s.places))).toEqual(s.lots.map((l) => l.basisText));
        expect(toPlainString(plan.totalBasis, s.places)).toBe(s.basis);
    });

    it.each(cases)('%s: one share more is short by exactly the share the reinvestment covers', (_, s) => {
        const plan = computeFifoPlan(lotsOf(s), addOne(s.shares), s.currency, 'per-lot');

        expect(plan.consumed).toHaveLength(s.lots.length + 1);
        const last = plan.consumed.at(-1)!;
        expect(last.lotId).toBe('lot-reinvest');
        expect(t(last.taken)).toBe('1');
        expect(t(last.available)).toBe(s.reinvest.quantityText);
        expect(t(plan.shortfall)).toBe('0');
    });

    // The reported 11-lot defect: lots that cover the shares exactly, with nothing open
    // after them, so a residue left by the walk shows as a shortfall, not an extra lot.
    it.each(cases)('%s: with no lot after them, covers the shares with nothing short', (_, s) => {
        const plan = computeFifoPlan(lotsOnly(s), dec(s.shares), s.currency, 'per-lot');

        expect(plan.consumed.map((c) => c.lotId)).toEqual(s.lots.map((l) => l.lotId));
        expect(plan.consumed.every((c) => t(c.taken) === t(c.available))).toBe(true);
        expect(t(plan.shortfall)).toBe('0');
    });

    it.each(cases)('%s: without the last lot, is short by exactly that lot', (_, s) => {
        const lots = s.lots.slice(0, -1).map(({ lotId, acquiredAt, quantity, unitCost }) => ({ lotId, acquiredAt, quantity, unitCost }));
        const plan = computeFifoPlan(lots, dec(s.shares), s.currency, 'per-lot');

        expect(t(plan.shortfall)).toBe(s.lots.at(-1)!.quantityText);
    });

    it.each(TRANSFER_SHAPES.filter((s) => s.name.startsWith('midpoint')).map((s) => [s.name, s] as const))(
        '%s: rounds each half-unit basis away from zero, not to even',
        (_, s) => {
            const plan = computeFifoPlan(lotsOnly(s), dec(s.shares), s.currency, 'per-lot');
            // 2.5 minor units each: 3, where half to even gives 2.
            const three = s.places === 0 ? '3' : `0.${'0'.repeat(s.places - 1)}3`;
            expect(plan.consumed.slice(0, 2).map((c) => toPlainString(c.basis, s.places))).toEqual([three, three]);
        },
    );

    it.each(cases)('%s: as a sale, rounds its whole basis once, as the walk does', (_, s) => {
        const plan = computeFifoPlan(lotsOf(s), dec(s.shares), s.currency, 'total');

        // Each lot's basis is shown rounded; the total is the rounded sum of the exact
        // ones, which may differ from the sum of the rounded ones by a cent per lot.
        const exact = s.lots.reduce((sum, l) => sum + exactProduct(l.quantityText, l.unitCostText), 0n);
        expect(toPlainString(plan.totalBasis, s.places)).toBe(roundAt24(exact, s.places));
    });
});

describe('computeFifoPlan', () => {
    const lot = (n: number, qty: number, unitCost: number): InvestmentLotDto =>
        ({ lotId: `lot-${n}`, acquiredAt: `2025-0${n}-01T00:00:00Z`, quantity: qty, unitCost });

    it('takes nothing, and is short nothing, for no shares', () => {
        const plan = computeFifoPlan([lot(1, 100, 10)], dec(0), 'USD', 'per-lot');
        expect(plan.consumed).toEqual([]);
        expect(t(plan.totalBasis)).toBe('0');
        expect(t(plan.shortfall)).toBe('0');
    });

    it('is short the whole count with no lots', () => {
        const plan = computeFifoPlan([], dec('45678.913'), 'USD', 'per-lot');
        expect(plan.consumed).toEqual([]);
        expect(t(plan.shortfall)).toBe('45678.913');
    });

    it('takes part of a lot, the rest left open', () => {
        const plan = computeFifoPlan([lot(1, 300, 10)], dec('120.5'), 'USD', 'per-lot');
        expect(t(plan.consumed[0]!.taken)).toBe('120.5');
        expect(t(plan.consumed[0]!.available)).toBe('300');
        expect(t(plan.totalBasis)).toBe('1205');
    });

    it('rounds a basis half away from zero at the currency\'s places, three for a 3-place currency', () => {
        // Half a share at a mill is half a mill, which rounds up to a mill in KWD and to 0 in USD.
        expect(t(computeFifoPlan([lot(1, 1, 0.001)], dec('0.5'), 'KWD', 'per-lot').totalBasis)).toBe('0.001');
        expect(t(computeFifoPlan([lot(1, 1, 0.001)], dec('0.5'), 'USD', 'per-lot').totalBasis)).toBe('0');
        // Half a share at a cent is half a cent, rounded away from zero.
        expect(t(computeFifoPlan([lot(1, 1, 0.01)], dec('0.5'), 'USD', 'per-lot').totalBasis)).toBe('0.01');
    });

    it('leaves the basis unrounded while the currency is not known', () => {
        const plan = computeFifoPlan([lot(1, 1, 0.001)], dec('0.5'), null, 'per-lot');
        expect(t(plan.totalBasis)).toBe('0.0005');
    });
});

/** One share more than `shares`. */
function addOne(shares: string): Decimal {
    const { units, scale } = dec(shares);
    return { units: units + 10n ** BigInt(scale), scale };
}

/** q × c as units at 24 places, for q and c as text of at most 12 places. */
function exactProduct(q: string, c: string): bigint {
    const at12 = (x: string) => {
        const [w = '0', f = ''] = x.split('.');
        return BigInt(w + f.padEnd(12, '0'));
    };
    return at12(q) * at12(c);
}

/** Units at 24 places (u ≥ 0) rounded half away from zero to `places`, as text. */
function roundAt24(u: bigint, places: number): string {
    const d = 10n ** BigInt(24 - places);
    const r = (u * 2n + d) / (d * 2n);
    if (places === 0) return r.toString();
    const digits = r.toString().padStart(places + 1, '0');
    return `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}
