import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ChartSelectionLine } from './ChartSelectionLine';

/** The line under a chart that says what a tapped bar is, and opens its transactions. */

describe('ChartSelectionLine', () => {
    it('says the selection in a polite live region and opens its transactions from a 44px button', async () => {
        const onShow = vi.fn();
        render(<ChartSelectionLine text="Group 1 · Jan 2026 · 12.34" onShowTransactions={onShow} />);

        expect(screen.getByText('Group 1 · Jan 2026 · 12.34')).toHaveAttribute('aria-live', 'polite');
        const button = screen.getByRole('button', { name: 'Show transactions →' });
        expect(button.className).toContain('min-h-control-44px');
        await userEvent.click(button);
        expect(onShow).toHaveBeenCalledTimes(1);
    });

    it('draws the selection as one 13px line cut with an ellipsis, the button under it', () => {
        const text = 'Group 1 · Jan 2026 · 12.34';
        render(<ChartSelectionLine text={text} onShowTransactions={() => undefined} />);

        const line = screen.getByText(text);
        expect(line).toHaveClass('text-[0.8125rem]', 'truncate', 'whitespace-nowrap');
        expect(line).toHaveAttribute('title', text);
        expect(line.className).not.toContain('text-sm');
        const button = screen.getByRole('button', { name: 'Show transactions →' });
        expect(line.parentElement).toBe(button.parentElement);
        expect(line.parentElement).toHaveClass('flex-col', 'border-y', 'border-border');
        expect(line.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});
