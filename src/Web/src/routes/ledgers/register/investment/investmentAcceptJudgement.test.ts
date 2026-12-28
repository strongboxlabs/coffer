import { describe, expect, it } from 'vitest';

import { POSITIONS } from '@/lib/boundaryTestFixtures';

import { ACCOUNTS, BROKERAGE, HEADER, SETTLED, buyHint, feedRow } from './investmentAcceptFixtures';
import { ACCEPT_NOT_EDITABLE, judgeInvestmentAccept } from './investmentAcceptJudgement';

/**
 * The one answer every Accept in the investment register gives: the row menu's and the
 * bulk bar's read a row's full leg set and ask whether the editor's Accept would be
 * enabled for it, and what it would write. Shares and the settled amount run over the
 * boundary matrix (engineering standards 5.2.1), so a body that rebuilt either from a
 * double product would not match the figure the feed settled at. Every name and figure
 * is synthetic.
 */

describe('judgeInvestmentAccept', () => {
    it.each(POSITIONS)('is ready through the editor\'s save for a hint row of $name shares, keeping the settled figure', (position) => {
        const legs = feedRow(buyHint(position), -SETTLED[position.name]!);

        const got = judgeInvestmentAccept(HEADER, BROKERAGE, legs, ACCOUNTS);

        expect(got.state).toBe('ready');
        if (got.state !== 'ready') return;
        expect(got.verdict.promotesHint).toBe(true);
        expect(got.verdict.body.shares).toBe(Number(position.quantity));
        expect(got.verdict.body.amount).toBe(SETTLED[position.name]);
        expect(got.verdict.body.approve).toBe(true);
    });

    it('is blocked, with the editor\'s reasons, when the editor\'s Accept would be disabled', () => {
        const legs = feedRow({ ...buyHint(POSITIONS[0]!), ingestSecurityId: null }, -SETTLED.typical!);

        const got = judgeInvestmentAccept(HEADER, BROKERAGE, legs, ACCOUNTS);

        expect(got.state).toBe('blocked');
        if (got.state !== 'blocked') return;
        expect(got.reasons.join(' ')).toMatch(/security/i);
    });

    it('is blocked, saying the row cannot be edited here, when no leg opens in the editor', () => {
        expect(judgeInvestmentAccept(HEADER, BROKERAGE, [], ACCOUNTS))
            .toEqual({ state: 'blocked', reasons: [ACCEPT_NOT_EDITABLE] });
    });

    it('is blocked for a feed row with no hint: the editor opens with no action and says to pick one', () => {
        const got = judgeInvestmentAccept(HEADER, BROKERAGE, feedRow({}, -SETTLED.typical!), ACCOUNTS);

        expect(got).toEqual({ state: 'blocked', reasons: ['Pick an action.'] });
    });
});
