import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import { Checkbox } from './Checkbox';
import { CheckList, type CheckListOption } from './CheckList';

// The shared multi-select: search narrows, Select all and Clear act on the rows shown,
// the list stays open while rows are ticked, a long list is windowed, and the keyboard
// moves between rows. Every name is invented.

const thing = (n: number, over: Partial<CheckListOption> = {}): CheckListOption => ({
    id: `id-${n}`, label: `Thing ${String(n).padStart(4, '0')}`, ...over,
});
const many = (count: number, make: (n: number) => Partial<CheckListOption> = () => ({})): CheckListOption[] =>
    Array.from({ length: count }, (_, i) => thing(i + 1, make(i + 1)));

function Harness({ options, initial = [], onSelected, withExtra = false, onEscape }: {
    options: readonly CheckListOption[];
    initial?: string[];
    onSelected?: (ids: string[]) => void;
    withExtra?: boolean;
    onEscape?: () => void;
}) {
    const [selected, setSelected] = useState(initial);
    return (
        <div onKeyDown={(e) => { if (e.key === 'Escape') onEscape?.(); }}>
            <CheckList
                label="Things"
                options={options}
                selected={selected}
                onChange={(ids) => { setSelected(ids); onSelected?.(ids); }}
                extra={withExtra ? <Checkbox label="Show extras" /> : undefined}
            />
        </div>
    );
}

const search = () => screen.getByRole('searchbox', { name: 'Search things' });
const group = () => screen.getByRole('group', { name: 'Things' });
const boxes = () => within(group()).queryAllByRole('checkbox');
const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)![0] as string[];

