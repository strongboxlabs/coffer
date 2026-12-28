import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import { TableFilterSheet } from './TableFilterSheet';
import {
    NO_TABLE_FILTER,
    tableFilterCount,
    type TableFilterList,
    type TableFilterSingle,
    type TableFilterValue,
} from './tableFilterModel';

// The staged table filter: a draft that Done applies once and every other way out discards.
// No money is written here (a filter is a read), so the cases hold the draft's own rules.
// Synthetic names only.

const ACCOUNTS: TableFilterList = {
    id: 'accounts',
    title: 'Accounts',
    rows: [
        { id: 'a1', label: 'Checking A' },
        { id: 'a2', label: 'Savings A' },
        { id: 'a3', label: 'Card B', detail: 'Closed' },
    ],
};

const CATEGORIES: TableFilterList = {
    id: 'categories',
    title: 'Categories',
    caption: 'Categories · includes subcategories',
    rows: [
        { id: 'c1', label: 'Food/Dining', group: 'Expense' },
        { id: 'c2', label: 'Food/Groceries', group: 'Expense' },
    ],
};

const ACCOUNT: TableFilterSingle = {
    id: 'account',
    title: 'Account',
    allLabel: 'All accounts',
    rows: [
        { id: 'a1', label: 'Checking A' },
        { id: 'a2', label: 'Savings A' },
    ],
};

type Props = Partial<Parameters<typeof TableFilterSheet>[0]>;

function mount(props: Props = {}, value: TableFilterValue = NO_TABLE_FILTER) {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
        <TableFilterSheet
            value={value}
            onApply={onApply}
            onClose={onClose}
            lists={[ACCOUNTS, CATEGORIES]}
            {...props}
        />,
    );
    return { onApply, onClose };
}

const sheet = () => screen.getByRole('dialog', { name: /^Filter/ });
const lastApplied = (onApply: ReturnType<typeof vi.fn>) => onApply.mock.calls.at(-1)![0] as TableFilterValue;

describe('tableFilterCount', () => {
    it('counts a date range once, a list that holds a tick once, a single choice that is not "all" once', () => {
        expect(tableFilterCount(NO_TABLE_FILTER)).toBe(0);
        expect(tableFilterCount({ ...NO_TABLE_FILTER, dateFrom: '2026-01-01', dateTo: '2026-02-01' })).toBe(1);
        expect(tableFilterCount({ ...NO_TABLE_FILTER, dateTo: '2026-02-01' })).toBe(1);
        expect(tableFilterCount({ ...NO_TABLE_FILTER, lists: { a: ['x', 'y'], b: [] } })).toBe(1);
        expect(tableFilterCount({ ...NO_TABLE_FILTER, singles: { a: 'x', b: '' } })).toBe(1);
        expect(tableFilterCount({ ...NO_TABLE_FILTER, fields: { text: 'abc', min: '', max: '1' } })).toBe(2);
    });

    it('lets the caller count its own fields (Amount min and max are one dimension)', () => {
        const fields = { min: '1', max: '2' };
        expect(tableFilterCount({ ...NO_TABLE_FILTER, fields }, (f) => (f.min !== '' || f.max !== '' ? 1 : 0))).toBe(1);
    });
});

