import { describe, expect, it } from 'vitest';

import {
    INVESTMENT_BULK_DELETE_TITLE,
    INVESTMENT_BULK_REFUSALS,
    bulkDeleteTitle,
    type InvestmentBulkAction,
} from './bulkRefusals';

describe('the investment register\'s bulk refusals', () => {
    const ACTIONS = Object.keys(INVESTMENT_BULK_REFUSALS) as InvestmentBulkAction[];

    it('has a sentence for each of the five bulk writes', () => {
        expect(ACTIONS.sort()).toEqual(['accept', 'delete', 'edit', 'move', 'unhide']);
    });

    it.each(['delete', 'accept', 'unhide', 'move', 'edit'] as const)(
        'tells the reader why %s is refused and where to do it',
        (action) => {
            const sentence = INVESTMENT_BULK_REFUSALS[action];

            expect(sentence).toMatch(/canonical owner is elsewhere/);
            expect(sentence).toMatch(/source register\.$/);
            expect(sentence).toMatch(/split counter-side/);
        },
    );

    it('names the action it refuses', () => {
        expect(INVESTMENT_BULK_REFUSALS.delete).toMatch(/\bDelete those\b/);
        expect(INVESTMENT_BULK_REFUSALS.accept).toMatch(/\bAccept those\b/);
        expect(INVESTMENT_BULK_REFUSALS.unhide).toMatch(/\bUnhide those\b/);
        expect(INVESTMENT_BULK_REFUSALS.move).toMatch(/\bMove it\b/);
        expect(INVESTMENT_BULK_REFUSALS.edit).toMatch(/\bEdit it\b/);
    });

    it('gives each action its own sentence', () => {
        expect(new Set(Object.values(INVESTMENT_BULK_REFUSALS)).size).toBe(ACTIONS.length);
    });

    it('titles Delete with the refusal only when the selection includes a read-only row', () => {
        expect(bulkDeleteTitle(true)).toBe(INVESTMENT_BULK_REFUSALS.delete);
        expect(bulkDeleteTitle(false)).toBe(INVESTMENT_BULK_DELETE_TITLE);
        expect(INVESTMENT_BULK_DELETE_TITLE).toBe('Delete the active selection');
    });
});
