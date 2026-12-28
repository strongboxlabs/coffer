import { describe, expect, it } from 'vitest';

import { budgetHeroFacts, type BudgetHeroInputs } from './budgetHeroFacts';

// The hero's facts over an invented month: 10 a day so far and 10 a day usually, 30 days.

const DAYS = 30;
const dense = (perDay: number, through: number) => Array.from({ length: DAYS }, (_, i) => perDay * Math.min(i + 1, through));
const NO_SCHEDULED = { debits: new Array<number>(DAYS).fill(0), credits: new Array<number>(DAYS).fill(0) };

const month = (over: Partial<BudgetHeroInputs> = {}): BudgetHeroInputs => ({
    series: dense(10, 10),
    normal: dense(10, DAYS),
    scheduled: NO_SCHEDULED,
    actualTotal: 100,
    scheduledTotal: 0,
    daysInMonth: DAYS,
    elapsedDays: 10,
    ceiling: 400,
    currency: 'USD',
    rateUnavailable: [],
    ...over,
});
const figures = (over: Partial<BudgetHeroInputs> = {}) => {
    const facts = budgetHeroFacts(month(over));
    if (facts.kind !== 'figures') throw new Error('expected figures');
    return facts;
};

describe('a month inside its ceiling', () => {
    it('projects what is spent plus what is usually spent in the rest of it', () => {
        const facts = figures();

        expect(facts).toMatchObject({
            spent: 100, ceiling: 400, incl: null, caption: 'of $400.00', projected: 300, projectedOver: false,
            crosses: null, showLegend: false, ceilingLabel: 'ceiling $400.00', midDay: 15,
        });
        expect(facts.outlook).toEqual({ tone: 'muted', text: 'On track to finish inside it.' });
        expect(facts.summary).toBe('$100.00 spent, of $400.00, on track for $300.00 if the rest of the month goes as usual.');
    });
});

describe('a month heading past its ceiling', () => {
    it('dates the crossing and prints the projection in the over state', () => {
        const facts = figures({ ceiling: 250 });

        expect(facts.crosses).toBe(26);
        expect(facts.projectedOver).toBe(true);
        expect(facts.outlook).toEqual({ tone: 'danger', text: 'If the rest of the month goes as usual, you cross it on the 26th.' });
        expect(facts.summary).toBe(
            '$100.00 spent, of $250.00, on track for $300.00 if the rest of the month goes as usual, crossing on the 26th.',
        );
    });

    it('is not past a ceiling the projection lands exactly on', () => {
        const facts = figures({ ceiling: 300 });
        expect(facts.crosses).toBeNull();
        expect(facts.projectedOver).toBe(false);
    });

    it.each([
        [1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [11, '11th'], [12, '12th'], [13, '13th'],
        [21, '21st'], [22, '22nd'], [23, '23rd'],
    ] as const)('says the %sth day as %s', (day, word) => {
        // The month is over and spent 10 a day, so it is past a ceiling of 10 x (day - 1) from that day on.
        const facts = figures({ series: dense(10, DAYS), actualTotal: 300, elapsedDays: DAYS, ceiling: 10 * (day - 1) });
        expect(facts.outlook).toEqual({ tone: 'danger', text: `Past the ceiling since the ${word}.` });
    });
});

describe('a month that is over', () => {
    it('has no projection, and says whether it finished inside the ceiling', () => {
        const inside = figures({ series: dense(10, DAYS), actualTotal: 300, elapsedDays: DAYS, ceiling: 400 });
        expect(inside.projected).toBeNull();
        expect(inside.projectedOver).toBe(false);
        expect(inside.outlook).toEqual({ tone: 'muted', text: 'Finished inside it.' });
        expect(inside.summary).toBe('$300.00 spent, of $400.00.');
    });
});

describe('a month that has not started', () => {
    it('has no projection and no outlook', () => {
        const facts = figures({ series: [], actualTotal: 0, elapsedDays: 0 });

        expect(facts.projected).toBeNull();
        expect(facts.outlook).toBeNull();
        expect(facts.showLegend).toBe(false);
    });
});

describe('a month with no ceiling', () => {
    it('says "spent" and draws no outlook', () => {
        const facts = figures({ ceiling: null });

        expect(facts.caption).toBe('spent');
        expect(facts.crosses).toBeNull();
        expect(facts.outlook).toBeNull();
        expect(facts.ceilingLabel).toBe('ceiling $0.00');
        expect(facts.summary).toBe('$100.00 spent, on track for $300.00 if the rest of the month goes as usual.');
    });
});

describe('scheduled rows (ADR-0109 D10)', () => {
    const debits = NO_SCHEDULED.debits.map((_, i) => (i === 19 ? 50 : 0));

    it('say how much of Spent is scheduled and explain the circles while a projection is drawn', () => {
        const facts = figures({ scheduled: { ...NO_SCHEDULED, debits }, actualTotal: 150, scheduledTotal: 50 });

        expect(facts.incl).toBe('incl. $50.00 scheduled');
        expect(facts.caption).toBe('of $400.00 · incl. $50.00 scheduled');
        expect(facts.showLegend).toBe(true);
        expect(facts.summary).toContain('$150.00 spent incl. $50.00 scheduled');
    });

    it('read "spent incl. ..." with no ceiling', () => {
        expect(figures({ ceiling: null, scheduled: { ...NO_SCHEDULED, debits }, scheduledTotal: 50 }).caption)
            .toBe('spent incl. $50.00 scheduled');
    });

    it('explain nothing once the month is over', () => {
        const over = figures({
            series: dense(10, DAYS), elapsedDays: DAYS, actualTotal: 300, scheduledTotal: 50,
            scheduled: { ...NO_SCHEDULED, debits },
        });
        expect(over.showLegend).toBe(false);
    });
});

describe('a missing rate (ADR-0114 D9)', () => {
    const gap = { fromCurrency: 'CAD', toCurrency: 'USD', date: '2026-03-08', reason: 'rate_unavailable' as const };

    it.each([
        ['a listed rate', { rateUnavailable: [gap] }],
        ['a total that is null', { actualTotal: null }],
        ['a scheduled total that is null', { scheduledTotal: null }],
    ] as const)('draws no figure for %s', (_name, over) => {
        expect(budgetHeroFacts(month(over))).toEqual({ kind: 'missing-rate' });
    });
});

describe('the money places', () => {
    it('prints in the month\'s currency', () => {
        const facts = figures({ currency: 'JPY', ceiling: 400, actualTotal: 100 });
        expect(facts.caption).toBe('of ¥400');
    });
});