describe('TableFilterSheet first page', () => {
    it('is a tall sheet titled Filter with the date range, then each list as a caption over a picker row', () => {
        mount();

        const s = within(sheet());
        expect(s.getByText('Date from')).toBeInTheDocument();
        expect(s.getByText('Date to')).toBeInTheDocument();
        expect(s.getByRole('button', { name: 'Accounts' })).toBeInTheDocument();
        // A list's caption can say more than its title.
        expect(s.getByText('Categories · includes subcategories')).toBeInTheDocument();
        expect(s.getByRole('button', { name: 'Categories' })).toBeInTheDocument();
        // Nothing filters: no count in the title, no summary, nothing to clear.
        expect(sheet()).toHaveAccessibleName('Filter');
        expect(s.queryByText(/^\d+ filters?$/)).toBeNull();
        expect(s.getByRole('button', { name: 'Clear filters' })).toBeDisabled();
        expect(s.getByRole('button', { name: 'Done' })).toBeEnabled();
    });

    it('starts as the filter in force: pills for the ticked rows, the dates, the count in title and footer', () => {
        mount({}, { ...NO_TABLE_FILTER, dateFrom: '2026-01-01', lists: { accounts: ['a1', 'gone'], categories: [] } });

        const s = within(screen.getByRole('dialog', { name: 'Filter · 2' }));
        const pills = within(s.getByRole('list', { name: 'Accounts' }));
        expect(pills.getByText('Checking A')).toBeInTheDocument();
        // An id the list no longer holds is named as it is, not dropped.
        expect(pills.getByText('gone')).toBeInTheDocument();
        expect(s.getByLabelText('Date from')).toHaveValue('2026-01-01');
        expect(s.getByText('2 filters')).toBeInTheDocument();
    });

    it('says "1 filter" for one', () => {
        mount({}, { ...NO_TABLE_FILTER, lists: { accounts: ['a1'] } });

        expect(within(sheet()).getByText('1 filter')).toBeInTheDocument();
    });

    it('names a pill as the caller says and removes it from the draft only', async () => {
        const { onApply } = mount(
            { lists: [{ ...ACCOUNTS, pillName: (id) => `Name of ${id}` }] },
            { ...NO_TABLE_FILTER, lists: { accounts: ['a1', 'a2'] } },
        );
        const pills = within(screen.getByRole('list', { name: 'Accounts' }));

        expect(pills.getByText('Name of a1')).toBeInTheDocument();
        await userEvent.click(pills.getByRole('button', { name: 'Remove Name of a1' }));
        expect(pills.queryByText('Name of a1')).toBeNull();
        expect(pills.getByText('Name of a2')).toBeInTheDocument();
        expect(onApply).not.toHaveBeenCalled();

        await userEvent.click(within(sheet()).getByRole('button', { name: 'Done' }));
        expect(lastApplied(onApply).lists.accounts).toEqual(['a2']);
    });

    it('draws what the caller puts under a list\'s picker row', () => {
        mount({ lists: [{ ...ACCOUNTS, extra: <p>under the row</p> }] });

        expect(within(sheet()).getByText('under the row')).toBeInTheDocument();
    });
});

