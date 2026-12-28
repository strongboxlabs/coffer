import { describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';

import { canMergeAway } from '../categoryTree';
import {
    SAMPLE, currentStub, installCategoriesHarness, node, openSections, renderCategories, serve,
    type Layout,
} from './categoriesPhoneTestKit';

installCategoriesHarness();

type User = ReturnType<typeof userEvent.setup>;

/** A category row's actions menu item: a menu on the desktop, a sheet of buttons on the phone. */
async function chooseAction(user: User, layout: Layout, path: string, item: string) {
    await user.click(await screen.findByRole('button', { name: `Actions for ${path}` }));
    await user.click(await screen.findByRole(layout === 'phone' ? 'button' : 'menuitem', { name: item }));
}

/** The page drawn and its sections read, so a card can be reached. */
async function ready(layout: Layout, section = 'Expense') {
    openSections('income', 'expense', 'adjustment');
    renderCategories(layout);
    if (layout === 'phone') await screen.findByRole('heading', { level: 1, name: 'Structure' });
    await screen.findByRole('button', { name: new RegExp(`^${section}`) });
    await screen.findByText('Groceries');
}

/** Presses New category: the toolbar's button on the desktop, the floating pill on the phone. */
const pressNew = (user: User) => user.click(screen.getByRole('button', { name: /New category/ }));

/** What the write calls sent, as the wire carried them, in order. */
function writes() {
    return currentStub().calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({
            method: c.method, path: c.path, search: c.search.toString(), body: c.body, ifMatch: c.headers.get('If-Match'),
        }));
}

/** A parent or a target, picked from the desktop's combobox or from the phone's category sheet. */
async function pick(user: User, layout: Layout, dialog: HTMLElement, row: string | RegExp, sheetTitle: string, name: RegExp, typed: string) {
    if (layout === 'phone') {
        await user.click(within(dialog).getByRole('button', { name: row }));
        const sheet = await screen.findByRole('dialog', { name: sheetTitle });
        await user.click(within(sheet).getByRole('button', { name }));
    } else {
        // The desktop's list is narrowed by typing, as a reader narrows it.
        const field = within(dialog).getByRole('combobox', { name: 'Account or category' });
        // A move opens with the current parent in the field; clear it before typing.
        await user.click(field);
        await user.clear(field);
        await user.type(field, typed);
        await user.click(await screen.findByRole('option', { name }));
    }
}

const dialogNamed = (name: string | RegExp) => screen.findByRole('dialog', { name });

interface Scenario {
    name: string;
    /** Drives the flow to its one write; `layout` says which drawing is on the page. */
    run: (user: User, layout: Layout) => Promise<void>;
    /** What the write must carry, so equal bodies are not equally empty. */
    expected: ReadonlyArray<{ method: string; path: RegExp; body?: unknown; ifMatch?: string }>;
}

