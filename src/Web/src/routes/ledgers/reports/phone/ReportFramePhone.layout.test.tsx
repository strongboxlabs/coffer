import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';

import { installFrameHarness, renderFrame } from './frameTestKit';

/**
 * The frame's layout on a phone (ADR-0135, "Report controls and saved reports"): the Settings and Filter boxes, the chips' faces and targets,
 * the gap above the body, and the full-name line under a title bar that cuts a long name. Assertions on the
 * classes that draw them, as the frame's other tests assert the 44px targets. The server mocked at fetch;
 * every name is invented.
 */

installFrameHarness();

const AGGREGATION = 'measure=Spending&groupBy=Category&bucket=Month&dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true';
const LONG_NAME = 'Household cash flow, all accounts and currencies';

describe('the Settings and Filter boxes', () => {
    it('hold the label at the left and the caret at the right edge, in regular weight', async () => {
        renderFrame({ search: AGGREGATION });
        await screen.findByRole('heading', { level: 1 });

        for (const name of [/^Settings/, /^Filter/]) {
            const box = screen.getByRole('button', { name });
            expect(box).toHaveClass('justify-between', 'font-normal');
            expect(box).not.toHaveClass('justify-center');
            expect(box.querySelector('[aria-hidden]')).toHaveTextContent('▾');
        }
    });

    it('sit 12px above the report body, so the body\'s first card starts 12px under them', async () => {
        renderFrame({ search: AGGREGATION });
        await screen.findByRole('heading', { level: 1 });

        const header = screen.getByRole('button', { name: /^Settings/ }).parentElement!.parentElement!;
        expect(header).toHaveClass('pb-3');
        expect(header).not.toHaveClass('pb-6');
    });
});

describe('a frame with no controls row', () => {
    it('draws no Settings or Filter row and closes 6px under its settings line, where a frame with the row closes 12px under it', async () => {
        renderFrame({ kind: 'loan-schedule', search: 'kind=loan-schedule', withSettings: false });
        await screen.findByRole('heading', { level: 1 });

        expect(screen.queryByRole('button', { name: /^Settings/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Filter/ })).not.toBeInTheDocument();
        // The frame's column is the body's previous sibling; the report's body follows it directly.
        const column = screen.getByText('Body A').previousElementSibling!;
        expect(column).toHaveClass('pb-1.5');
        expect(column).not.toHaveClass('pb-3');
        // No empty row is left in the column to count a gap (the status line is out of the flow).
        expect(column.querySelector('.hidden')).toBeNull();
    });
});

describe('the filter chips', () => {
    it('keep the 28px face inside a 44px target, with Clear all a muted, unwrapped 44px target', async () => {
        renderFrame({ search: `${AGGREGATION}&text=rent` });
        await screen.findByRole('heading', { level: 1 });

        const chip = screen.getByTitle('Remove filter');
        expect(chip).toHaveClass('min-h-control-44px');
        expect(chip.firstElementChild).toHaveClass('h-control-28px');
        const clear = screen.getByRole('button', { name: 'Clear all' });
        expect(clear).toHaveClass('min-h-control-44px', 'whitespace-nowrap', 'text-text-muted');
        expect(clear).not.toHaveClass('text-accent');
    });
});

describe('the full name under the bar', () => {
    const cut = (on: boolean) => {
        vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(on ? 300 : 100);
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(100);
    };

    it('is drawn, whole, when the bar cuts the name', async () => {
        cut(true);
        renderFrame({ search: `${AGGREGATION}&name=${encodeURIComponent(LONG_NAME)}` });
        await screen.findByRole('heading', { level: 1, name: LONG_NAME });

        const line = document.querySelector('[data-full-title]');
        expect(line).toHaveTextContent(LONG_NAME);
        // The bar's heading already says it to a screen reader.
        expect(line).toHaveAttribute('aria-hidden', 'true');
    });

    it('is not drawn when the bar shows the name whole', async () => {
        cut(false);
        renderFrame({ search: `${AGGREGATION}&name=${encodeURIComponent(LONG_NAME)}` });
        await screen.findByRole('heading', { level: 1, name: LONG_NAME });

        expect(document.querySelector('[data-full-title]')).toBeNull();
    });
});
