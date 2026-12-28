import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { BulkActionFooter } from '@/components/ui/BulkActionFooter';
import { FilterPill } from '@/components/ui/PillField';

import { RegisterBulkActionBar } from '../../shell/RegisterBulkActionBar';
import { RegisterFilterChips } from '../../shell/RegisterFilterChips';
import { RegisterSortMenu } from '../../shell/RegisterSortMenu';
import { RegisterStatusMenu } from '../../shell/RegisterStatusMenu';

import { GROCERIES, installBankPhoneHarness, renderAt, row, serve, settled } from './bankPhoneTestKit';

/**
 * The bank phone register's controls, filter and view sheets wear the register's cues: its
 * marks (▾, ✓, ✕), its weights and colours, its filter pills and chips. Sizes and arrangement
 * are the phone drawing's; each test holds one cue to the register's own.
 */

installBankPhoneHarness();

const NO_COUNTS = { all: 0, cleared: 0, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0 };

describe('Show and Sort', () => {
    it('print the count subtle and in sans, the arrow subtle, and the register\'s ▾ caret', async () => {
        serve();
        renderAt();
        await settled();

        const show = screen.getByRole('button', { name: /^Show: / });
        const count = within(show).getByText('1');
        expect(count).toHaveClass('tabular-nums', 'text-text-subtle');
        expect(count).not.toHaveClass('font-mono');
        expect(show.textContent).toContain('▾');
        expect(show.querySelector('svg')).toBeNull();

        const sort = screen.getByRole('button', { name: /^Sort: / });
        expect(sort.textContent).toMatch(/↓.*▾/);
        expect(within(sort).getByText('↓')).toHaveClass('text-text-subtle');
    });

    it('lists the views in the register\'s own picked, count and mark classes, and Hidden under a hairline', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: /^Show: / }));
        const show = await screen.findByRole('dialog', { name: 'Show' });
        const picked = within(show).getByRole('radio', { name: /^All/ });
        const mark = within(picked).getByText('✓');
        const count = within(picked).getByText('1');
        const hidden = within(show).getByRole('radio', { name: /^Hidden/ });
        expect(hidden.parentElement!.firstElementChild).toHaveClass('border-t', 'border-border');
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Show' })).toBeNull());
        await userEvent.click(screen.getByRole('button', { name: /^Sort: / }));
        const sort = await screen.findByRole('dialog', { name: 'Sort' });
        const sortPicked = within(sort).getByRole('radio', { name: /^Date/ });

        const { container } = render(
            <>
                <RegisterStatusMenu statusFilter="all" onChange={() => {}} counts={{ ...NO_COUNTS, all: 1 }} />
                <RegisterSortMenu sort={{ column: 'date', dir: 'desc' }} onChange={() => {}} investment={false} />
            </>,
        );
        const desktop = within(container);
        await userEvent.click(desktop.getByRole('button', { name: /^Show:/ }));
        const desktopPicked = within(desktop.getByRole('listbox')).getByRole('option', { selected: true });
        const desktopMark = within(desktopPicked).getByText('✓');
        await userEvent.click(desktop.getByRole('button', { name: /^Sort:/ }));
        const desktopSortPicked = within(desktop.getByRole('listbox')).getByRole('option', { selected: true });

        for (const c of ['font-medium', 'text-accent']) {
            for (const el of [desktopPicked, picked, desktopSortPicked, sortPicked]) expect(el).toHaveClass(c);
        }
        expect(mark.className).toBe(desktopMark.className);
        expect(count).toHaveClass('tabular-nums', 'text-text-subtle');
        expect(within(sortPicked).getByText('↓')).toHaveClass('text-accent');
    });
});

