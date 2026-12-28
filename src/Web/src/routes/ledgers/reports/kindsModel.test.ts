import { describe, expect, it } from 'vitest';

import { KINDS_HINT, TRANSACTION_KINDS, kindOn, kindsLabel, toggleKind } from './kindsModel';

// The Transactions report's Kinds (ADR-0117 D5): all is the absence of a choice, and at
// least one stays on.

describe('kinds', () => {
    it('lists the three kinds in order, all on when absent', () => {
        expect(TRANSACTION_KINDS).toEqual(['Expense', 'Income', 'Transfer']);
        expect(TRANSACTION_KINDS.every((k) => kindOn(undefined, k))).toBe(true);
        expect(kindsLabel(undefined)).toBe('All');
    });

    it('turns one off into the other two, in the list\'s order', () => {
        expect(toggleKind(undefined, 'Income')).toEqual({ kinds: ['Expense', 'Transfer'] });
        expect(kindsLabel(['Expense', 'Transfer'])).toBe('Expense, Transfer');
    });

    it('turns the third back on into all, which is absent, never the full list', () => {
        expect(toggleKind(['Expense', 'Transfer'], 'Income')).toEqual({ kinds: undefined });
    });

    it('keeps the order whatever order the kinds were picked in', () => {
        expect(toggleKind(['Transfer'], 'Expense')).toEqual({ kinds: ['Expense', 'Transfer'] });
    });

    it('refuses to turn the last kind off', () => {
        expect(toggleKind(['Income'], 'Income')).toBeNull();
    });

    it('says what All also lists', () => {
        expect(KINDS_HINT).toBe('All three also lists adjustments. At least one stays on.');
    });
});
