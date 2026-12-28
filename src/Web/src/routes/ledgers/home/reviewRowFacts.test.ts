import { describe, expect, it, vi } from 'vitest';

import { TRANSFER_SHAPES } from '@/lib/boundaryTestFixtures';

import { bankRow, splitEntry, txnEntry } from './homeTestFixtures';
import { reviewRowFacts, reviewRowItems } from './reviewRowFacts';

// What a To review row says and offers, shared by the desktop widget and the phone's To review panel.

describe('reviewRowFacts', () => {
    it('names the payee, or "(no payee)" where a name is needed', () => {
        expect(reviewRowFacts(txnEntry(bankRow({ payee: 'Payee 1' }))).name).toBe('Payee 1');
        expect(reviewRowFacts(txnEntry(bankRow({ payee: null }))).name).toBe('(no payee)');
    });

    it('points at the register the row\'s own account holds', () => {
        const facts = reviewRowFacts(txnEntry(bankRow({ accountId: 'acct-checking-a' })));
        expect(facts.register).toEqual({ accountId: 'acct-checking-a' });
        expect(facts.row.headerId).toBe('header-1');
    });

    it('shows a split by its first line, so the row carries the header\'s originals', () => {
        const first = bankRow({ id: 'leg-1', payee: 'Payee 2', accountId: 'acct-checking-a' });
        const second = bankRow({ id: 'leg-2', payee: 'Payee 2', accountId: 'acct-checking-a', legIndex: 1 });
        const facts = reviewRowFacts(splitEntry('group-1', [first, second]));
        expect(facts.row.id).toBe('leg-1');
        expect(facts.name).toBe('Payee 2');
    });

    it('carries the rounded-at-import note only while the row needs review and was rounded', () => {
        const rounded = { roundedAtImport: true, originalAmount: '-12.345' };
        expect(reviewRowFacts(txnEntry(bankRow({ needsReview: true, ...rounded }))).rounded)
            .toBe('Rounded from -12.345 as sent by the bank');
        expect(reviewRowFacts(txnEntry(bankRow({ needsReview: false, ...rounded }))).rounded).toBeNull();
        expect(reviewRowFacts(txnEntry(bankRow({ needsReview: true }))).rounded).toBeNull();
    });

    // Engineering standards 5.2.1: the note is the bank's exact text, so it holds at every
    // magnitude and in a 0-, 2- and 3-place currency. The oracle's amounts are the shapes'
    // transfer bases (up to seven figures), and the expected text groups its thousands here,
    // independently of lib/money.
    describe('the rounded-at-import note across the boundary matrix', () => {
        const grouped = (text: string): string => {
            const [whole = '', fraction] = text.replace('-', '').split('.');
            const withCommas = whole.replace(/\B(?=(\d{3})+$)/g, ',');
            return `${text.startsWith('-') ? '-' : ''}${withCommas}${fraction === undefined ? '' : `.${fraction}`}`;
        };

        it.each(TRANSFER_SHAPES.map((s) => [s.name, s] as const))('%s', (_name, shape) => {
            const { currency, places } = shape;
            // A debit at the currency's own places, and the same figure one digit finer.
            const exact = `-${shape.basis}`;
            const finer = places === 0 ? `${exact}.5` : `${exact}5`;
            const row = (over: Parameters<typeof bankRow>[0]) =>
                txnEntry(bankRow({ currencyCode: currency, ...over }), currency);

            // Rounded at import (the bank sent a finer figure): the note shows it as sent.
            expect(reviewRowFacts(row({ needsReview: true, roundedAtImport: true, originalAmount: finer })).rounded)
                .toBe(`Rounded from ${grouped(finer)} as sent by the bank`);
            // Not rounded (the bank's figure was exact at the places): no note, review or not.
            expect(reviewRowFacts(row({ needsReview: true, roundedAtImport: false, originalAmount: exact })).rounded)
                .toBeNull();
            expect(reviewRowFacts(row({ needsReview: true, originalAmount: null })).rounded)
                .toBeNull();
            // Rounded, but no longer awaiting review: no note.
            expect(reviewRowFacts(row({ needsReview: false, roundedAtImport: true, originalAmount: finer })).rounded)
                .toBeNull();
        });
    });
});

describe('reviewRowItems', () => {
    it('offers an owner or editor Review… then Open in register, and a viewer Open in register only', () => {
        const on = { onReview: vi.fn(), onOpenRegister: vi.fn() };
        const editor = reviewRowItems(true, on);
        expect(editor.map((i) => [i.id, i.label])).toEqual([['review', 'Review…'], ['open', 'Open in register']]);
        editor[0]!.onSelect();
        editor[1]!.onSelect();
        expect(on.onReview).toHaveBeenCalledTimes(1);
        expect(on.onOpenRegister).toHaveBeenCalledTimes(1);
        expect(reviewRowItems(false, on).map((i) => i.id)).toEqual(['open']);
    });
});
