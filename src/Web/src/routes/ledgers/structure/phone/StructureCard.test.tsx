import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { StructureBadge } from '../StructureRow';
import { StructureCard } from './StructureCard';

// One Structure row on a phone (ADR-0135 D5): two lines, 64px at the least, the tap opens the row,
// a 44px kebab opens the actions sheet, and no context menu is ever attached. Synthetic names only.

const items = (run: () => void = () => {}) => [
    { id: 'open', label: 'Open register', onSelect: run },
    { id: 'edit', label: 'Edit…', onSelect: () => {} },
];

describe('StructureCard: the two lines', () => {
    it('is 64px at the least and draws the name, badges, figure, secondary text and pill', () => {
        render(
            <StructureCard
                title="Account A"
                badges={<StructureBadge>Inactive</StructureBadge>}
                figure="$12.34"
                secondary="Bank A · USD"
                pill="3 to review"
                onOpen={() => {}}
            />,
        );
        const open = screen.getByRole('button', { name: 'Account A' });
        const card = open.closest('.border') as HTMLElement;

        expect(card.className).toContain('min-h-fixed-64px');
        expect(within(card).getByText('Inactive')).toBeInTheDocument();
        expect(within(card).getByText('$12.34')).toBeInTheDocument();
        expect(within(card).getByText('Bank A · USD').className).toContain('truncate');
        expect(within(card).getByText('3 to review')).toBeInTheDocument();
    });

    it('cuts a long name with an ellipsis and never the figure beside it', () => {
        const long = 'A very long account name that cannot fit beside its balance on a 360px phone';
        render(<StructureCard title={long} figure="$1,234,567.89" secondary="Bank A · USD" onOpen={() => {}} />);

        const name = screen.getByRole('button', { name: long });
        expect(name.className).toContain('min-w-0');
        expect(name.className).toContain('truncate');
        const figure = screen.getByText('$1,234,567.89');
        expect(figure.className).toContain('shrink-0');
        expect(figure.className).toContain('whitespace-nowrap');
    });

    it('sets the secondary line at the 13px note size, muted', () => {
        render(<StructureCard title="Account A" secondary="Bank A · USD" onOpen={() => {}} />);

        const line = screen.getByText('Bank A · USD').parentElement!;
        expect(line.className).toContain('text-[0.8125rem]');
        expect(line.className).toContain('text-text-muted');
    });

    it('draws no second line, and no figure, when it has none of them', () => {
        render(<StructureCard title="Account A" onOpen={() => {}} />);

        const card = screen.getByRole('button', { name: 'Account A' }).closest('.border') as HTMLElement;
        expect(card.querySelectorAll('.text-text-muted')).toHaveLength(0);
    });

    it('strikes an inactive name through and mutes it', () => {
        render(<StructureCard title="Account A" inactive onOpen={() => {}} />);

        const name = screen.getByRole('button', { name: 'Account A' });
        expect(name.className).toContain('line-through');
        expect(name.className).toContain('text-text-subtle');
    });

    it('steps a tree row in by its depth', () => {
        render(<StructureCard title="Account A" indent={2} onOpen={() => {}} />);

        const card = screen.getByRole('button', { name: 'Account A' }).closest('.border') as HTMLElement;
        expect(card.style.marginLeft).toBe('1.5rem');
    });
});

describe('StructureCard: a tap opens the row', () => {
    it('calls onOpen once on a tap of the name, and the target covers the whole card', async () => {
        const onOpen = vi.fn();
        render(<StructureCard title="Account A" figure="$12.34" onOpen={onOpen} />);
        const open = screen.getByRole('button', { name: 'Account A' });

        expect(open.className).toContain('after:absolute');
        expect(open.className).toContain('after:inset-0');
        await userEvent.click(open);
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('is plain text with no open target when it is given no onOpen', () => {
        render(<StructureCard title="Account A" />);

        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.getByText('Account A')).toBeInTheDocument();
    });
});

describe('StructureCard: the kebab and its sheet', () => {
    it('draws a 44px kebab named for the row, beside the open target and not inside it', () => {
        render(<StructureCard title="Account A" onOpen={() => {}} menuItems={items()} />);
        const kebab = screen.getByRole('button', { name: 'Actions for Account A' });

        expect(kebab.className).toContain('size-control-44px');
        expect(kebab.parentElement!.contains(screen.getByRole('button', { name: 'Account A' }))).toBe(true);
        expect(kebab.querySelector('button')).toBeNull();
        expect(screen.getByRole('button', { name: 'Account A' }).contains(kebab)).toBe(false);
    });

    it('opens the items in a sheet titled with the name, and runs the item after the sheet closes', async () => {
        const run = vi.fn();
        render(<StructureCard title="Account A" onOpen={() => {}} menuItems={items(run)} />);
        await userEvent.click(screen.getByRole('button', { name: 'Actions for Account A' }));
        const sheet = await screen.findByRole('dialog', { name: 'Account A' });

        expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(
            expect.arrayContaining(['Open register', 'Edit…']),
        );
        await userEvent.click(within(sheet).getByRole('button', { name: 'Open register' }));

        expect(run).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog', { name: 'Account A' })).toBeNull();
    });

    it('does not open the row when the kebab is tapped', async () => {
        const onOpen = vi.fn();
        render(<StructureCard title="Account A" onOpen={onOpen} menuItems={items()} />);
        await userEvent.click(screen.getByRole('button', { name: 'Actions for Account A' }));

        expect(onOpen).not.toHaveBeenCalled();
    });

    it.each([
        ['no items', undefined],
        ['an empty list of items', []],
    ])('has no kebab for %s', (_what, menuItems) => {
        render(<StructureCard title="Account A" onOpen={() => {}} menuItems={menuItems} />);

        // Anchored on the settled card: its open target is drawn.
        expect(screen.getByRole('button', { name: 'Account A' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    });

    it('attaches no context menu: a right-click or long press opens nothing', () => {
        render(<StructureCard title="Account A" onOpen={() => {}} menuItems={items()} />);
        const card = screen.getByRole('button', { name: 'Account A' }).closest('.border') as HTMLElement;
        const proceeded = fireEvent.contextMenu(card);

        // The event was not cancelled (a handler would have called preventDefault), and nothing opened.
        expect(proceeded).toBe(true);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('menu')).toBeNull();
    });
});
