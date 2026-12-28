import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { SegmentedControl, type SegmentedOption } from './SegmentedControl';

type V = 'a' | 'b';
const OPTIONS: readonly SegmentedOption<V>[] = [
    { value: 'a', label: 'Alpha' },
    { value: 'b', label: 'Beta', hint: '⌥2' },
];

describe('SegmentedControl', () => {
    it('is a named group of toggle buttons, the chosen one pressed', () => {
        render(<SegmentedControl label="View" options={OPTIONS} value="a" onChange={vi.fn()} />);
        expect(screen.getByRole('group', { name: 'View' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: /Beta/ })).toHaveAttribute('aria-pressed', 'false');
    });

    it('shows a focus ring on every segment', () => {
        render(<SegmentedControl label="View" options={OPTIONS} value="a" onChange={vi.fn()} />);
        for (const b of screen.getAllByRole('button')) {
            expect(b.className).toContain('focus-visible:ring-2');
        }
    });

    it('takes the touch size on a phone: 44px segments sharing the row', () => {
        render(<SegmentedControl label="View" size="touch" options={OPTIONS} value="a" onChange={vi.fn()} />);

        for (const b of screen.getAllByRole('button')) {
            expect(b).toHaveClass('h-control-44px', 'flex-1');
        }
    });

    it('colours the touch segments as the toolbar sizes: the chosen one the soft accent, the others muted', () => {
        const { unmount } = render(<SegmentedControl label="View" options={OPTIONS} value="a" onChange={vi.fn()} />);
        const desktop = screen.getByRole('button', { name: 'Alpha' });
        const desktopChosen = ['bg-accent-soft', 'text-accent-soft-text'].filter((c) => desktop.classList.contains(c));
        unmount();
        render(<SegmentedControl label="View" size="touch" options={OPTIONS} value="a" onChange={vi.fn()} />);

        const chosen = screen.getByRole('button', { name: 'Alpha' });
        expect(desktopChosen).toEqual(['bg-accent-soft', 'text-accent-soft-text']);
        expect(chosen).toHaveClass('bg-accent-soft', 'text-accent-soft-text', 'font-medium');
        expect(chosen).not.toHaveClass('bg-accent');
        expect(chosen).not.toHaveClass('text-text-inverse');
        expect(chosen).not.toHaveClass('font-semibold');
        const other = screen.getByRole('button', { name: /Beta/ });
        expect(other).toHaveClass('text-text-muted', 'bg-surface');
        expect(other).not.toHaveClass('text-text');
        expect(other).not.toHaveClass('bg-accent-soft');
    });

    it('draws the touch segments as one bar: no gap or padding, a rule between, corners clipped', () => {
        render(<SegmentedControl label="View" size="touch" options={OPTIONS} value="a" onChange={vi.fn()} />);

        const group = screen.getByRole('group', { name: 'View' });
        expect(group).toHaveClass('overflow-hidden');
        expect(group).not.toHaveClass('gap-0.5');
        expect(group).not.toHaveClass('p-0.5');
        expect(screen.getByRole('button', { name: 'Alpha' })).not.toHaveClass('border-l');
        expect(screen.getByRole('button', { name: /Beta/ })).toHaveClass('border-l', 'border-border');
    });

    it('draws the touch focus ring inside its segment, so the bar\'s clipped frame and the next segment cannot hide it', () => {
        render(<SegmentedControl label="View" size="touch" options={OPTIONS} value="a" onChange={vi.fn()} />);

        for (const b of screen.getAllByRole('button')) {
            expect(b).toHaveClass('focus-visible:ring-2', 'focus-visible:ring-inset', 'focus-visible:ring-offset-0', 'rounded-none');
            expect(b).not.toHaveClass('rounded');
            expect(b).not.toHaveClass('focus-visible:ring-offset-1');
        }
    });

    it('rings every touch segment in the accent, inside it', () => {
        render(<SegmentedControl label="View" size="touch" options={OPTIONS} value="a" onChange={vi.fn()} />);

        for (const b of screen.getAllByRole('button')) {
            expect(b).toHaveClass('focus-visible:ring-accent', 'focus-visible:ring-inset');
            expect(b).not.toHaveClass('focus-visible:ring-text-inverse');
        }
    });

    it('keeps the outside ring and the rounded corners on the toolbar sizes', () => {
        for (const size of ['sm', 'md'] as const) {
            const { unmount } = render(<SegmentedControl label="View" size={size} options={OPTIONS} value="a" onChange={vi.fn()} />);

            for (const b of screen.getAllByRole('button')) {
                expect(b).toHaveClass('rounded', 'focus-visible:ring-accent', 'focus-visible:ring-offset-1');
                expect(b).not.toHaveClass('focus-visible:ring-inset');
                expect(b).not.toHaveClass('rounded-none');
            }
            unmount();
        }
    });

    it('keeps the soft fill and the gap on the toolbar sizes', () => {
        for (const size of ['sm', 'md'] as const) {
            const { unmount } = render(<SegmentedControl label="View" size={size} options={OPTIONS} value="a" onChange={vi.fn()} />);

            expect(screen.getByRole('button', { name: 'Alpha' })).toHaveClass('bg-accent-soft', 'text-accent-soft-text');
            expect(screen.getByRole('group', { name: 'View' })).toHaveClass('gap-0.5', 'p-0.5');
            unmount();
        }
    });

    it('chooses on click and on the keyboard', async () => {
        const onChange = vi.fn();
        render(<SegmentedControl label="View" options={OPTIONS} value="a" onChange={onChange} />);
        await userEvent.click(screen.getByRole('button', { name: /Beta/ }));
        expect(onChange).toHaveBeenLastCalledWith('b');

        screen.getByRole('button', { name: 'Alpha' }).focus();
        await userEvent.keyboard('{Enter}');
        expect(onChange).toHaveBeenLastCalledWith('a');
    });

    it('with keepFocus, a press chooses once and leaves focus in the input', () => {
        const onChange = vi.fn();
        render(
            <>
                <input aria-label="Search" />
                <SegmentedControl label="Show" options={OPTIONS} value="a" onChange={onChange} keepFocus />
            </>,
        );
        const input = screen.getByRole('textbox', { name: 'Search' });
        input.focus();
        const beta = screen.getByRole('button', { name: /Beta/ });

        expect(fireEvent.mouseDown(beta)).toBe(false); // default prevented: no focus move
        fireEvent.click(beta, { detail: 1 });
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith('b');
        expect(document.activeElement).toBe(input);
    });

    // ADR-0023 §L: a choice whose request is in flight keeps focus and
    // refuses to be made, from a press, Enter or Space.
    it('refuses every choice while pending, and keeps focus on the option', async () => {
        const onChange = vi.fn();
        render(<SegmentedControl label="Columns" options={OPTIONS} value="a" onChange={onChange} pending />);
        const beta = screen.getByRole('button', { name: /Beta/ });
        expect(beta).toHaveAttribute('aria-busy', 'true');
        expect(beta).toHaveAttribute('aria-disabled', 'true');
        expect(beta).not.toBeDisabled();
        await userEvent.click(beta);
        beta.focus();
        await userEvent.keyboard('{Enter} ');
        expect(onChange).not.toHaveBeenCalled();
        expect(beta).toHaveFocus();
    });

    it('refuses the press that chooses with keepFocus while pending', () => {
        const onChange = vi.fn();
        render(<SegmentedControl label="Show" options={OPTIONS} value="a" onChange={onChange} keepFocus pending />);
        const beta = screen.getByRole('button', { name: /Beta/ });
        expect(fireEvent.mouseDown(beta)).toBe(false);
        fireEvent.click(beta, { detail: 0 });
        expect(onChange).not.toHaveBeenCalled();
    });
});