describe('TableFilterSheet staged draft', () => {
    it('applies nothing until Done, and then once, with every edit', async () => {
        const { onApply, onClose } = mount();
        const s = within(sheet());

        fireEvent.change(s.getByLabelText('Date from'), { target: { value: '2026-03-01' } });
        fireEvent.change(s.getByLabelText('Date to'), { target: { value: '2026-03-31' } });
        await userEvent.click(s.getByRole('button', { name: 'Accounts' }));
        const page = within(screen.getByRole('dialog', { name: 'Accounts' }));
        await userEvent.click(page.getByRole('checkbox', { name: 'Savings A' }));
        await userEvent.click(page.getByRole('button', { name: 'Done' }));
        expect(onApply).not.toHaveBeenCalled();

        // The draft shows its own count: one date range and one list.
        const first = within(screen.getByRole('dialog', { name: 'Filter · 2' }));
        await userEvent.click(first.getByRole('button', { name: 'Done' }));

        expect(onApply).toHaveBeenCalledTimes(1);
        expect(lastApplied(onApply)).toEqual({
            ...NO_TABLE_FILTER,
            dateFrom: '2026-03-01',
            dateTo: '2026-03-31',
            lists: { accounts: ['a2'] },
        });
        expect(onClose).not.toHaveBeenCalled();
    });

    it('discards the draft when it is closed by its Close button', async () => {
        const { onApply, onClose } = mount();
        const s = within(sheet());
        await userEvent.click(s.getByRole('button', { name: 'Accounts' }));
        await userEvent.click(within(screen.getByRole('dialog', { name: 'Accounts' })).getByRole('checkbox', { name: /^Card B\s*Closed$/ }));
        await userEvent.click(within(screen.getByRole('dialog', { name: 'Accounts' })).getByRole('button', { name: 'Back' }));

        await userEvent.click(within(screen.getByRole('dialog', { name: 'Filter · 1' })).getByRole('button', { name: 'Close' }));

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onApply).not.toHaveBeenCalled();
    });

    it('discards the draft on Escape', async () => {
        const { onApply, onClose } = mount();
        fireEvent.change(within(sheet()).getByLabelText('Date from'), { target: { value: '2026-03-01' } });

        await userEvent.keyboard('{Escape}');

        expect(onClose).toHaveBeenCalled();
        expect(onApply).not.toHaveBeenCalled();
    });

    const sheetEntry = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet;

    it('discards the draft on the browser\'s Back, which closes the sheet through its history entry', async () => {
        const { onApply, onClose } = mount();
        fireEvent.change(within(sheet()).getByLabelText('Date from'), { target: { value: '2026-03-01' } });
        await waitFor(() => expect(sheetEntry()).toBe(1));

        await pressBack();

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(onApply).not.toHaveBeenCalled();
    });

    it('closes the whole sheet on Back from a list page and applies nothing', async () => {
        const { onApply, onClose } = mount();
        await userEvent.click(within(sheet()).getByRole('button', { name: 'Accounts' }));
        const page = within(screen.getByRole('dialog', { name: 'Accounts' }));
        await userEvent.click(page.getByRole('checkbox', { name: 'Savings A' }));
        await waitFor(() => expect(sheetEntry()).toBe(1));

        await pressBack();

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(onApply).not.toHaveBeenCalled();
    });

    it('Clear filters empties the draft and still applies nothing until Done', async () => {
        const { onApply } = mount({}, { ...NO_TABLE_FILTER, dateFrom: '2026-01-01', lists: { accounts: ['a1'] } });
        const s = within(screen.getByRole('dialog', { name: 'Filter · 2' }));

        await userEvent.click(s.getByRole('button', { name: 'Clear filters' }));

        expect(onApply).not.toHaveBeenCalled();
        const cleared = within(screen.getByRole('dialog', { name: 'Filter' }));
        expect(cleared.queryByRole('list', { name: 'Accounts' })).toBeNull();
        expect(cleared.getByLabelText('Date from')).toHaveValue('');
        expect(cleared.getByRole('button', { name: 'Clear filters' })).toBeDisabled();
        await userEvent.click(cleared.getByRole('button', { name: 'Done' }));
        expect(lastApplied(onApply)).toEqual(NO_TABLE_FILTER);
    });

    it('links the two dates so the range cannot run backwards', () => {
        mount({}, { ...NO_TABLE_FILTER, dateFrom: '2026-02-01', dateTo: '2026-03-01' });

        const s = within(sheet());
        expect(s.getByLabelText('Date from')).toHaveAttribute('max', '2026-03-01');
        expect(s.getByLabelText('Date to')).toHaveAttribute('min', '2026-02-01');
    });

    it('moves between its pages inside one sheet, so the dialog is never remounted', async () => {
        mount();
        const before = sheet();

        await userEvent.click(within(before).getByRole('button', { name: 'Accounts' }));
        const list = screen.getByRole('dialog', { name: 'Accounts' });
        expect(list).toBe(before);
        await userEvent.click(within(list).getByRole('button', { name: 'Back' }));

        expect(screen.getByRole('dialog', { name: 'Filter' })).toBe(before);
    });

    it('opens a list page with a fresh search, groups and the list\'s title', async () => {
        mount();
        await userEvent.click(within(sheet()).getByRole('button', { name: 'Categories' }));
        const page = within(screen.getByRole('dialog', { name: 'Categories' }));
        await userEvent.type(page.getByRole('searchbox'), 'groc');
        expect(page.getByRole('status')).toHaveTextContent('1 shown');
        expect(page.getByText('Expense')).toBeInTheDocument();

        await userEvent.click(page.getByRole('button', { name: 'Back' }));
        await userEvent.click(within(sheet()).getByRole('button', { name: 'Categories' }));

        expect(within(screen.getByRole('dialog', { name: 'Categories' })).getByRole('searchbox')).toHaveValue('');
    });
});

