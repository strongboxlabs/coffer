import { describe, expect, it } from 'vitest';
import { creationRowShown, rankItems } from './typeaheadMatches';

/** The suggestion list's matching rules, on plain strings. */

const text = (s: string) => s;
const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'];

describe('rankItems', () => {
    it('lists the first `limit` items for an empty or blank query', () => {
        expect(rankItems({ items: names, query: '', getSearchableText: text, limit: 3 }).items)
            .toEqual(['Alpha', 'Beta', 'Gamma']);
        expect(rankItems({ items: names, query: '   ', getSearchableText: text, limit: 2 }).items)
            .toEqual(['Alpha', 'Beta']);
    });

    it('matches a case-blind substring of the searchable text and stops at the limit', () => {
        expect(rankItems({ items: names, query: 'ET', getSearchableText: text, limit: 10 }).items)
            .toEqual(['Beta', 'Zeta']);
        expect(rankItems({ items: names, query: 'a', getSearchableText: text, limit: 2 }).items)
            .toEqual(['Alpha', 'Beta']);
    });

    it('searches the text it is given, not the item itself', () => {
        const items = [{ id: 'x1', label: 'One' }, { id: 'x2', label: 'Two' }];
        expect(rankItems({ items, query: 'two', getSearchableText: (i) => i.label, limit: 5 }).items)
            .toEqual([items[1]]);
    });

    it('puts priority items first with a divider, keeping order within each group', () => {
        const ranked = rankItems({
            items: names, query: '', getSearchableText: text, limit: names.length,
            prioritize: (n) => n === 'Gamma' || n === 'Zeta',
        });

        expect(ranked.items).toEqual(['Gamma', 'Zeta', 'Alpha', 'Beta', 'Delta', 'Epsilon']);
        expect(ranked.dividerIndex).toBe(2);
    });

    it('applies the limit after the partition, so a priority item past the limit is still shown', () => {
        const ranked = rankItems({
            items: names, query: '', getSearchableText: text, limit: 3,
            prioritize: (n) => n === 'Zeta',
        });

        expect(ranked.items).toEqual(['Zeta', 'Alpha', 'Beta']);
        expect(ranked.dividerIndex).toBe(1);
    });

    it('draws no divider when no match, or every match, is a priority item', () => {
        const none = rankItems({
            items: names, query: '', getSearchableText: text, limit: 10, prioritize: () => false,
        });
        const all = rankItems({
            items: names, query: '', getSearchableText: text, limit: 10, prioritize: () => true,
        });
        const noMatch = rankItems({
            items: names, query: 'zzz', getSearchableText: text, limit: 10, prioritize: () => true,
        });

        expect(none.dividerIndex).toBe(-1);
        expect(all.dividerIndex).toBe(-1);
        expect(noMatch.items).toEqual([]);
        expect(noMatch.dividerIndex).toBe(-1);
    });

    it('draws no divider when the limit cuts off everything after the priority items', () => {
        const ranked = rankItems({
            items: names, query: '', getSearchableText: text, limit: 1,
            prioritize: (n) => n === 'Delta',
        });

        expect(ranked.items).toEqual(['Delta']);
        expect(ranked.dividerIndex).toBe(-1);
    });

    it('has no divider without a priority function', () => {
        expect(rankItems({ items: names, query: '', getSearchableText: text, limit: 3 }).dividerIndex).toBe(-1);
    });

    it('does not change the list it is given', () => {
        const items = [...names];
        rankItems({ items, query: 'a', getSearchableText: text, limit: 2, prioritize: (n) => n === 'Zeta' });

        expect(items).toEqual(names);
    });
});

describe('creationRowShown', () => {
    it('shows only for a non-empty query', () => {
        expect(creationRowShown('', true)).toBe(false);
        expect(creationRowShown('   ', false)).toBe(false);
        expect(creationRowShown('x', false)).toBe(true);
        expect(creationRowShown(' x ', true)).toBe(true);
    });

    it('defers to the caller\'s gate, handing it the trimmed query and whether anything matched', () => {
        const seen: Array<[string, boolean]> = [];
        const show = (q: string, hasMatches: boolean) => { seen.push([q, hasMatches]); return !hasMatches; };

        expect(creationRowShown(' abc ', true, show)).toBe(false);
        expect(creationRowShown(' abc ', false, show)).toBe(true);
        expect(seen).toEqual([['abc', true], ['abc', false]]);
    });

    it('does not ask the caller\'s gate when nothing is typed', () => {
        let asked = false;
        expect(creationRowShown('', false, () => { asked = true; return true; })).toBe(false);
        expect(asked).toBe(false);
    });
});
