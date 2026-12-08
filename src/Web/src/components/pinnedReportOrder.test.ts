import { describe, expect, it } from 'vitest';

import type { PinnedReport } from '@/types/report';

import { dropSide, movePin, neighbourOf, pinKey, withoutPin } from './pinnedReportOrder';

// The order rules the rail's drag and its Move up / Move down share. Every id is invented.

const saved = (id: string, sortOrder: number): PinnedReport =>
    ({ savedReportId: id, catalogKey: null, name: `Report ${id}`, spec: null, sortOrder });
const catalog = (key: string, sortOrder: number): PinnedReport =>
    ({ savedReportId: null, catalogKey: key, name: null, spec: null, sortOrder });

const keys = (pins: readonly PinnedReport[]) => pins.map(pinKey);

describe('pinKey', () => {
    it('names a saved pin by its report and a catalog pin by its key, never alike', () => {
        expect(pinKey(saved('a', 0))).toBe('saved:a');
        expect(pinKey(catalog('a', 0))).toBe('catalog:a');
    });
});

describe('movePin', () => {
    const all = [saved('a', 0), saved('b', 1), saved('c', 2)];

    it('puts a pin moved down after the one it lands on', () => {
        expect(keys(movePin(all, 'saved:a', 'saved:b'))).toEqual(['saved:b', 'saved:a', 'saved:c']);
        expect(keys(movePin(all, 'saved:a', 'saved:c'))).toEqual(['saved:b', 'saved:c', 'saved:a']);
    });

    it('puts a pin moved up before the one it lands on', () => {
        expect(keys(movePin(all, 'saved:c', 'saved:b'))).toEqual(['saved:a', 'saved:c', 'saved:b']);
        expect(keys(movePin(all, 'saved:c', 'saved:a'))).toEqual(['saved:c', 'saved:a', 'saved:b']);
    });

    it('renumbers every pin to its new place', () => {
        expect(movePin(all, 'saved:a', 'saved:c').map((p) => p.sortOrder)).toEqual([0, 1, 2]);
    });

    it('keeps a pin the rail does not draw beside the ones it sat between', () => {
        // A catalog key this build no longer knows sits between two saved pins.
        const withHidden = [saved('a', 0), catalog('retired', 1), saved('b', 2)];
        expect(keys(movePin(withHidden, 'saved:a', 'saved:b'))).toEqual(['catalog:retired', 'saved:b', 'saved:a']);
        expect(keys(movePin(withHidden, 'saved:b', 'saved:a'))).toEqual(['saved:b', 'saved:a', 'catalog:retired']);
    });

    it('keeps every pin when a key is unknown or the pin lands on itself', () => {
        expect(keys(movePin(all, 'saved:a', 'saved:a'))).toEqual(keys(all));
        expect(keys(movePin(all, 'saved:x', 'saved:a'))).toEqual(keys(all));
        expect(keys(movePin(all, 'saved:a', 'saved:x'))).toEqual(keys(all));
    });

    it('leaves the list it was given as it was', () => {
        const before = keys(all);
        movePin(all, 'saved:a', 'saved:c');
        expect(keys(all)).toEqual(before);
    });
});

describe('neighbourOf', () => {
    const drawn = ['saved:a', 'saved:b', 'saved:c'];

    it('is the pin above for Move up and below for Move down', () => {
        expect(neighbourOf(drawn, 'saved:b', -1)).toBe('saved:a');
        expect(neighbourOf(drawn, 'saved:b', 1)).toBe('saved:c');
    });

    it('is none at either end of the list drawn, or for a pin not in it', () => {
        expect(neighbourOf(drawn, 'saved:a', -1)).toBeNull();
        expect(neighbourOf(drawn, 'saved:c', 1)).toBeNull();
        expect(neighbourOf(drawn, 'catalog:x', 1)).toBeNull();
    });
});

describe('withoutPin', () => {
    it('drops one pin and renumbers the rest', () => {
        const left = withoutPin([saved('a', 0), catalog('k', 1), saved('b', 2)], 'catalog:k');
        expect(keys(left)).toEqual(['saved:a', 'saved:b']);
        expect(left.map((p) => p.sortOrder)).toEqual([0, 1]);
    });
});

describe('dropSide', () => {
    const drawn = ['saved:a', 'saved:b', 'saved:c'];

    it('draws the line below a row dragged onto from above, and above one dragged onto from below', () => {
        expect(dropSide(drawn, 'saved:a', 'saved:c')).toBe('after');
        expect(dropSide(drawn, 'saved:c', 'saved:a')).toBe('before');
    });

    it('draws none on the dragged row itself, or across lists', () => {
        expect(dropSide(drawn, 'saved:b', 'saved:b')).toBeNull();
        expect(dropSide(drawn, 'catalog:x', 'saved:a')).toBeNull();
    });
});
