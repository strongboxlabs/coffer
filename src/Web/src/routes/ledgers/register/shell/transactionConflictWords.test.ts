import { describe, expect, it } from 'vitest';

import {
    CONFLICT_CHOICE_LABELS,
    CONFLICT_COLUMNS,
    SURVIVOR_GONE,
    conflictSentence,
    conflictTitle,
    type ConflictAction,
} from './transactionConflictWords';

const say = (over: Partial<Parameters<typeof conflictSentence>[0]>) => conflictSentence({
    action: 'save', gone: false, survivor: false, hasLines: true, summary: '', ...over,
});

describe('the conflict dialog\'s words', () => {
    it('titles the edited transaction, or the one being merged into', () => {
        expect(conflictTitle(false)).toBe('This transaction changed while you were editing.');
        expect(conflictTitle(true)).toBe('The transaction you are merging into changed while you were editing.');
    });

    it('labels the table and the three choices', () => {
        expect(CONFLICT_COLUMNS).toEqual({ field: 'Field', mine: 'Your edit', current: 'Current' });
        expect(CONFLICT_CHOICE_LABELS).toEqual({ cancel: 'Cancel', current: 'Use current', mine: 'Keep mine' });
    });

    it('says nothing under a table of differing fields on a save', () => {
        expect(say({})).toBe('');
    });

    it('says the fields did not differ when a save has none to compare', () => {
        expect(say({ hasLines: false })).toBe(
            'None of the fields you changed differ from the current transaction; it was changed in another way.');
    });

    it.each<[ConflictAction, string]>([
        ['save', 'save your edit to'], ['approve', 'accept'], ['delete', 'delete'], ['merge', 'merge'],
    ])('says what a gone transaction leaves nothing to do for %s', (action, what) => {
        expect(say({ action, gone: true })).toBe(
            `It was deleted or merged into another transaction, so there is nothing to ${what}.`);
    });

    it.each<[ConflictAction, string]>([['approve', 'accept'], ['delete', 'delete'], ['merge', 'merge']])(
        'says what %s was about to do when the row changed', (action, what) => {
            expect(say({ action })).toBe(`You were about to ${what} it, and it has changed since you loaded it.`);
        },
    );

    it('describes a merge survivor as it is now, and what each choice does', () => {
        expect(say({ survivor: true, summary: 'Stock A, 2026-12-18, $120.00' })).toBe(
            'It is now: Stock A, 2026-12-18, $120.00. Keep mine merges into it as it is now. Use current drops the merge.');
        expect(say({ survivor: true })).toBe('Keep mine merges into it as it is now. Use current drops the merge.');
    });

    it('says a merge survivor that is gone has nothing to merge into', () => {
        expect(say({ survivor: true, gone: true })).toBe(SURVIVOR_GONE);
        expect(SURVIVOR_GONE).toBe(
            'It was deleted or merged into another transaction, so there is nothing to merge into.');
    });
});
