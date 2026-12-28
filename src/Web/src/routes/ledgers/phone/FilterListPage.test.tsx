import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { CheckListOption } from '@/components/ui/checkListModel';
import type { TagDto } from '@/lib/types';

import { FilterSheet } from '../register/investment/phone/FilterSheet';
import { PhoneSheet } from '../register/investment/phone/PhoneSheet';
import { filterListPageParts, useFilterListSearch } from './FilterListPage';

// The list page both the register's Filter and the table filter draw. The register's own suites
// (`FilterSheet.parameters`, `InvestmentRegisterPhone.filterLists`) hold it through `FilterSheet`;
// these hold it on its own, with groups, which the register lists do not use. Synthetic names.

const ROWS: CheckListOption[] = [
    { id: 'i1', label: 'Income/Interest', group: 'Income' },
    { id: 'i2', label: 'Income/Salary', group: 'Income' },
    { id: 'e1', label: 'Food/Dining', group: 'Expense' },
    { id: 'e2', label: 'Food/Groceries', group: 'Expense' },
    { id: 'e3', label: 'Transport/Fuel', group: 'Expense', detail: 'Inactive' },
];

function Page({ rows = ROWS, onBack = () => {}, start = [] }: {
    rows?: readonly CheckListOption[];
    onBack?: () => void;
    start?: string[];
}) {
    const [selected, setSelected] = useState<string[]>(start);
    const search = useFilterListSearch();
    return (
        <PhoneSheet
            tall
            onClose={() => {}}
            {...filterListPageParts({ title: 'Categories', rows, selected, onChange: setSelected, onBack, search })}
        />
    );
}

const page = () => screen.getByRole('dialog', { name: 'Categories' });
const ticked = () => within(page()).getAllByRole('checkbox').filter((b) => (b as HTMLInputElement).checked);

describe('the filter list page', () => {
    it('is named for its list, with a Back chevron, a search box over tick rows and the shown count', () => {
        render(<Page />);

        const p = within(page());
        expect(p.getByRole('heading', { name: 'Categories' })).toBeInTheDocument();
        expect(p.getByRole('button', { name: 'Back' })).toBeInTheDocument();
        expect(p.getByRole('searchbox', { name: 'Search categories' })).toHaveAttribute('placeholder', 'Search categories…');
        expect(p.getAllByRole('checkbox')).toHaveLength(5);
        expect(p.getByRole('status')).toHaveTextContent('5 shown');
    });

    it('prints a group heading once ahead of each run of its rows', () => {
        render(<Page />);

        const p = within(page());
        expect(p.getAllByText('Income')).toHaveLength(1);
        expect(p.getAllByText('Expense')).toHaveLength(1);
        const rows = p.getAllByRole('listitem');
        expect(within(rows[0]!).getByText('Income')).toBeInTheDocument();
        expect(within(rows[1]!).queryByText('Income')).toBeNull();
        expect(within(rows[2]!).getByText('Expense')).toBeInTheDocument();
    });

    it('marks a row with its detail beside the name', () => {
        render(<Page />);

        expect(within(page()).getByRole('checkbox', { name: /^Transport\/Fuel\s*Inactive$/ })).toBeInTheDocument();
    });

    it('ticks and unticks a row, and keeps the ticks the caller holds', async () => {
        render(<Page start={['e2']} />);

        expect(ticked()).toHaveLength(1);
        await userEvent.click(within(page()).getByRole('checkbox', { name: 'Food/Dining' }));
        expect(ticked()).toHaveLength(2);
        await userEvent.click(within(page()).getByRole('checkbox', { name: 'Food/Groceries' }));
        expect(ticked().map((b) => b.getAttribute('aria-label') ?? b.closest('label')?.textContent)).toEqual(['Food/Dining']);
    });

    it('searches the names, counts the rows it shows, and ticks or clears only those', async () => {
        render(<Page start={['i1']} />);
        const p = within(page());

        await userEvent.type(p.getByRole('searchbox'), 'food');
        expect(p.getByRole('status')).toHaveTextContent('2 shown');
        await userEvent.click(p.getByRole('button', { name: 'Select all' }));
        await userEvent.clear(p.getByRole('searchbox'));
        // The two shown rows are ticked and the one the search hid stays ticked.
        expect(ticked()).toHaveLength(3);

        await userEvent.type(p.getByRole('searchbox'), 'food');
        await userEvent.click(p.getByRole('button', { name: 'Clear' }));
        await userEvent.clear(p.getByRole('searchbox'));
        expect(ticked()).toHaveLength(1);
        expect(p.getByRole('checkbox', { name: 'Income/Interest' })).toBeChecked();
    });

    it('says "No matches" and takes Select all and Clear off while the search shows nothing', async () => {
        render(<Page />);
        const p = within(page());

        await userEvent.type(p.getByRole('searchbox'), 'zzz');

        expect(p.getByText('No matches')).toBeInTheDocument();
        expect(p.getByRole('button', { name: 'Select all' })).toBeDisabled();
        expect(p.getByRole('button', { name: 'Clear' })).toBeDisabled();
        expect(p.getByRole('button', { name: 'Done' })).toBeEnabled();
        expect(p.getByRole('status')).toHaveTextContent('0 shown');
    });

    it('goes back to the first page from the chevron and from Done', async () => {
        const onBack = vi.fn();
        render(<Page onBack={onBack} />);
        const p = within(page());

        await userEvent.click(p.getByRole('button', { name: 'Back' }));
        expect(onBack).toHaveBeenCalledTimes(1);
        await userEvent.click(p.getByRole('button', { name: 'Done' }));
        expect(onBack).toHaveBeenCalledTimes(2);
    });
});

describe('the register Filter over the same page', () => {
    it('moves between its first page and a list page inside one sheet, so the dialog is never remounted', async () => {
        render(
            <FilterSheet
                filter={{}}
                onChange={() => {}}
                accounts={[]}
                tags={[{ id: 't-1', name: 'Tag One', color: null } as TagDto]}
                currency="USD"
                resultCount={null}
                onClose={() => {}}
            />,
        );
        const before = screen.getByRole('dialog', { name: 'Filter' });

        await userEvent.click(within(before).getByRole('button', { name: 'Tags' }));
        const list = screen.getByRole('dialog', { name: 'Tags' });
        expect(list).toBe(before);
        expect(within(list).getByRole('checkbox', { name: 'Tag One' })).toBeInTheDocument();
        await userEvent.click(within(list).getByRole('button', { name: 'Back' }));

        expect(screen.getByRole('dialog', { name: 'Filter' })).toBe(before);
    });
});