describe('CheckList', () => {
    it('is a search box until pressed, and then offers the buttons and the rows', async () => {
        const user = userEvent.setup();
        render(<Harness options={many(3)} />);

        expect(boxes()).toHaveLength(0);
        expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();
        await user.click(search());

        expect(boxes().map((c) => c.getAttribute('aria-label'))).toEqual(['Thing 0001', 'Thing 0002', 'Thing 0003']);
        expect(screen.getByRole('button', { name: 'Select all' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Clear' })).toBeEnabled();
        expect(screen.getByRole('status')).toHaveTextContent('3 shown');
    });

    it('stays open while rows are ticked, and says which are ticked', async () => {
        const onSelected = vi.fn();
        const user = userEvent.setup();
        render(<Harness options={many(5)} onSelected={onSelected} />);

        await user.click(search());
        await user.click(screen.getByRole('checkbox', { name: 'Thing 0002' }));
        await user.click(screen.getByRole('checkbox', { name: 'Thing 0004' }));

        expect(boxes()).toHaveLength(5);
        expect(last(onSelected)).toEqual(['id-2', 'id-4']);
        expect(screen.getByRole('checkbox', { name: 'Thing 0002' })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Thing 0003' })).not.toBeChecked();
        await user.click(screen.getByRole('checkbox', { name: 'Thing 0002' }));
        expect(last(onSelected)).toEqual(['id-4']);
    });

    it('narrows the rows by what is typed, by label or by search text', async () => {
        const user = userEvent.setup();
        const options = [thing(1), thing(2, { label: 'Other', searchText: 'TKR2' }), thing(3, { label: 'Another' })];
        render(<Harness options={options} />);

        await user.type(search(), 'thing');
        expect(boxes().map((c) => c.getAttribute('aria-label'))).toEqual(['Thing 0001']);
        await user.clear(search());
        await user.type(search(), 'tkr2');
        expect(boxes().map((c) => c.getAttribute('aria-label'))).toEqual(['Other']);
        await user.clear(search());
        await user.type(search(), 'zzz');
        expect(boxes()).toHaveLength(0);
        expect(screen.getByText('No matches')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Select all' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    });

    it('Select all ticks the rows shown and no others, and leaves ticked ones the search hides', async () => {
        const onSelected = vi.fn();
        const user = userEvent.setup();
        const options = [
            thing(1, { label: 'Beta One' }), thing(2, { label: 'Alpha One' }), thing(3, { label: 'Beta Two' }),
            thing(4, { label: 'Alpha Two' }),
        ];
        render(<Harness options={options} initial={['id-2']} onSelected={onSelected} />);

        await user.type(search(), 'beta');
        await user.click(screen.getByRole('button', { name: 'Select all' }));

        expect(last(onSelected)).toEqual(['id-2', 'id-1', 'id-3']);
        // The shown rows are ticked; the one the search hides is untouched.
        expect(boxes().every((c) => (c as HTMLInputElement).checked)).toBe(true);
        await user.clear(search());
        expect(screen.getByRole('checkbox', { name: 'Alpha One' })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Alpha Two' })).not.toBeChecked();
    });

    it('Clear unticks the rows shown and leaves the rest ticked', async () => {
        const onSelected = vi.fn();
        const user = userEvent.setup();
        const options = [thing(1, { label: 'Beta One' }), thing(2, { label: 'Alpha One' }), thing(3, { label: 'Beta Two' })];
        render(<Harness options={options} initial={['id-1', 'id-2', 'id-3']} onSelected={onSelected} />);

        await user.type(search(), 'beta');
        await user.click(screen.getByRole('button', { name: 'Clear' }));
        expect(last(onSelected)).toEqual(['id-2']);

        // With nothing typed every row is shown, so Clear unticks them all.
        await user.clear(search());
        await user.click(screen.getByRole('button', { name: 'Clear' }));
        expect(last(onSelected)).toEqual([]);
    });

    it('Select all keeps an id no row offers', async () => {
        const onSelected = vi.fn();
        const user = userEvent.setup();
        render(<Harness options={many(2)} initial={['gone-1']} onSelected={onSelected} />);

        await user.click(search());
        await user.click(screen.getByRole('button', { name: 'Select all' }));

        expect(last(onSelected)).toEqual(['gone-1', 'id-1', 'id-2']);
    });

    it('lists thousands of rows with only a screenful rendered, and Select all ticks every one of them', async () => {
        const onSelected = vi.fn();
        const user = userEvent.setup();
        render(<Harness options={many(3000)} onSelected={onSelected} />);

        await user.click(search());
        expect(screen.getByRole('status')).toHaveTextContent('3,000 shown');
        expect(boxes().length).toBeGreaterThan(0);
        expect(boxes().length).toBeLessThan(40);

        await user.click(screen.getByRole('button', { name: 'Select all' }));
        expect(last(onSelected)).toHaveLength(3000);
        expect(new Set(last(onSelected)).size).toBe(3000);
    });

    it('puts a heading over each group and a detail at the end of a row', async () => {
        const user = userEvent.setup();
        const options = [
            thing(1, { group: 'Bank', detail: 'Closed' }), thing(2, { group: 'Bank' }), thing(3, { group: 'Investment' }),
        ];
        render(<Harness options={options} />);

        await user.click(search());

        const items = within(group()).getAllByRole('listitem').map((li) => li.textContent);
        expect(items).toEqual(['Bank', 'Thing 0001Closed', 'Thing 0002', 'Investment', 'Thing 0003']);
        expect(screen.getByRole('checkbox', { name: 'Thing 0001' })).toHaveAccessibleDescription('Closed');
    });

    it('shows a control of the host\'s in its slot while open', async () => {
        const user = userEvent.setup();
        render(<Harness options={many(2)} withExtra />);

        expect(screen.queryByRole('checkbox', { name: 'Show extras' })).toBeNull();
        await user.click(search());
        await user.click(screen.getByRole('checkbox', { name: 'Show extras' }));

        // Pressing it is inside the list: it stays open.
        expect(screen.getByRole('checkbox', { name: 'Show extras' })).toBeChecked();
        expect(boxes()).toHaveLength(3);
    });

    it('has one row as its tab stop', async () => {
        const user = userEvent.setup();
        render(<Harness options={many(4)} />);

        await user.click(search());

        expect(screen.getAllByRole('checkbox').filter((c) => c.tabIndex === 0).map((c) => c.getAttribute('aria-label')))
            .toEqual(['Thing 0001']);
    });

    describe('from the keyboard', () => {
        it('moves down the rows with the arrows, ticks with Space, and goes back to the search from the first', async () => {
            const onSelected = vi.fn();
            const user = userEvent.setup();
            render(<Harness options={many(4)} onSelected={onSelected} />);

            await user.click(search());
            await user.keyboard('{ArrowDown}');
            expect(screen.getByRole('checkbox', { name: 'Thing 0001' })).toHaveFocus();
            await user.keyboard('{ArrowDown}{ArrowDown} ');
            expect(screen.getByRole('checkbox', { name: 'Thing 0003' })).toHaveFocus();
            expect(last(onSelected)).toEqual(['id-3']);
            // The list stays open, and the row keeps focus after the tick.
            expect(screen.getByRole('checkbox', { name: 'Thing 0003' })).toHaveFocus();

            await user.keyboard('{ArrowUp}{ArrowUp}');
            expect(screen.getByRole('checkbox', { name: 'Thing 0001' })).toHaveFocus();
            await user.keyboard('{ArrowUp}');
            expect(search()).toHaveFocus();
        });

        it('opens a closed list on ArrowDown and lands on its first row', async () => {
            const user = userEvent.setup();
            render(<Harness options={many(3)} />);

            await user.tab();
            expect(search()).toHaveFocus();
            expect(boxes()).toHaveLength(0);
            await user.keyboard('{ArrowDown}');

            expect(screen.getByRole('checkbox', { name: 'Thing 0001' })).toHaveFocus();
        });

        it('goes to the last row on End, scrolled into the window, and back on Home', async () => {
            const user = userEvent.setup();
            render(<Harness options={many(3000)} />);

            await user.click(search());
            await user.keyboard('{ArrowDown}{End}');
            expect(screen.getByRole('checkbox', { name: 'Thing 3000' })).toHaveFocus();
            expect(screen.queryByRole('checkbox', { name: 'Thing 0001' })).toBeNull();

            await user.keyboard('{Home}');
            expect(screen.getByRole('checkbox', { name: 'Thing 0001' })).toHaveFocus();
        });

        it('closes only the list on Esc, and lets the next Esc through', async () => {
            const onEscape = vi.fn();
            const user = userEvent.setup();
            render(<Harness options={many(3)} onEscape={onEscape} />);

            await user.click(search());
            await user.keyboard('{ArrowDown}{Escape}');

            expect(boxes()).toHaveLength(0);
            expect(onEscape).not.toHaveBeenCalled();
            expect(search()).toHaveFocus();
            await user.keyboard('{Escape}');
            expect(onEscape).toHaveBeenCalledTimes(1);
        });

        it('closes when focus moves to another control, and keeps ticks', async () => {
            const user = userEvent.setup();
            render(<><Harness options={many(3)} /><button type="button">Elsewhere</button></>);

            await user.click(search());
            await user.click(screen.getByRole('checkbox', { name: 'Thing 0002' }));
            await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
            expect(boxes()).toHaveLength(0);

            await user.click(search());
            expect(screen.getByRole('checkbox', { name: 'Thing 0002' })).toBeChecked();
        });
    });
});