const SCENARIOS: Scenario[] = [
    {
        name: 'create a top-level category of another kind',
        run: async (user, layout) => {
            await pressNew(user);
            const dialog = await dialogNamed('New category');
            await user.type(within(dialog).getByLabelText('Name'), 'Pets A');
            if (layout === 'phone') {
                await user.click(within(dialog).getByRole('button', { name: /^Kind/ }));
                await user.click(within(await dialogNamed('Kind')).getByRole('button', { name: 'Income' }));
            } else {
                await user.selectOptions(within(dialog).getByLabelText('Kind'), 'income');
            }
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
        expected: [{
            method: 'POST', path: /\/accounts$/,
            body: { name: 'Pets A', accountType: 'category', categoryKind: 'income', parentId: null, openingBalance: 0 },
        }],
    },
    {
        name: 'create a category under a picked parent',
        run: async (user, layout) => {
            await pressNew(user);
            const dialog = await dialogNamed('New category');
            await user.type(within(dialog).getByLabelText('Name'), 'Snacks');
            await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
            await pick(user, layout, dialog, /^Parent/, 'Parent', /^Food$/, 'Food');
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
        expected: [{
            method: 'POST', path: /\/accounts$/,
            body: { name: 'Snacks', accountType: 'category', categoryKind: 'expense', parentId: 'e1', openingBalance: 0 },
        }],
    },
    {
        name: 'add a sub-category, the parent and kind locked',
        run: async (user, layout) => {
            await chooseAction(user, layout, 'Food', 'Add sub-category');
            const dialog = await dialogNamed('New category');
            await user.type(within(dialog).getByLabelText('Name'), 'Snacks');
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
        expected: [{
            method: 'POST', path: /\/accounts$/,
            body: { name: 'Snacks', accountType: 'category', categoryKind: 'expense', parentId: 'e1', openingBalance: 0 },
        }],
    },
    {
        name: 'rename',
        run: async (user, layout) => {
            await chooseAction(user, layout, 'Food/Groceries', 'Rename…');
            const dialog = await dialogNamed('Rename category');
            const field = within(dialog).getByLabelText('Name');
            await user.clear(field);
            await user.type(field, 'Produce');
            await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        },
        expected: [{ method: 'PATCH', path: /\/accounts\/e2$/, body: { name: 'Produce', version: 3 } }],
    },
    {
        name: 'move to the top level',
        run: async (user, layout) => {
            await chooseAction(user, layout, 'Food/Groceries', 'Move…');
            const dialog = await dialogNamed(/^Move “Food\/Groceries”$/);
            await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
            await user.click(within(dialog).getByRole('button', { name: 'Move' }));
        },
        expected: [{ method: 'PATCH', path: /\/categories\/e2\/parent$/, body: { parentId: null, version: 3 } }],
    },
    {
        name: 'move under another parent',
        run: async (user, layout) => {
            await chooseAction(user, layout, 'Home/Rent', 'Move…');
            const dialog = await dialogNamed(/^Move “Home\/Rent”$/);
            await pick(user, layout, dialog, /^New parent/, 'New parent', /^Food$/, 'Food');
            await user.click(within(dialog).getByRole('button', { name: 'Move' }));
        },
        expected: [{ method: 'PATCH', path: /\/categories\/e5\/parent$/, body: { parentId: 'e1', version: 3 } }],
    },
    {
        name: 'merge into another category',
        run: async (user, layout) => {
            await chooseAction(user, layout, 'Food/Groceries', 'Merge…');
            const dialog = await dialogNamed(/^Merge “Food\/Groceries”$/);
            await pick(user, layout, dialog, /^Merge into/, 'Merge into', /Rent$/, 'Rent');
            await user.click(within(dialog).getByRole('button', { name: 'Merge' }));
        },
        expected: [{ method: 'POST', path: /\/categories\/e2\/merge$/, body: { targetId: 'e5', version: 3 } }],
    },
    {
        name: 'deactivate after the question',
        run: async (user, layout) => {
            await chooseAction(user, layout, 'Home/Rent', 'Deactivate');
            const dialog = await dialogNamed(/^Deactivate “Home\/Rent”\?$/);
            await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
        },
        expected: [{ method: 'PATCH', path: /\/accounts\/e5\/active$/, body: { active: false, version: 3 } }],
    },
    {
        name: 'reactivate with no question',
        run: async (user, layout) => {
            await user.click(screen.getByRole('checkbox', { name: 'Show inactive' }));
            await screen.findByText('Utilities');
            await chooseAction(user, layout, 'Utilities', 'Reactivate');
        },
        expected: [{ method: 'PATCH', path: /\/accounts\/e6\/active$/, body: { active: true, version: 3 } }],
    },
    {
        name: 'delete an empty category',
        run: async (user, layout) => {
            await chooseAction(user, layout, 'Revaluation A', 'Delete');
            const dialog = await dialogNamed(/^Delete “Revaluation A”\?$/);
            await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
        },
        expected: [{ method: 'DELETE', path: /\/categories\/a1$/, ifMatch: '"3"' }],
    },
];

describe('CategoriesPhone: every write is the desktop\'s (no money is written; bodies equal at fetch)', () => {
    it.each(SCENARIOS)('$name', async ({ run, expected }) => {
        const { stub } = serve();
        stub
            .on('POST', /\/accounts$/, { id: 'new1' })
            .on('PATCH', /\/accounts\/[^/]+$/, {})
            .on('PATCH', /\/accounts\/[^/]+\/active$/, undefined)
            .on('PATCH', /\/categories\/[^/]+\/parent$/, undefined)
            .on('POST', /\/categories\/[^/]+\/merge$/, {
                transactionsMoved: 1, childrenReparented: 0, dryRun: false, budgetTargetsMoved: 0,
                budgetTargetsDropped: 0, savedReportsRepointed: 0,
            })
            .on('DELETE', /\/categories\/[^/]+$/, undefined)
            .on('GET', /\/reports\/pins$/, []);

        const user = userEvent.setup({ delay: null });
        await ready('desktop');
        await run(user, 'desktop');
        await waitFor(() => expect(writes()).toHaveLength(expected.length));
        const desktop = writes();
        cleanup();
        stub.calls.length = 0;

        await ready('phone');
        await run(user, 'phone');
        await waitFor(() => expect(writes()).toHaveLength(expected.length));
        const phone = writes();

        expect(phone).toEqual(desktop);
        expected.forEach((e, i) => {
            expect(phone[i]!.method).toBe(e.method);
            expect(phone[i]!.path).toMatch(e.path);
            if (e.body !== undefined) expect(phone[i]!.body).toEqual(e.body);
            if (e.ifMatch !== undefined) expect(phone[i]!.ifMatch).toBe(e.ifMatch);
        });
    }, 30000);
});

describe('CategoriesPhone: New category', () => {
    it('prints what is missing from the first paint and keeps Create off until it is given', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await pressNew(user);
        const dialog = await dialogNamed('New category');

        // Before anything is typed: the name is the first thing missing, and Create is off.
        expect(within(dialog).getByText('Name is required.')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Create' })).toBeDisabled();

        await user.type(within(dialog).getByLabelText('Name'), 'Pets A');
        // Top level is ticked as it is on the desktop: nothing is missing.
        expect(within(dialog).getByRole('checkbox', { name: /top level/i })).toBeChecked();
        expect(within(dialog).queryByText('Name is required.')).toBeNull();
        expect(within(dialog).getByRole('button', { name: 'Create' })).toBeEnabled();

        await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
        expect(within(dialog).getByText('Pick a parent category, or choose Top level.')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Create' })).toBeDisabled();
    });

    it('narrows the parent picker to active categories of the chosen kind', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await pressNew(user);
        const dialog = await dialogNamed('New category');
        await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
        await user.click(within(dialog).getByRole('button', { name: /^Parent/ }));

        const sheet = await dialogNamed('Parent');
        for (const name of [/^Food$/, /Groceries$/, /^Home$/]) {
            expect(within(sheet).getByRole('button', { name })).toBeInTheDocument();
        }
        // Another kind, an inactive category and the system one are not offered... except what is eligible.
        expect(within(sheet).queryByRole('button', { name: /Salary A/ })).toBeNull();
        expect(within(sheet).queryByRole('button', { name: /Utilities/ })).toBeNull();
        expect(within(sheet).queryByRole('button', { name: /Revaluation A/ })).toBeNull();
    });

    it('locks the kind with the desktop\'s words as a hint and shows the parent as text, from Add sub-category', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food', 'Add sub-category');
        const dialog = await dialogNamed('New category');

        expect(within(dialog).getByLabelText('Kind')).toHaveValue('Expense');
        expect(within(dialog).getByLabelText('Kind')).toBeDisabled();
        expect(within(dialog).getByText('A sub-category inherits its parent’s kind')).toBeInTheDocument();
        expect(within(dialog).getByLabelText('Parent')).toHaveValue('Food');
        expect(within(dialog).queryByRole('checkbox', { name: /top level/i })).toBeNull();
        expect(within(dialog).queryByRole('button', { name: /^Kind/ })).toBeNull();
    });

    it('shows the server\'s refusal in the footer and stays open', async () => {
        const { stub } = serve();
        stub.on('POST', /\/accounts$/, problem(422, 'A category named “Pets A” already exists.', 'name-taken'));
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await pressNew(user);
        const dialog = await dialogNamed('New category');
        await user.type(within(dialog).getByLabelText('Name'), 'Pets A');
        await user.click(within(dialog).getByRole('button', { name: 'Create' }));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('already exists');
        expect(screen.getByRole('dialog', { name: 'New category' })).toBeInTheDocument();
    });
});

describe('CategoriesPhone: Rename, Move and Merge', () => {
    it('Rename is a partial sheet: a grab bar, the Name field and Cancel and Save in equal halves', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food/Groceries', 'Rename…');
        const dialog = await dialogNamed('Rename category');

        expect(dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        expect(within(dialog).getByLabelText('Name')).toHaveValue('Groceries');
        const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
        const save = within(dialog).getByRole('button', { name: 'Save' });
        expect(cancel.className).toContain('flex-1');
        expect(save.className).toContain('flex-1');
        expect(save.className).toContain('h-control-48px');
    });

    it('Rename sends nothing for the name it already has, and just closes', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food/Groceries', 'Rename…');
        await user.click(within(await dialogNamed('Rename category')).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(writes()).toHaveLength(0);
    });

    it('Rename draws the version conflict as a sheet, and Use current reseats the field with nothing more sent', async () => {
        const { stub } = serve();
        const current = node('e2', 'Theirs', { parentId: 'e1', version: 5 });
        stub.on('PATCH', /\/accounts\/e2$/, problem(409, 'This category was changed by someone else.',
            'categories-version-conflict', { entity: 'categories', entityId: 'e2', currentVersion: 5, current }));
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food/Groceries', 'Rename…');
        const dialog = await dialogNamed('Rename category');
        const field = within(dialog).getByLabelText('Name');
        await user.clear(field);
        await user.type(field, 'Mine');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        const conflict = await screen.findByRole('dialog', { name: /changed while you were editing/i });
        expect(conflict.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        await user.click(within(conflict).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(field).toHaveValue('Theirs'));
        expect(writes()).toHaveLength(1);
    });

    it('Move stays off until the choice differs from the parent it has, and a top-level category starts off too', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food/Groceries', 'Move…');
        const dialog = await dialogNamed(/^Move “Food\/Groceries”$/);

        expect(within(dialog).getByText('Choose a new parent, or move it to the top level.')).toBeInTheDocument();
        // It shows the parent it has, and Move is off.
        expect(within(dialog).getByRole('button', { name: /^New parent/ })).toHaveAccessibleDescription('Food');
        expect(within(dialog).getByRole('button', { name: 'Move' })).toBeDisabled();

        await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
        expect(within(dialog).getByRole('button', { name: 'Move' })).toBeEnabled();
        await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
        // Back to the parent it has: off again.
        expect(within(dialog).getByRole('button', { name: 'Move' })).toBeDisabled();
    });

    it('Move\'s "New parent" picker leaves out the category and its subtree, is of its kind only, and checks the current parent', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food', 'Move…');
        const dialog = await dialogNamed(/^Move “Food”$/);
        // Food is top level: the picker row shows nothing yet, and Move is off.
        expect(within(dialog).getByRole('button', { name: 'Move' })).toBeDisabled();
        await user.click(within(dialog).getByRole('button', { name: /^New parent/ }));

        const sheet = await dialogNamed('New parent');
        expect(within(sheet).getByRole('button', { name: /^Home$/ })).toBeInTheDocument();
        // Itself and its sub-categories cannot be a parent of it; another kind is not offered.
        expect(within(sheet).queryByRole('button', { name: /^Food$/ })).toBeNull();
        expect(within(sheet).queryByRole('button', { name: /Groceries/ })).toBeNull();
        expect(within(sheet).queryByRole('button', { name: /Salary A/ })).toBeNull();
    });

    it('Merge is a full-height sheet whose picker has no kind bar, and says what moves once a target is chosen', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food/Groceries', 'Merge…');
        const dialog = await dialogNamed(/^Merge “Food\/Groceries”$/);
        expect(within(dialog).getByRole('button', { name: 'Merge' })).toBeDisabled();
        expect(within(dialog).queryByText(/Budget targets move too/)).toBeNull();

        await user.click(within(dialog).getByRole('button', { name: /^Merge into/ }));
        const sheet = await dialogNamed('Merge into');
        expect(within(sheet).queryByRole('radio', { name: 'Accounts' })).toBeNull();
        expect(within(sheet).queryByRole('group', { name: 'Show' })).toBeNull();
        // Not narrowed by kind: an income category is a target (the one way to reclassify).
        await user.click(within(sheet).getByRole('button', { name: /Salary A/ }));

        expect(within(dialog).getByText(/Moves/)).toHaveTextContent('Moves 14 transactions into Salary A, then deactivates “Food/Groceries”.');
        expect(within(dialog).getByText(/Budget targets move too/).className).toContain('text-[0.8125rem]');
        expect(within(dialog).getByText(/These are different kinds/)).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Merge' })).toBeEnabled();
    });

    it('Merge says in words which month and pair a missing rate stops it on, with a link that leaves the sheet', async () => {
        const { stub } = serve();
        const missing = { fromCurrency: 'CAD', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' };
        stub.on('POST', /\/categories\/e2\/merge$/, problem(
            422, 'The two categories both have a budget target for 2026-10.', 'rate-unavailable', { rateUnavailable: missing }));
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food/Groceries', 'Merge…');
        const dialog = await dialogNamed(/^Merge “Food\/Groceries”$/);
        await pick(user, 'phone', dialog, /^Merge into/, 'Merge into', /Rent$/, 'Rent');
        await user.click(within(dialog).getByRole('button', { name: 'Merge' }));

        const alert = await within(dialog).findByRole('alert');
        expect(alert).toHaveTextContent(
            'Nothing was merged. Both categories have a budget target for October 2026, one in CAD and one in USD, '
            + 'and there is no CAD to USD rate for Oct 31, 2026 to add them with. Add that rate, then merge again.');
        expect(screen.getByRole('dialog', { name: /^Merge “/ })).toBeInTheDocument();

        await userEvent.click(within(alert).getByRole('link', { name: 'Exchange rates →' }));
        expect(await screen.findByText('settings page')).toBeInTheDocument();
    });

    it('a merge reports what moved above the list, as the desktop does', async () => {
        const { stub } = serve();
        stub
            .on('GET', /\/reports\/pins$/, [])
            .on('POST', /\/categories\/e2\/merge$/, {
                transactionsMoved: 14, childrenReparented: 0, dryRun: false, budgetTargetsMoved: 0,
                budgetTargetsDropped: 0, savedReportsRepointed: 2,
            });
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food/Groceries', 'Merge…');
        const dialog = await dialogNamed(/^Merge “Food\/Groceries”$/);
        await pick(user, 'phone', dialog, /^Merge into/, 'Merge into', /Rent$/, 'Rent');
        await user.click(within(dialog).getByRole('button', { name: 'Merge' }));

        expect(await screen.findByRole('status')).toHaveTextContent(
            'Merged “Food/Groceries” into “Home/Rent”: 14 transactions moved; 2 saved reports now filter on “Home/Rent”.');
    });
});

describe('CategoriesPhone: the actions', () => {
    it('lists the desktop menu\'s items in its order, and Merge is off exactly where the desktop\'s predicate says', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        const accounts = SAMPLE.map((c) => ({ id: c.id, parentId: c.parentId, accountType: 'category', categoryKind: c.categoryKind,
            isActive: c.isActive }) as AccountSummary).filter((a) => a.isActive);

        await user.click(screen.getByRole('button', { name: 'Actions for Food' }));
        const sheet = await dialogNamed('Food');
        expect(within(sheet).getAllByRole('button').filter((b) => b.getAttribute('aria-label') !== 'Close').map((b) => b.textContent)).toEqual([
            'Open register', 'Add sub-category', 'Rename…', 'Move…', 'Merge…', 'Deactivate', 'Delete',
        ]);
        // The predicate is the desktop's; it is not a second rule written for the phone.
        expect(canMergeAway('e1', accounts)).toBe(true);
        expect(within(sheet).getByRole('button', { name: 'Merge…' })).not.toHaveAttribute('aria-disabled');
    });

    it('draws Merge as unavailable, with no reason line under it, where there is nothing to merge into', async () => {
        serve({ nodes: [node('e1', 'Only A')] });
        const user = userEvent.setup({ delay: null });
        openSections('expense');
        renderCategories('phone');
        await screen.findByRole('button', { name: 'Only A' });
        await user.click(screen.getByRole('button', { name: 'Actions for Only A' }));

        const sheet = await dialogNamed('Only A');
        const merge = within(sheet).getByRole('button', { name: 'Merge…' });
        expect(merge).toHaveAttribute('aria-disabled', 'true');
        // The desktop has no words for it, and the phone adds none: the item is its label alone.
        expect(merge.textContent).toBe('Merge…');
        await user.click(merge);
        expect(screen.queryByRole('dialog', { name: /^Merge “/ })).toBeNull();
    });

    it('draws Add sub-category for an active category only', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await user.click(screen.getByRole('checkbox', { name: 'Show inactive' }));
        await screen.findByRole('button', { name: 'Utilities' });
        await user.click(screen.getByRole('button', { name: 'Actions for Utilities' }));

        const sheet = await dialogNamed('Utilities');
        expect(within(sheet).queryByRole('button', { name: 'Add sub-category' })).toBeNull();
        expect(within(sheet).getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    });

    it('asks before a deactivate in a sheet with a grab bar, and refuses in the sheet', async () => {
        const { stub } = serve();
        stub.on('PATCH', /\/accounts\/e5\/active$/, problem(422, 'It is in use.', 'account-in-use'));
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Home/Rent', 'Deactivate');

        const dialog = await dialogNamed(/^Deactivate “Home\/Rent”\?$/);
        expect(dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('It is in use.');
    });

    it('says a failed reactivate above the list, where the reader is looking', async () => {
        const { stub } = serve();
        stub.on('PATCH', /\/accounts\/e6\/active$/, problem(500, 'No.'));
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await user.click(screen.getByRole('checkbox', { name: 'Show inactive' }));
        await screen.findByRole('button', { name: 'Utilities' });
        await chooseAction(user, 'phone', 'Utilities', 'Reactivate');

        expect(await screen.findByRole('alert')).toHaveTextContent('No.');
    });
});

describe('CategoriesPhone: Delete is one adaptive confirm sheet', () => {
    it('is the danger delete, with a grab bar, for a category with nothing in it', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Revaluation A', 'Delete');

        const dialog = await dialogNamed(/^Delete “Revaluation A”\?$/);
        expect(dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        expect(dialog).toHaveTextContent('This permanently deletes the category. It has no transactions or sub-categories');
        expect(within(dialog).getByRole('button', { name: 'Delete' }).className).toContain('bg-state-danger');
    });

    it('is the neutral "Can’t delete" with "Merge instead…" for one still in use, which opens the merge with nothing sent', async () => {
        serve();
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food', 'Delete');

        const dialog = await dialogNamed('Can’t delete “Food”');
        expect(dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        expect(dialog).toHaveTextContent('It still has 2 transactions and 2 sub-categories, so deleting it would orphan them.');
        const merge = within(dialog).getByRole('button', { name: 'Merge instead…' });
        expect(merge.className).not.toContain('bg-state-danger');
        await user.click(merge);

        expect(await dialogNamed(/^Merge “Food”$/)).toBeInTheDocument();
        expect(writes()).toHaveLength(0);
    });

    it('prints a refusal in the sheet and keeps it open', async () => {
        const { stub } = serve();
        stub.on('DELETE', /\/categories\/a1$/, problem(422, 'It is in use.', 'category-in-use'));
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Revaluation A', 'Delete');
        const dialog = await dialogNamed(/^Delete “Revaluation A”\?$/);
        await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('It is in use.');
        expect(screen.getByRole('dialog', { name: /^Delete “/ })).toBeInTheDocument();
    });
});

describe('CategoriesPhone: while a save is in flight', () => {
    it('Rename refuses Close, the backdrop and a change to the name', async () => {
        const { stub } = serve();
        stub.on('PATCH', /\/accounts\/e2$/, () => new Promise(() => {}));
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await chooseAction(user, 'phone', 'Food/Groceries', 'Rename…');
        const dialog = await dialogNamed('Rename category');
        const field = within(dialog).getByLabelText('Name');
        await user.clear(field);
        await user.type(field, 'Produce');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await within(dialog).findByRole('button', { name: 'Saving…' });

        await user.type(field, 'X');
        expect(field).toHaveValue('Produce');
        expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
        expect(screen.getByRole('dialog', { name: 'Rename category' })).toBeInTheDocument();
    });

    it('New category refuses a change of parent and of Top level', async () => {
        const { stub } = serve();
        stub.on('POST', /\/accounts$/, () => new Promise(() => {}));
        const user = userEvent.setup({ delay: null });
        await ready('phone');
        await pressNew(user);
        const dialog = await dialogNamed('New category');
        await user.type(within(dialog).getByLabelText('Name'), 'Snacks');
        await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
        await pick(user, 'phone', dialog, /^Parent/, 'Parent', /^Food$/, 'Food');
        await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        await within(dialog).findByRole('button', { name: 'Creating…' });

        await user.click(within(dialog).getByRole('button', { name: /^Parent/ }));
        expect(screen.queryByRole('dialog', { name: 'Parent' })).toBeNull();
        await user.click(within(dialog).getByRole('checkbox', { name: /top level/i }));
        expect(within(dialog).getByRole('checkbox', { name: /top level/i })).not.toBeChecked();
    });
});
