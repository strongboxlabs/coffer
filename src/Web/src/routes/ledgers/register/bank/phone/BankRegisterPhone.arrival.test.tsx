import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { forwardRef, useImperativeHandle, type ReactNode } from 'react';

import { ensureRowFullyVisible } from '../../shell/ensureRowFullyVisible';

import {
    currentStub, groupEntry, installBankPhoneHarness, renderAt, row, serve, settled, splitLegs, txnEntry,
} from './bankPhoneTestKit';

/**
 * An arrival's scroll on the bank phone page keeps the arrived row clear of the floating New
 * transaction button, and rings the row it lands on until the next touch. Virtuoso is replaced
 * by a list whose `scrollIntoView` finishes at once, and the two rectangles that decide the
 * clearance are supplied, since jsdom lays nothing out.
 */

vi.mock('../../shell/ensureRowFullyVisible', () => ({ ensureRowFullyVisible: vi.fn() }));

vi.mock('react-virtuoso', () => ({
    Virtuoso: forwardRef(function FakeVirtuoso(
        { data, itemContent }: { data: unknown[]; itemContent: (index: number, row: unknown) => ReactNode },
        ref,
    ) {
        useImperativeHandle(ref, () => ({
            scrollIntoView: ({ done }: { done?: () => void }) => done?.(),
        }));
        return <div>{data.map((r, i) => <div key={i}>{itemContent(i, r)}</div>)}</div>;
    }),
}));

installBankPhoneHarness();

let rects: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    vi.mocked(ensureRowFullyVisible).mockClear();
    // The scroller ends at 700; the button's wrapper starts at 628, so it covers 72.
    rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const at = (top: number, bottom: number) => ({ top, bottom, height: bottom - top } as DOMRect);
        if (this.id === 'phone-register-scroll-region') return at(100, 700);
        if (this.className.includes('z-20')) return at(628, 700);
        return at(0, 0);
    });
});
afterEach(() => {
    rects.mockRestore();
});

/** The window answers with the anchor the server placed. */
function serveAnchored(role: string, anchor: string, entries = [txnEntry(row({ headerId: 'hdr-1' })), txnEntry(row({ headerId: anchor }))]) {
    serve({ role, entries, rows: [] });
    currentStub().on('GET', /\/transactions$/, {
        entries, cursorForOlder: null, cursorForNewer: null, focusAnchorHeaderId: anchor,
    });
}

describe('an arrival on the bank phone register', () => {
    it('brings the arrived row clear of the New transaction button as well as of the list\'s edge', async () => {
        serveAnchored('owner', 'hdr-2');
        renderAt({ search: '?focus=hdr-2' });
        await screen.findByRole('button', { name: 'New transaction' });

        await waitFor(() => expect(ensureRowFullyVisible).toHaveBeenCalled());
        const [scroller, headerId, inset] = vi.mocked(ensureRowFullyVisible).mock.calls[0]!;
        expect((scroller as HTMLElement).id).toBe('phone-register-scroll-region');
        expect(headerId).toBe('hdr-2');
        expect(inset).toBe(72);
    });

    it('keeps only the list\'s edge for a reader who has no button', async () => {
        serveAnchored('viewer', 'hdr-2');
        renderAt({ search: '?focus=hdr-2' });
        await screen.findByRole('heading', { level: 1, name: 'Checking A' });

        await waitFor(() => expect(ensureRowFullyVisible).toHaveBeenCalled());
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        expect(vi.mocked(ensureRowFullyVisible).mock.calls[0]![2]).toBe(0);
    });

    it('keeps only the list\'s edge on a category, which has no button', async () => {
        serveAnchored('owner', 'hdr-2');
        renderAt({ accountId: '00000000-0000-0000-0000-000000000302', search: '?focus=hdr-2' });
        await screen.findByRole('heading', { level: 1, name: 'Groceries' });

        await waitFor(() => expect(ensureRowFullyVisible).toHaveBeenCalled());
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        expect(vi.mocked(ensureRowFullyVisible).mock.calls[0]![2]).toBe(0);
    });

    it('rings the arrival row only, and clears the ring on the next touch', async () => {
        serveAnchored('owner', 'hdr-2');
        renderAt({ search: '?focus=hdr-2' });
        await settled();

        const anchored = document.querySelector<HTMLElement>('[data-headerid="hdr-2"]')!;
        await waitFor(() => expect(anchored.style.boxShadow).toContain('var(--color-accent)'));
        const others = [...document.querySelectorAll<HTMLElement>('[data-headerid]')].filter((e) => e !== anchored);
        expect(others.map((e) => e.style.boxShadow)).toEqual(['']);

        fireEvent.pointerDown(document.body);
        await waitFor(() => expect(anchored.style.boxShadow).toBe(''));
    });

    it('lands on a split parent from its other side, ringing the parent', async () => {
        const legs = splitLegs('grp-1', 'hdr-s', [-60, -30]);
        serveAnchored('owner', 'hdr-s', [txnEntry(row({ headerId: 'hdr-1' })), groupEntry('grp-1', legs)]);
        renderAt({ search: '?focus=hdr-s' });
        await settled();

        const parent = document.querySelector<HTMLElement>('[data-headerid="hdr-s"]')!;
        await waitFor(() => expect(parent.style.boxShadow).toContain('var(--color-accent)'));
    });
});
