import { describe, expect, it } from 'vitest';

import {
    clearShown, flattenRows, matchOptions, scrollToShow, selectShown, shownCountLabel, toggleId, visibleWindow,
    type CheckListOption,
} from './checkListModel';

// The rules under CheckList: what a search leaves, what Select all and Clear do to a
// selection, the heading rows, and the window of a scrolled list. Names are invented.

const opt = (id: string, label: string, over: Partial<CheckListOption> = {}): CheckListOption => ({ id, label, ...over });

const OPTIONS = [opt('a', 'Alpha Fund', { searchText: 'ALF' }), opt('b', 'Beta Fund'), opt('c', 'Gamma Trust')];

describe('shownCountLabel', () => {
    it('says the count with thousands separated', () => {
        expect(shownCountLabel(0)).toBe('0 shown');
        expect(shownCountLabel(1)).toBe('1 shown');
        expect(shownCountLabel(1234)).toBe('1,234 shown');
    });
});

describe('matchOptions', () => {
    it('keeps every option for an empty or blank search', () => {
        expect(matchOptions(OPTIONS, '')).toBe(OPTIONS);
        expect(matchOptions(OPTIONS, '   ')).toBe(OPTIONS);
    });

    it('reads the label and the search text, case aside, and trims the query', () => {
        expect(matchOptions(OPTIONS, ' fund ').map((o) => o.id)).toEqual(['a', 'b']);
        expect(matchOptions(OPTIONS, 'alf').map((o) => o.id)).toEqual(['a']);
        expect(matchOptions(OPTIONS, 'zzz')).toEqual([]);
    });
});

describe('selectShown and clearShown', () => {
    const shown = OPTIONS.slice(1);

    it('Select all adds the shown rows after the ids already ticked, once each', () => {
        expect(selectShown(['c', 'x'], shown)).toEqual(['c', 'x', 'b']);
        expect(selectShown([], shown)).toEqual(['b', 'c']);
        expect(selectShown(['a'], [])).toEqual(['a']);
    });

    it('Select all of nothing shown is the selection as it was, never "everything"', () => {
        expect(selectShown([], [])).toEqual([]);
    });

    it('Clear removes the shown rows only: a ticked row the search hides stays ticked', () => {
        expect(clearShown(['a', 'b', 'c', 'x'], shown)).toEqual(['a', 'x']);
        expect(clearShown(['a'], shown)).toEqual(['a']);
    });
});

describe('toggleId', () => {
    it('adds an id at the end and takes a ticked one out', () => {
        expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
        expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
    });
});

describe('flattenRows', () => {
    it('puts a heading ahead of each run of one group and numbers the options', () => {
        const rows = flattenRows([
            opt('1', 'One', { group: 'Bank' }), opt('2', 'Two', { group: 'Bank' }), opt('3', 'Three', { group: 'Loan' }),
        ]);
        expect(rows.map((r) => (r.kind === 'heading' ? `# ${r.label}` : r.option.label)))
            .toEqual(['# Bank', 'One', 'Two', '# Loan', 'Three']);
        expect(rows.filter((r) => r.kind === 'option').map((r) => r.kind === 'option' && r.itemIndex)).toEqual([0, 1, 2]);
    });

    it('lists options with no group bare', () => {
        expect(flattenRows(OPTIONS).every((r) => r.kind === 'option')).toBe(true);
    });
});

describe('visibleWindow', () => {
    it('renders the rows in view and the overscan beyond each edge', () => {
        expect(visibleWindow(3000, 24, 0, 160, 4)).toEqual({ start: 0, end: 11 });
        expect(visibleWindow(3000, 24, 2400, 160, 4)).toEqual({ start: 96, end: 111 });
    });

    it('stops at the end of the list', () => {
        expect(visibleWindow(20, 24, 480, 160, 4)).toEqual({ start: 16, end: 20 });
    });

    it('renders nothing for no rows', () => {
        expect(visibleWindow(0, 24, 0, 160, 4)).toEqual({ start: 0, end: 0 });
    });
});

describe('scrollToShow', () => {
    it('leaves the scroll alone for a row in view and moves the least otherwise', () => {
        expect(scrollToShow(3, 24, 0, 160)).toBe(0);
        expect(scrollToShow(20, 24, 0, 160)).toBe(20 * 24 + 24 - 160);
        expect(scrollToShow(1, 24, 240, 160)).toBe(24);
    });
});