describe('the active-filter row', () => {
    async function withDateFilter() {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        fireEvent.change(within(sheet).getByLabelText('Date from'), { target: { value: '2026-01-01' } });
        await screen.findByRole('dialog', { name: 'Filter · 1' });
        await userEvent.click(screen.getByRole('button', { name: 'Done' }));
        return screen.findByRole('button', { name: /^Remove filter: / });
    }

    it('holds the chip, the count and Clear all to the register\'s own row, class for class', async () => {
        const remove = await withDateFilter();
        const chip = remove.parentElement!;
        const count = await screen.findByText(/\d+ matches?$/);
        const clear = screen.getByRole('button', { name: 'Clear all' });

        const { container } = render(
            <RegisterFilterChips
                filter={{ dateFrom: '2026-01-01' }}
                onChange={() => {}}
                accounts={[]}
                resultCount={1}
                currency="USD"
                fallbackFocusRef={{ current: null }}
            />,
        );
        const desktop = within(container);
        const cue = (el: Element, classes: readonly string[]) => classes.filter((c) => el.classList.contains(c));
        const CHIP = ['rounded', 'border', 'border-accent', 'bg-accent-soft', 'text-accent'];
        expect(cue(chip, CHIP)).toEqual(CHIP);
        expect(cue(desktop.getByTitle('Remove filter'), CHIP)).toEqual(CHIP);
        expect(remove.textContent).toBe('✕');
        expect(count).toHaveClass('text-text-subtle');
        expect(desktop.getByText(/^\d+ match(es)?$/).className).toContain('text-text-subtle');
        expect(clear).toHaveClass('text-text-subtle', 'underline');
        expect(desktop.getByRole('button', { name: 'Clear all' })).toHaveClass('text-text-subtle', 'underline');
    });

    it('prints the Filter button\'s count on the soft accent, in sans at normal weight', async () => {
        await withDateFilter();

        const badge = within(await screen.findByRole('button', { name: 'Filter · 1' })).getByText('1');
        expect(badge).toHaveClass('bg-accent-soft', 'text-accent', 'border', 'border-accent');
        for (const c of ['font-mono', 'font-semibold', 'bg-accent', 'text-text-inverse']) {
            expect(badge).not.toHaveClass(c);
        }
    });
});

describe('the Filter sheet', () => {
    it('draws a picked category as the register\'s pill: ruled, on the header surface, with a 44px ✕', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Categories' }));
        const page = await screen.findByRole('dialog', { name: 'Categories' });
        await userEvent.click(within(page).getByRole('checkbox', { name: /Salary/ }));
        await userEvent.click(within(page).getByRole('button', { name: 'Back' }));

        const pills = await screen.findByRole('list', { name: 'Category' });
        const pill = within(pills).getByText('Salary').closest('li')!;
        const desktop = render(<ul><FilterPill name="Salary" onRemove={() => {}} /></ul>).container.querySelector('li')!;
        for (const c of ['border', 'border-border', 'bg-surface-header', 'text-text', 'rounded']) {
            expect(desktop).toHaveClass(c);
            expect(pill).toHaveClass(c);
        }
        expect(within(pill).getByRole('button', { name: 'Remove Salary' })).toHaveClass('text-text-subtle', 'size-control-44px');
    });

    it('offers the account\'s Category and Tags and no Securities', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });

        expect(within(sheet).getByRole('button', { name: 'Categories' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Tags' })).toBeInTheDocument();
        expect(within(sheet).queryByRole('button', { name: 'Securities' })).toBeNull();
        expect(within(sheet).getAllByText('Amount min').length).toBeGreaterThan(0);
        expect(sheet).toHaveTextContent('$');
    });

    it('offers a category\'s Accounts, Show closed accounts, and an amount range with no currency symbol', async () => {
        serve({ rows: [row({ accountId: GROCERIES })] });
        renderAt({ accountId: GROCERIES });
        await settled('Groceries');
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });

        expect(within(sheet).getByRole('button', { name: 'Accounts' })).toBeInTheDocument();
        expect(within(sheet).queryByRole('button', { name: 'Categories' })).toBeNull();
        expect(within(sheet).getByRole('checkbox', { name: 'Show closed accounts' })).toBeInTheDocument();
        expect(sheet).not.toHaveTextContent('$');
    });
});

