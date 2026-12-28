import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { BulkActionFooter } from '@/components/ui/BulkActionFooter';
import { FilterPill } from '@/components/ui/PillField';

import { RegisterBulkActionBar } from '../../shell/RegisterBulkActionBar';
import { RegisterFilterChips } from '../../shell/RegisterFilterChips';
import { RegisterSortMenu } from '../../shell/RegisterSortMenu';
import { RegisterStatusMenu } from '../../shell/RegisterStatusMenu';

import {
    categoryAccount, installPhoneRegisterHarness, renderAt, row, serve, settled,
} from './phoneRegisterTestKit';

/**
 * The phone's controls, filter and view sheets wear the register's cues: its marks (▾, ✓, ✕),
 * its weights and colours, its filter pills and chips, its words for a security. Sizes and
 * arrangement are the phone drawing's; each test holds one cue to the register's own.
 */

installPhoneRegisterHarness();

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
        expect(count).not.toHaveClass('text-text-muted');
        expect(show.textContent).toContain('▾');
        expect(show.querySelector('svg')).toBeNull();

        const sort = screen.getByRole('button', { name: /^Sort: / });
        expect(sort.textContent).toMatch(/↓.*▾/);
        const arrow = within(sort).getByText('↓');
        expect(arrow).toHaveClass('text-text-subtle');
        expect(arrow).not.toHaveClass('font-semibold');
        expect(arrow).not.toHaveClass('text-text');
    });

    it('lists a view with the selected one medium in the accent and a ✓, its counts subtle in sans, and Hidden under a hairline', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: /^Show: / }));
        const sheet = await screen.findByRole('dialog', { name: 'Show' });
        const all = within(sheet).getByRole('radio', { name: /^All/ });
        expect(all).toHaveClass('font-medium', 'text-accent');
        expect(all).not.toHaveClass('font-semibold');
        const mark = within(all).getByText('✓');
        expect(mark).toHaveClass('text-accent');
        expect(all.querySelector('svg')).toBeNull();
        const count = within(all).getByText('1');
        expect(count).toHaveClass('tabular-nums', 'text-text-subtle');
        expect(count).not.toHaveClass('font-mono');
        // Hidden is set apart by a hairline, not a band.
        const hidden = within(sheet).getByRole('radio', { name: /^Hidden/ });
        const rule = hidden.parentElement!.firstElementChild as HTMLElement;
        expect(rule).toHaveClass('border-t', 'border-border');
        expect(rule).not.toHaveClass('bg-surface-muted');
    });

    it('lists a view and a sort in the register menus\' own picked, count and mark classes', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: /^Show: / }));
        const show = await screen.findByRole('dialog', { name: 'Show' });
        const picked = within(show).getByRole('radio', { name: /^All/ });
        const mark = within(picked).getByText('✓');
        const count = within(picked).getByText('1');
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Show' })).toBeNull());
        await userEvent.click(screen.getByRole('button', { name: /^Sort: / }));
        const sort = await screen.findByRole('dialog', { name: 'Sort' });
        const sortPicked = within(sort).getByRole('radio', { name: /^Date/ });

        const { container } = render(
            <>
                <RegisterStatusMenu statusFilter="all" onChange={() => {}} counts={{ ...NO_COUNTS, all: 1 }} />
                <RegisterSortMenu sort={{ column: 'date', dir: 'desc' }} onChange={() => {}} investment />
            </>,
        );
        const desktop = within(container);
        // Each menu closes when the other is pressed: read one, then open the next.
        await userEvent.click(desktop.getByRole('button', { name: /^Show:/ }));
        const desktopPicked = within(desktop.getByRole('listbox')).getByRole('option', { selected: true });
        const desktopMark = within(desktopPicked).getByText('✓');
        const desktopCount = within(desktopPicked).getByText('1');
        await userEvent.click(desktop.getByRole('button', { name: /^Sort:/ }));
        const desktopSortPicked = within(desktop.getByRole('listbox')).getByRole('option', { selected: true });

        for (const c of ['font-medium', 'text-accent']) {
            expect(desktopPicked).toHaveClass(c);
            expect(picked).toHaveClass(c);
            expect(desktopSortPicked).toHaveClass(c);
            expect(sortPicked).toHaveClass(c);
        }
        expect(mark.className).toBe(desktopMark.className);
        for (const c of ['tabular-nums', 'text-text-subtle']) {
            expect(desktopCount).toHaveClass(c);
            expect(count).toHaveClass(c);
        }
        expect(within(desktopSortPicked).getByText('↓')).toHaveClass('text-accent');
        expect(within(sortPicked).getByText('↓')).toHaveClass('text-accent');
    });

    it('lists a sort with the direction arrow in the accent, at normal weight', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: /^Sort: / }));
        const sheet = await screen.findByRole('dialog', { name: 'Sort' });
        const date = within(sheet).getByRole('radio', { name: /^Date/ });
        expect(date).toHaveClass('font-medium', 'text-accent');
        const arrow = within(date).getByText('↓');
        expect(arrow).toHaveClass('text-accent');
        expect(arrow).not.toHaveClass('font-semibold');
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

    it('draws a chip as the register does: accent text and rule on the soft accent, with a ✕', async () => {
        const remove = await withDateFilter();

        const chip = remove.parentElement!;
        expect(chip).toHaveClass('border', 'border-accent', 'bg-accent-soft', 'text-accent');
        expect(chip).not.toHaveClass('font-medium');
        expect(remove.textContent).toBe('✕');
        expect(remove.querySelector('svg')).toBeNull();
    });

    it('prints the match count subtle in sans, and Clear all subtle and underlined', async () => {
        await withDateFilter();

        const count = await screen.findByText(/\d+ matches?$/);
        expect(count).toHaveClass('text-text-subtle');
        expect(count).not.toHaveClass('font-mono');
        const clear = screen.getByRole('button', { name: 'Clear all' });
        expect(clear).toHaveClass('text-text-subtle', 'underline');
        expect(clear).not.toHaveClass('font-semibold');
        expect(clear).not.toHaveClass('text-accent');
    });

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
        const desktopChip = desktop.getByTitle('Remove filter');
        const desktopCount = desktop.getByText(/^\d+ match(es)?$/);
        const desktopClear = desktop.getByRole('button', { name: 'Clear all' });

        const cue = (el: Element, classes: readonly string[]) => classes.filter((c) => el.classList.contains(c));
        const CHIP = ['rounded', 'border', 'border-accent', 'bg-accent-soft', 'text-accent'];
        expect(cue(chip, CHIP)).toEqual(CHIP);
        expect(cue(desktopChip, CHIP)).toEqual(CHIP);
        expect(count.className).toContain('text-text-subtle');
        expect(desktopCount.className).toContain('text-text-subtle');
        expect(cue(clear, ['text-text-subtle', 'underline'])).toEqual(['text-text-subtle', 'underline']);
        expect(cue(desktopClear, ['text-text-subtle', 'underline'])).toEqual(['text-text-subtle', 'underline']);
    });

    it('prints the Filter button\'s count in the sans face at normal weight, on the soft accent the button wears', async () => {
        await withDateFilter();

        const filter = await screen.findByRole('button', { name: 'Filter · 1' });
        const badge = within(filter).getByText('1');
        expect(badge).toHaveClass('bg-accent-soft', 'text-accent', 'border', 'border-accent');
        for (const c of ['font-mono', 'font-semibold', 'font-bold', 'bg-accent', 'text-text-inverse']) {
            expect(badge).not.toHaveClass(c);
        }
    });
});

