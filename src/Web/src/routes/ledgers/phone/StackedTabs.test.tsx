import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { StackedTabs, type StackedTab } from './StackedTabs';

// The stacked tab control: the label over its count in one 56px bar, one drawing at every width.
// jsdom cannot measure, so the width at 360px is a preview-step measurement and these tests hold
// the classes that produce it. Synthetic counts only.

const STRUCTURE = (a: number | string, c: number | string, t: number | string): StackedTab[] => [
    { id: 'accounts', label: 'Accounts', count: a },
    { id: 'categories', label: 'Categories', count: c },
    { id: 'tags', label: 'Tags', count: t },
];

const SECURITY = (txns: number | string, prices: number | string): StackedTab[] => [
    { id: 'holdings', label: 'Holdings' },
    { id: 'transactions', label: 'Transactions', count: txns },
    { id: 'prices', label: 'Prices', count: prices },
];

function mount(tabs: StackedTab[], value = tabs[0]!.id, onChange = vi.fn()) {
    render(<StackedTabs label="Views" tabs={tabs} value={value} onChange={onChange} />);
    return onChange;
}

describe('StackedTabs', () => {
    it('is a tablist named for the page, one tab per entry, the chosen one selected', () => {
        mount(STRUCTURE(12, 123, 45), 'categories');

        expect(screen.getByRole('tablist', { name: 'Views' })).toBeInTheDocument();
        expect(screen.getAllByRole('tab').map((t) => t.getAttribute('aria-selected')))
            .toEqual(['false', 'true', 'false']);
        expect(screen.getByRole('tab', { name: /^Categories\s*123$/ })).toHaveAttribute('aria-selected', 'true');
    });

    it('prints a count under its label in the desktop count face, the label at 16px medium', () => {
        mount(STRUCTURE(12, 123, 45));

        const tab = screen.getByRole('tab', { name: /^Categories\s*123$/ });
        const [label, count] = Array.from(tab.children);
        expect(label).toHaveTextContent('Categories');
        expect(label).toHaveClass('text-base', 'font-medium');
        expect(count).toHaveTextContent('123');
        // The desktop's `ViewTab` count face: mono, tabular, the muted token with no opacity.
        expect(count).toHaveClass('font-mono', 'tabular-nums', 'text-text-muted', 'text-[0.8125rem]');
        expect(count!.className).not.toMatch(/opacity|\/\d/);
        // Under, not beside: the tab stacks its two lines.
        expect(tab).toHaveClass('flex-col');
    });

    it('draws an unselected tab muted, as the desktop\'s tab does, and the chosen one in the accent', () => {
        mount(STRUCTURE(12, 123, 45), 'categories');

        const chosen = screen.getByRole('tab', { name: /^Categories\s*123$/ });
        expect(chosen).toHaveClass('bg-accent-soft', 'text-accent-soft-text');
        expect(chosen).not.toHaveClass('text-text-muted');
        for (const name of [/^Accounts\s*12$/, /^Tags\s*45$/]) {
            const other = screen.getByRole('tab', { name });
            expect(other).toHaveClass('bg-surface', 'text-text-muted', 'hover:text-text');
            expect(other).not.toHaveClass('text-text');
        }
    });

    it('draws a tab with no count as its label alone, centred in the same 56px', () => {
        mount(SECURITY(1234, 2500));

        const holdings = screen.getByRole('tab', { name: 'Holdings' });
        expect(holdings.children).toHaveLength(1);
        expect(holdings).toHaveClass('min-h-fixed-56px', 'items-center', 'justify-center', 'text-center');
        // The tab beside it is the same height, with its count.
        expect(screen.getByRole('tab', { name: /^Transactions\s*1234$/ })).toHaveClass('min-h-fixed-56px');
    });

    it.each([
        ['Structure with Accounts 12, Categories 123, Tags 45', STRUCTURE(12, 123, 45)],
        ['Structure with five-digit counts', STRUCTURE(12345, 12345, 12345)],
        ['a security with 24 and 1,234', SECURITY(24, '1,234')],
        ['a security with 1,234 and 2,500', SECURITY('1,234', '2,500')],
    ])('holds one drawing for %s: nowrap text, no tab narrower than its text, no wrap override', (_, tabs) => {
        mount(tabs);

        const bar = screen.getByRole('tablist');
        expect(bar).toHaveClass('w-full', 'min-w-0');
        for (const tab of screen.getAllByRole('tab')) {
            expect(tab).toHaveClass('flex-1', 'min-h-fixed-56px');
            // A tab is never squeezed below its text: a long count widens it and the others give way.
            expect(tab).not.toHaveClass('min-w-0');
            for (const line of Array.from(tab.children)) {
                expect(line).toHaveClass('whitespace-nowrap');
                expect(line).not.toHaveClass('whitespace-normal');
                expect(line).not.toHaveClass('truncate');
            }
        }
        // No width-dependent class anywhere: the control is the same at every phone width.
        expect(bar.outerHTML).not.toMatch(/(?:^|[\s"])(?:sm|md|lg|xl|min|max|@[a-z0-9/-]+):/);
    });

    it('takes the count as the caller gives it: a node, a string, or a number as it is', () => {
        mount([
            { id: 'a', label: 'One', count: 1234 },
            { id: 'b', label: 'Two', count: '1,234' },
            { id: 'c', label: 'Three', count: <b>7</b> },
        ]);

        expect(screen.getByRole('tab', { name: /^One\s*1234$/ })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /^Two\s*1,234$/ })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /^Three\s*7$/ })).toBeInTheDocument();
    });

    it('marks the chosen tab with the soft accent and rules the tabs apart', () => {
        mount(STRUCTURE(1, 2, 3), 'tags');

        const [accounts, , tags] = screen.getAllByRole('tab');
        expect(tags).toHaveClass('bg-accent-soft', 'text-accent-soft-text');
        expect(accounts).toHaveClass('bg-surface');
        expect(accounts).not.toHaveClass('border-l');
        expect(tags).toHaveClass('border-l');
        // A focus ring inside its own segment, as every tab strip has one.
        expect(tags).toHaveClass('focus-visible:ring-2', 'focus-visible:ring-inset');
    });

    it('hands the tapped tab\'s id to onChange, and nothing for the chosen one', async () => {
        const onChange = mount(STRUCTURE(1, 2, 3), 'accounts');

        await userEvent.click(screen.getByRole('tab', { name: /^Tags\s*3$/ }));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenLastCalledWith('tags');

        await userEvent.click(screen.getByRole('tab', { name: /^Accounts\s*1$/ }));
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('follows the value it is given and holds no choice of its own', async () => {
        const onChange = vi.fn();
        const { rerender } = render(<StackedTabs label="Views" tabs={STRUCTURE(1, 2, 3)} value="accounts" onChange={onChange} />);

        await userEvent.click(screen.getByRole('tab', { name: /^Categories\s*2$/ }));
        // The caller has not moved the route: the chosen tab is still the one it said.
        expect(screen.getByRole('tab', { name: /^Accounts\s*1$/ })).toHaveAttribute('aria-selected', 'true');

        rerender(<StackedTabs label="Views" tabs={STRUCTURE(1, 2, 3)} value="categories" onChange={onChange} />);
        expect(screen.getByRole('tab', { name: /^Categories\s*2$/ })).toHaveAttribute('aria-selected', 'true');
    });
});