describe('the control row\'s Search button', () => {
    it('takes the Filter button\'s applied look, accent text on the soft accent', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'payee{Enter}');
        await screen.findByRole('button', { name: 'Search: payee' });
        const search = screen.getByRole('button', { name: 'Search transactions' });
        for (const c of ['border-accent', 'bg-accent-soft', 'text-accent']) expect(search).toHaveClass(c);
    });

    it('words the search helper with the account\'s own noun', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        expect(screen.getByRole('searchbox', { name: 'Search transactions' }))
            .toHaveAttribute('title', 'Search payee, memo, check #, category, or tag');
    });

    it('words the search helper with the other account for a category', async () => {
        serve({ rows: [row({ accountId: GROCERIES })] });
        renderAt({ accountId: GROCERIES });
        await settled('Groceries');
        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        expect(screen.getByRole('searchbox', { name: 'Search transactions' }))
            .toHaveAttribute('title', 'Search payee, memo, check #, account, or tag');
    });
});

describe('the selection', () => {
    async function selectFirst() {
        await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
        await userEvent.click((await screen.findAllByRole('checkbox', { name: /^Select transaction / }))[0]!);
    }

    it('counts in the desktop footer\'s mono face and clears with its ✕, not an icon', async () => {
        serve();
        renderAt();
        await settled();
        await selectFirst();

        const count = await screen.findByRole('heading', { level: 1, name: '1 selected' });
        const clear = screen.getByRole('button', { name: 'Clear selection' });
        const { container } = render(<BulkActionFooter selectedCount={1} readOnlyCount={0} onClear={() => {}} />);
        const desktopCount = within(container).getByText('1 selected');

        const cue = (el: Element, classes: readonly string[]) => classes.filter((c) => el.classList.contains(c));
        const COUNT = ['font-mono', 'tabular-nums', 'text-text-muted'];
        expect(cue(count, COUNT)).toEqual(COUNT);
        expect(cue(desktopCount.parentElement!, COUNT)).toEqual(COUNT);
        expect(clear.textContent).toBe('✕');
        expect(clear.querySelector('svg')).toBeNull();
    });

    it('draws the bulk bar\'s buttons ghost, as the desktop bar does, with Delete in the danger colour', async () => {
        serve();
        renderAt();
        await settled();
        await selectFirst();
        const region = await screen.findByRole('region', { name: 'Bulk actions' });

        const noop = () => {};
        const desktop = render(
            <RegisterBulkActionBar
                selectedCount={1} readOnlyCount={0} selectedSum={null} summaryError={null} currency="USD"
                loading={false} bulkDeleteDisabled={false} bulkDeleteDisabledTitle=""
                onBulkSetReconStatus={noop} onRequestBulkDelete={noop} onClearSelection={noop}
                statusFilter="all" onBulkApprove={noop} bulkApprovePending={false} approveDisabled={false}
                approveDisabledTitle="" allMode={false} onBulkUnhide={noop} bulkUnhidePending={false}
                unhideDisabled={false} unhideDisabledTitle="" onOpenMoveDialog={noop} moveDisabled={false}
                moveDisabledTitle=""
            />,
        );
        const tone = (el: Element) => Array.from(el.classList)
            .filter((c) => /^(hover:|aria-disabled:hover:|text-(text|state|accent)|bg-|border)/.test(c))
            .sort();
        const desktopTone = (name: string) => tone(within(desktop.container).getByRole('button', { name }));

        for (const name of ['Accept', '✓ Cleared', '· Reconciling', '○ Uncleared', 'Delete']) {
            const button = within(region).getByRole('button', { name });
            expect(tone(button)).toEqual(desktopTone(name));
            expect(button).toHaveClass('h-control-44px');
        }
        expect(desktopTone('Delete')).toContain('text-state-danger');
    });
});
