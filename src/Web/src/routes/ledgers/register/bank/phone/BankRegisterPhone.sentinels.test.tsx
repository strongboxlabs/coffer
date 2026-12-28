import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

import { buildTimelineSentinels } from '../../shell/registerSentinels';
import { PhoneSentinel } from '../../investment/phone/PhoneSentinel';

import { FOOD, installBankPhoneHarness, renderAt, row, serve } from './bankPhoneTestKit';

/**
 * The list's edge markers on the bank phone page. Virtuoso lays out no Header or Footer under
 * jsdom, so it is replaced by a list that draws the components the page hands it; what is
 * asserted is that the page draws the register's own markers, at the phone's size.
 */

vi.mock('react-virtuoso', () => ({
    Virtuoso: ({ data, itemContent, components }: {
        data: unknown[];
        itemContent: (index: number, row: unknown) => ReactNode;
        components?: { Header?: () => ReactNode; Footer?: () => ReactNode };
    }) => (
        <div>
            {components?.Header?.()}
            {data.map((r, i) => <div key={i}>{itemContent(i, r)}</div>)}
            {components?.Footer?.()}
        </div>
    ),
}));

installBankPhoneHarness();

/** The register's own "Oldest transaction" marker, as its default renderer draws it. */
function desktopOldest(label: string): ReactNode {
    const { Footer } = buildTimelineSentinels<unknown>({ atTimelineHead: false, atTimelineTail: true, oldestLabel: label });
    return Footer === undefined ? null : <Footer context={undefined} />;
}

describe('the bank phone register\'s edge markers', () => {
    it('draws the register\'s markers at both ends of the list, at 13px', async () => {
        serve({ rows: [row({ postedAt: '2026-10-02T12:00:00Z' })] });
        renderAt();

        const newest = await screen.findByText('─── Newest transaction ───');
        const oldest = await screen.findByText(/^─── Oldest transaction/);
        for (const marker of [newest, oldest]) {
            expect(marker).toHaveClass('text-[0.8125rem]', 'uppercase', 'tracking-wider');
        }
        const desktop = render(desktopOldest('Oct 2, 2026')).container.firstElementChild!;
        expect(oldest.textContent).toBe(desktop.textContent);
        // Every class of the register's marker but its 10px size.
        for (const c of Array.from(desktop.classList).filter((c) => !c.startsWith('text-['))) {
            expect(oldest).toHaveClass(c);
        }
    });

    it('ends the list with a spacer the pill\'s height while New transaction floats over it', async () => {
        serve({ rows: [row({ postedAt: '2026-10-02T12:00:00Z' })] });
        renderAt();

        const oldest = await screen.findByText(/^─── Oldest transaction/);
        await screen.findByRole('button', { name: 'New transaction' });
        const spacer = document.querySelector('[data-end-spacer]');
        expect(spacer).not.toBeNull();
        expect(spacer).toHaveClass('h-fixed-60px');
        // After the oldest marker, so the pill never sits over its words.
        expect(oldest.compareDocumentPosition(spacer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('has no spacer where there is no pill: a viewer\'s register, and a category\'s', async () => {
        serve({ role: 'viewer', rows: [row({ postedAt: '2026-10-02T12:00:00Z' })] });
        const viewer = renderAt();
        await screen.findByText(/^─── Oldest transaction/);
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        expect(document.querySelector('[data-end-spacer]')).toBeNull();
        viewer.unmount();

        serve({ rows: [row({ accountId: FOOD, postedAt: '2026-10-02T12:00:00Z' })] });
        renderAt({ accountId: FOOD });
        await screen.findByText(/^─── Oldest transaction/);
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        expect(document.querySelector('[data-end-spacer]')).toBeNull();
    });

    it('draws a marker with the register\'s box-drawing rules in the phone\'s size', () => {
        const { container } = render(<PhoneSentinel text="Newest transaction" />);
        expect(container.firstElementChild!.textContent).toBe('─── Newest transaction ───');
    });
});
