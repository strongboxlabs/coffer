import { afterEach, describe, expect, it, vi } from 'vitest';

import { safeFileName, triggerDownload } from './download';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('safeFileName', () => {
    it('keeps a plain name and adds the extension', () => {
        expect(safeFileName('Report A Last 12 months', 'csv')).toBe('Report A Last 12 months.csv');
    });

    it('turns every character a file system refuses into a space, and closes the gaps', () => {
        expect(safeFileName('A/B\\C:D*E?F"G<H>I|J', 'csv')).toBe('A B C D E F G H I J.csv');
        expect(safeFileName('Line\none\ttwo\u0000three', 'csv')).toBe('Line one two three.csv');
        expect(safeFileName('  many    spaces  ', 'csv')).toBe('many spaces.csv');
    });

    it('drops leading and trailing dots, which Windows would strip or hide', () => {
        expect(safeFileName('..Report A.', 'csv')).toBe('Report A.csv');
    });

    it('keeps letters beyond ASCII', () => {
        expect(safeFileName('Café Ünïcode · 2026-Q3', 'csv')).toBe('Café Ünïcode · 2026-Q3.csv');
    });

    it('falls back when nothing is left, or the name is a device\'s', () => {
        expect(safeFileName('///', 'csv')).toBe('report.csv');
        expect(safeFileName('', 'csv', 'transactions')).toBe('transactions.csv');
        expect(safeFileName('CON', 'csv')).toBe('report.csv');
        expect(safeFileName('lpt1', 'csv')).toBe('report.csv');
        // A name that only starts like one is a name.
        expect(safeFileName('Console spending', 'csv')).toBe('Console spending.csv');
    });

    it('cuts a very long name, and never ends it on a space', () => {
        const name = safeFileName(`${'a'.repeat(119)} bbbb`, 'csv');
        expect(name).toBe(`${'a'.repeat(119)}.csv`);
        expect(safeFileName('x'.repeat(300), 'csv')).toHaveLength(120 + '.csv'.length);
    });
});

describe('triggerDownload', () => {
    it('saves the blob under the name through a clicked download link, and lets the URL go', () => {
        const createUrl = vi.fn((_blob: Blob) => 'blob:fake');
        const revokeUrl = vi.fn((_url: string) => undefined);
        Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl });
        const clicked: HTMLAnchorElement[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            clicked.push(this);
        });

        const blob = new Blob(['a,b\r\n'], { type: 'text/csv' });
        triggerDownload(blob, 'Report A.csv');

        expect(createUrl).toHaveBeenCalledWith(blob);
        expect(clicked).toHaveLength(1);
        expect(clicked[0]!.download).toBe('Report A.csv');
        expect(clicked[0]!.getAttribute('href')).toBe('blob:fake');
        // Taken off the page once clicked.
        expect(clicked[0]!.isConnected).toBe(false);
        expect(revokeUrl).toHaveBeenCalledWith('blob:fake');
    });
});