describe('the Filter sheet', () => {
    it('draws a list filter\'s values as the register\'s pills: ruled, on the header surface, in the text colour', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Categories' }));
        const page = await screen.findByRole('dialog', { name: 'Categories' });
        await userEvent.click(within(page).getByRole('checkbox', { name: /Dividends/ }));
        await userEvent.click(within(page).getByRole('button', { name: 'Back' }));

        const pills = await screen.findByRole('list', { name: 'Category' });
        const pill = within(pills).getByText('Dividends').closest('li')!;
        const desktop = render(<ul><FilterPill name="Dividends" onRemove={() => {}} /></ul>).container.querySelector('li')!;
        for (const c of ['border', 'border-border', 'bg-surface-header', 'text-text', 'rounded']) {
            expect(desktop).toHaveClass(c);
            expect(pill).toHaveClass(c);
        }
        expect(pill).not.toHaveClass('bg-accent-soft');
        expect(pill).not.toHaveClass('font-medium');
        // The ✕ is the register's, in its subtle colour, with a 44px target.
        const remove = within(pill).getByRole('button', { name: 'Remove Dividends' });
        expect(remove).toHaveClass('text-text-subtle', 'size-control-44px');
        expect(remove.querySelector('svg.lucide-x')).not.toBeNull();
    });

    it('names a security on its pill as the register\'s Filter does: its ticker, else its name', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Securities' }));
        const list = await screen.findByRole('dialog', { name: 'Securities' });
        await userEvent.click(within(list).getByRole('checkbox', { name: /^Index Fund\s*IDX$/ }));
        await userEvent.click(within(list).getByRole('checkbox', { name: 'Unlisted Note' }));
        await userEvent.click(within(list).getByRole('button', { name: 'Back' }));

        const pills = await screen.findByRole('list', { name: 'Securities' });
        expect(within(pills).getByText('IDX')).toBeInTheDocument();
        expect(within(pills).getByText('Unlisted Note')).toBeInTheDocument();
        expect(within(pills).queryByText(/·/)).toBeNull();
    });

    it('heads a picker group in small capitals, subtle, with no band behind it', async () => {
        serve({ moreAccounts: [categoryAccount('00000000-0000-0000-0000-000000000411', 'Retired Fees', { isActive: false })] });
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Categories' }));
        const page = await screen.findByRole('dialog', { name: 'Categories' });

        await waitFor(() => expect(page.querySelector('li > div.uppercase')).not.toBeNull());
        const heading = page.querySelector('li > div.uppercase') as HTMLElement;
        expect(heading).toHaveClass('font-semibold', 'tracking-wider', 'text-text-subtle');
        expect(heading).not.toHaveClass('bg-surface-muted');
        expect(heading).not.toHaveClass('text-text-muted');
    });
});