describe('TableFilterSheet single choice', () => {
    const open = async () => {
        await userEvent.click(within(sheet()).getByRole('button', { name: /^Account\s*All accounts$/ }));
        return within(screen.getByRole('dialog', { name: 'Account' }));
    };

    it('shows "all" on its row until one is chosen, then the chosen row\'s name', async () => {
        const { onApply } = mount({ singles: [ACCOUNT], lists: [] });
        expect(within(sheet()).getByRole('button', { name: /^Account\s*All accounts$/ })).toBeInTheDocument();

        const page = await open();
        expect(page.getByRole('radio', { name: 'All accounts' })).toBeChecked();
        await userEvent.click(page.getByRole('radio', { name: 'Savings A' }));

        // A pick returns to the first page with the choice shown and counted.
        const first = within(screen.getByRole('dialog', { name: 'Filter · 1' }));
        expect(first.getByRole('button', { name: /^Account\s*Savings A$/ })).toBeInTheDocument();
        expect(onApply).not.toHaveBeenCalled();
        await userEvent.click(first.getByRole('button', { name: 'Done' }));
        expect(lastApplied(onApply).singles).toEqual({ account: 'a2' });
    });

    it('goes back to "all" from the first row, which filters nothing', async () => {
        const { onApply } = mount({ singles: [ACCOUNT], lists: [] }, { ...NO_TABLE_FILTER, singles: { account: 'a1' } });
        await userEvent.click(within(sheet()).getByRole('button', { name: /^Account\s*Checking A$/ }));
        const list = within(screen.getByRole('dialog', { name: 'Account' }));
        expect(list.getByRole('radio', { name: 'Checking A' })).toBeChecked();
        await userEvent.click(list.getByRole('radio', { name: 'All accounts' }));

        const first = within(screen.getByRole('dialog', { name: 'Filter' }));
        await userEvent.click(first.getByRole('button', { name: 'Done' }));
        expect(lastApplied(onApply).singles).toEqual({ account: '' });
        expect(tableFilterCount(lastApplied(onApply))).toBe(0);
    });

    it('searches its rows and leaves "all" in place', async () => {
        mount({ singles: [ACCOUNT], lists: [] });
        const page = await open();

        await userEvent.type(page.getByRole('searchbox'), 'sav');
        expect(page.getByRole('radio', { name: 'Savings A' })).toBeInTheDocument();
        expect(page.queryByRole('radio', { name: 'Checking A' })).toBeNull();
        expect(page.getByRole('radio', { name: 'All accounts' })).toBeInTheDocument();

        await userEvent.clear(page.getByRole('searchbox'));
        await userEvent.type(page.getByRole('searchbox'), 'zzz');
        expect(page.getByText('No matches')).toBeInTheDocument();
        expect(page.getByRole('radio', { name: 'All accounts' })).toBeInTheDocument();
    });

    it('goes back from its Done and chevron without choosing', async () => {
        mount({ singles: [ACCOUNT], lists: [] });
        const page = await open();

        await userEvent.click(page.getByRole('button', { name: 'Done' }));

        expect(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name: /^Account\s*All accounts$/ })).toBeInTheDocument();
    });
});

describe('TableFilterSheet layout and fields', () => {
    it('puts the dates first by default, ahead of the lists', () => {
        mount();

        const s = within(sheet());
        const dates = s.getByText('Date from');
        const first = s.getByRole('button', { name: 'Accounts' });
        expect(dates.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('draws the dates last, with the caller\'s words, after the single choices, as a tag page lists Account, From, To', () => {
        mount({ dates: 'last', dateLabels: { from: 'From', to: 'To' }, singles: [ACCOUNT], lists: [] });

        const s = within(sheet());
        expect(s.getByText('From')).toBeInTheDocument();
        expect(s.getByText('To')).toBeInTheDocument();
        expect(s.getByRole('button', { name: /^Account/ }).compareDocumentPosition(s.getByText('From')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('draws no date range when told to', () => {
        mount({ dates: false });

        const s = within(sheet());
        expect(s.getByRole('button', { name: 'Accounts' })).toBeInTheDocument();
        expect(s.queryByText('Date from')).toBeNull();
        expect(s.queryByText('Date to')).toBeNull();
    });

    it('draws the caller\'s fields after the lists, stages their text, and counts them its own way', async () => {
        const { onApply } = mount({
            renderFields: (fields, setField) => (
                <label>
                    Text
                    <input value={fields.text ?? ''} onChange={(e) => setField('text', e.target.value)} />
                </label>
            ),
            extraCount: (fields) => ((fields.text ?? '') !== '' ? 1 : 0),
        });

        await userEvent.type(within(sheet()).getByLabelText('Text'), 'memo');
        const s = within(screen.getByRole('dialog', { name: 'Filter · 1' }));
        expect(s.getByText('1 filter')).toBeInTheDocument();
        expect(onApply).not.toHaveBeenCalled();
        await userEvent.click(s.getByRole('button', { name: 'Done' }));

        expect(lastApplied(onApply).fields).toEqual({ text: 'memo' });
    });
});
