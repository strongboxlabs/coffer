import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PhoneSectionPage } from './PhoneSectionPage';
import { renderPage } from './pagePiecesTestKit';

// A section page (ADR-0135 D1): the title bar with a back chevron and the crumb trail, then a body
// that scrolls. Back's behaviour is the caller's. Every name is synthetic.

const TRAIL = [{ label: 'Synthetic', to: { to: '/system' as const } }, { label: 'Section A' }];

describe('PhoneSectionPage', () => {
    it('draws the trail as the bar: the earlier crumbs link, the last is the heading', async () => {
        await renderPage(<PhoneSectionPage trail={TRAIL} onBack={() => {}}><p>body</p></PhoneSectionPage>);

        expect(await screen.findByRole('heading', { level: 1, name: 'Section A' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Synthetic' })).toHaveAttribute('href', '/system');
        // The leaf is the heading and not a second crumb.
        expect(screen.queryByRole('link', { name: 'Section A' })).toBeNull();
        // No Menu: that is the index's.
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    });

    it('runs the caller\'s handler from the back chevron, a button and not a link', async () => {
        const onBack = vi.fn();
        await renderPage(<PhoneSectionPage trail={TRAIL} onBack={onBack}><p>body</p></PhoneSectionPage>);

        const back = await screen.findByRole('button', { name: 'Back' });
        expect(back).toHaveClass('size-control-44px');
        await userEvent.setup().click(back);

        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('draws a one-crumb trail as the heading alone', async () => {
        await renderPage(<PhoneSectionPage trail={[{ label: 'Section A' }]} onBack={() => {}}><p>body</p></PhoneSectionPage>);

        expect(await screen.findByRole('heading', { level: 1, name: 'Section A' })).toBeInTheDocument();
        expect(screen.queryAllByRole('link')).toHaveLength(0);
    });

    it('holds the body in a labelled region that scrolls, with the bottom inset left under it', async () => {
        await renderPage(<PhoneSectionPage trail={TRAIL} onBack={() => {}}><p>body</p></PhoneSectionPage>);

        const region = await screen.findByRole('region', { name: 'Section A' });
        expect(region).toHaveClass('overflow-y-auto');
        expect(within(region).getByText('body')).toBeInTheDocument();
        expect(region.querySelector('.pb-safe')).not.toBeNull();
    });

    it('draws the trailing control in the bar, after the heading', async () => {
        await renderPage(
            <PhoneSectionPage trail={TRAIL} onBack={() => {}} trailing={<button type="button">Edit</button>}>
                <p>body</p>
            </PhoneSectionPage>,
        );

        const edit = await screen.findByRole('button', { name: 'Edit' });
        expect(screen.getByRole('banner')).toContainElement(edit);
        expect(screen.getByRole('region', { name: 'Section A' })).not.toContainElement(edit);
    });

    it('docks a footer under the scrolling body, outside it, and leaves the inset to the footer', async () => {
        await renderPage(
            <PhoneSectionPage trail={TRAIL} onBack={() => {}} footer={<div>dock</div>}>
                <p>body</p>
            </PhoneSectionPage>,
        );

        const dock = await screen.findByText('dock');
        const region = screen.getByRole('region', { name: 'Section A' });
        expect(region).not.toContainElement(dock);
        expect(region.querySelector('.pb-safe')).toBeNull();
        // The dock follows the body in the page's column.
        expect(region.parentElement!.nextElementSibling).toBe(dock);
    });
});