describe('the control row\'s Search button', () => {
    it('takes the Filter button\'s applied look, accent text on the soft accent', async () => {
        serve({ rows: [row()] });
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Search transactions' }));
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'dividend{Enter}');
        await screen.findByRole('button', { name: 'Search: dividend' });
        const search = screen.getByRole('button', { name: 'Search transactions' });

        // Filter applied, for the comparison.
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        fireEvent.change(within(sheet).getByLabelText('Date from'), { target: { value: '2026-01-01' } });
        await screen.findByRole('dialog', { name: 'Filter · 1' });
        await userEvent.click(screen.getByRole('button', { name: 'Done' }));
        const filter = await screen.findByRole('button', { name: 'Filter · 1' });

        for (const c of ['border-accent', 'bg-accent-soft', 'text-accent']) {
            expect(filter).toHaveClass(c);
            expect(search).toHaveClass(c);
        }
    });
});

describe('the selection', () => {
    async function selectFirst() {
        await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
        await userEvent.click((await screen.findAllByRole('checkbox', { name: /^Select transaction / }))[0]!);
    }

    it('counts in the desktop footer\'s mono face and clears with its ✕, not an icon', async () => {
        serve({ rows: [row()] });
        renderAt();
        await settled();
        await selectFirst();

        const count = await screen.findByRole('heading', { level: 1, name: '1 selected' });
        const clear = screen.getByRole('button', { name: 'Clear selection' });

        const { container } = render(<BulkActionFooter selectedCount={1} readOnlyCount={0} onClear={() => {}} />);
        const desktopCount = within(container).getByText('1 selected');
        const desktopClear = within(container).getByRole('button', { name: 'Clear selection' });

        const cue = (el: Element, classes: readonly string[]) => classes.filter((c) => el.classList.contains(c));
        const COUNT = ['font-mono', 'tabular-nums', 'text-text-muted'];
        expect(cue(count, COUNT)).toEqual(COUNT);
        expect(cue(desktopCount.parentElement!, COUNT)).toEqual(COUNT);
        expect(count).not.toHaveClass('font-semibold');
        const MARK = ['rounded', 'leading-none', 'text-text-subtle'];
        expect(cue(clear, MARK)).toEqual(MARK);
        expect(cue(desktopClear, MARK)).toEqual(MARK);
        expect(clear.textContent).toBe('✕');
        expect(desktopClear.textContent).toBe('✕');
        expect(clear.querySelector('svg')).toBeNull();
    });

    it('draws the bulk bar\'s buttons ghost, as the desktop bar does, with Delete in the danger colour', async () => {
        serve({ rows: [row()] });
        renderAt();
        await settled();
        await selectFirst();

        const region = await screen.findByRole('region', { name: 'Bulk actions' });

        // The desktop's own bar, read rather than written down here.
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
        // Colour, hover and fill classes: the variant's cue, whatever the button's size.
        const tone = (el: Element) => Array.from(el.classList)
            .filter((c) => /^(hover:|aria-disabled:hover:|text-(text|state|accent)|bg-|border)/.test(c))
            .sort();
        const desktopTone = (name: string) => tone(within(desktop.container).getByRole('button', { name }));

        for (const name of ['Accept', '✓ Cleared', '· Reconciling', '○ Uncleared', 'Delete']) {
            const button = within(region).getByRole('button', { name });
            expect(tone(button)).toEqual(desktopTone(name));
            expect(button).toHaveClass('hover:bg-surface-hover');
            // The touch height, which the desktop's 36px buttons do not have.
            expect(button).toHaveClass('h-control-44px');
        }
        expect(desktopTone('Delete')).toContain('text-state-danger');
        expect(desktopTone('Accept')).not.toContain('text-state-danger');
        for (const name of ['Move to account…', 'Edit ▾']) {
            expect(tone(within(region).getByRole('button', { name }))).toEqual(desktopTone('Accept'));
        }
    });
});
