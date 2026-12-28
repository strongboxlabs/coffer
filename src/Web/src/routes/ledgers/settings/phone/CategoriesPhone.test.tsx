import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import {
    ROUTES, SAMPLE, currentStub, installCategoriesHarness, node, openSections, renderCategories, sectionKey,
    serve, settledPhone,
} from './categoriesPhoneTestKit';

installCategoriesHarness();

/** The card whose open target is named `name`: the card is the target's nearest bordered box. */
function cardOf(name: string): HTMLElement {
    return screen.getByRole('button', { name }).closest('.border') as HTMLElement;
}

/** The section heading's toggle, named by its label and count. */
const toggle = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) });

describe('CategoriesPhone: the kind sections', () => {
    it('draws Income, Expense and Adjustment collapsed, each with its count and its total, and no card', async () => {
        serve();
        renderCategories('phone');
        await settledPhone();

        expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
            'Income(2)', 'Expense(6)', 'Adjustment(1)',
        ]);
        // Income's raw total is negative, as the server sends it, and reads as earnings.
        expect(screen.getByText('$2,445.67')).toBeInTheDocument();
        expect(screen.getByText('$50.00')).toBeInTheDocument();
        // Expense has a category whose total needs a rate: its section total is "no rate", never a part sum.
        expect(within(screen.getByRole('heading', { name: /^Expense/ }).parentElement!)
            .getByRole('button', { name: 'no rate' })).toBeInTheDocument();
        for (const kind of ['Income', 'Expense', 'Adjustment']) {
            expect(toggle(kind)).toHaveAttribute('aria-expanded', 'false');
            expect(toggle(kind).closest('div')!.className).toContain('min-h-control-44px');
        }
        expect(screen.queryByText('Salary A')).toBeNull();
        expect(screen.queryByText('Food')).toBeNull();
    });

    it('opens a section on a tap, draws its cards nested 12px a level, and remembers it under the desktop\'s key', async () => {
        serve();
        renderCategories('phone');
        await settledPhone();
        await userEvent.click(toggle('Expense'));

        expect(toggle('Expense')).toHaveAttribute('aria-expanded', 'true');
        expect(window.localStorage.getItem(sectionKey('expense'))).toBe('true');
        expect(window.localStorage.getItem(sectionKey('income'))).toBe('false');
        // Food is a top-level card; Groceries sits one level in (12px), under it.
        expect(cardOf('Food').style.marginLeft).toBe('');
        expect(cardOf('Groceries').style.marginLeft).toBe('0.75rem');
        expect(screen.getByRole('button', { name: 'Groceries' })).toBeInTheDocument();
        // The inactive category is not listed until Show inactive is ticked.
        expect(screen.queryByText('Utilities')).toBeNull();
    });

    it('draws a card in two lines: the leaf name with the amount, then "N transactions"; never red', async () => {
        openSections('expense');
        serve();
        renderCategories('phone');
        await settledPhone();

        const card = cardOf('Groceries');
        expect(within(card).getByText('$1,234.56')).toBeInTheDocument();
        expect(within(card).getByText('14 transactions').className).not.toContain('text-state-danger');
        expect(within(card).getByText('14 transactions').className).toContain('text-[0.8125rem]');
        expect(card.className).toContain('min-h-fixed-64px');
        expect(within(cardOf('Home')).getByText('1 transaction')).toBeInTheDocument();
    });

    it('names a card by its leaf and prints the full path as the kebab\'s label and the actions sheet\'s title', async () => {
        openSections('expense');
        serve();
        renderCategories('phone');
        await settledPhone();

        // The card says "Groceries"; the path is not on it.
        expect(within(cardOf('Groceries')).queryByText('Food/Groceries')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Actions for Food/Groceries' }));

        expect(await screen.findByRole('dialog', { name: 'Food/Groceries' })).toBeInTheDocument();
    });

    it('opens a category\'s register on a tap of the card, and the "no rate" button instead of it where a rate is missing', async () => {
        openSections('expense');
        serve();
        renderCategories('phone');
        await settledPhone();

        await userEvent.click(within(cardOf('Dining')).getByRole('button', { name: 'no rate' }));
        expect(await screen.findByRole('dialog', { name: 'No rate' })).toBeInTheDocument();
        expect(screen.queryByText('register page')).toBeNull();

        await userEvent.click(screen.getByRole('button', { name: 'Close' }));
        await userEvent.click(screen.getByRole('button', { name: 'Rent' }));
        expect(await screen.findByText('register page')).toBeInTheDocument();
    });

    it('opens the "no rate" sheet from a section total that needs a rate', async () => {
        serve();
        renderCategories('phone');
        await settledPhone();
        await userEvent.click(within(screen.getByRole('heading', { name: /^Expense/ }).parentElement!)
            .getByRole('button', { name: 'no rate' }));

        const sheet = await screen.findByRole('dialog', { name: 'No rate' });
        expect(sheet).toHaveTextContent(/EUR/);
        // The toggle was not pressed by it: the section is still shut.
        expect(toggle('Expense')).toHaveAttribute('aria-expanded', 'false');
    });

    it('marks an inactive category and strikes its name through when Show inactive is ticked; a system one has no kebab', async () => {
        openSections('expense');
        serve();
        renderCategories('phone');
        await settledPhone();
        await userEvent.click(screen.getByRole('checkbox', { name: 'Show inactive' }));

        const name = await screen.findByRole('button', { name: 'Utilities' });
        expect(name.className).toContain('line-through');
        expect(within(cardOf('Utilities')).getByText('Inactive')).toBeInTheDocument();
        expect(within(cardOf('Uncategorized')).getByText('System')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Actions for Uncategorized' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Actions for Utilities' })).toBeInTheDocument();
    });

    it('attaches no context menu to a card: a long press or right-click opens nothing', async () => {
        openSections('expense');
        serve();
        renderCategories('phone');
        await settledPhone();

        // Not cancelled: a handler would have called preventDefault to open a menu of its own.
        expect(fireEvent.contextMenu(cardOf('Food'))).toBe(true);
        expect(screen.queryByRole('menu')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('CategoriesPhone: the conversion note and the search', () => {
    it('draws the one conversion note above the search, with its link to the exchange rates', async () => {
        serve();
        renderCategories('phone');
        await settledPhone();

        const link = await screen.findByRole('link', { name: 'Exchange rates →' });
        const search = screen.getByRole('searchbox', { name: 'Search categories' });
        expect(link.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('keeps matches and their ancestors, opens every section, leaves the totals off and the toggles off, then restores both', async () => {
        serve();
        renderCategories('phone');
        await settledPhone();
        // Anchor on what the search is about to take away: the settled totals of the shut sections.
        expect(screen.getByText('$2,445.67')).toBeInTheDocument();
        expect(screen.getByText('$50.00')).toBeInTheDocument();
        expect(screen.queryByText('Groceries')).toBeNull();

        await userEvent.type(screen.getByRole('searchbox', { name: 'Search categories' }), 'gro');

        // The match and its ancestor are drawn, the sections that had none are not; the section is open
        // though it was shut, and what it did not match is left out.
        expect(await screen.findByRole('button', { name: 'Groceries' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Food' })).toBeInTheDocument();
        expect(screen.queryByText('Home')).toBeNull();
        expect(screen.queryByText('Salary A')).toBeNull();
        expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Expense(2)']);
        // A total of part of the tree would read as the whole: none is drawn, and the toggle is off.
        expect(screen.queryByText('$2,445.67')).toBeNull();
        expect(within(screen.getByRole('heading', { name: /^Expense/ }).parentElement!)
            .queryByRole('button', { name: 'no rate' })).toBeNull();
        expect(toggle('Expense')).toBeDisabled();
        expect(toggle('Expense')).toHaveAttribute('aria-expanded', 'true');
        // Searching wrote nothing: each section keeps the state it had.
        expect(window.localStorage.getItem(sectionKey('expense'))).toBe('false');

        await userEvent.clear(screen.getByRole('searchbox', { name: 'Search categories' }));

        expect(await screen.findByText('$2,445.67')).toBeInTheDocument();
        expect(screen.getByText('$50.00')).toBeInTheDocument();
        expect(screen.queryByText('Groceries')).toBeNull();
        expect(toggle('Expense')).not.toBeDisabled();
        expect(toggle('Expense')).toHaveAttribute('aria-expanded', 'false');
    });

    it('says nothing matches and offers Clear search, which restores the list', async () => {
        serve();
        renderCategories('phone');
        await settledPhone();
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search categories' }), 'zzz');

        expect(await screen.findByText('Nothing matches “zzz”')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(await screen.findByRole('button', { name: /^Income/ })).toBeInTheDocument();
    });
});

describe('CategoriesPhone: the sections are the desktop\'s too', () => {
    it('a section opened on the desktop layout is open on the phone layout, and the other way round', async () => {
        serve();
        renderCategories('desktop');
        await userEvent.click(await screen.findByRole('button', { name: /^Expense/ }));
        expect(await screen.findByText('Groceries')).toBeInTheDocument();
        cleanup();

        renderCategories('phone');
        await settledPhone();
        expect(toggle('Expense')).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('button', { name: 'Groceries' })).toBeInTheDocument();
        expect(toggle('Income')).toHaveAttribute('aria-expanded', 'false');

        // Open Income here; the desktop finds it open.
        await userEvent.click(toggle('Income'));
        expect(window.localStorage.getItem(sectionKey('income'))).toBe('true');
        cleanup();
        renderCategories('desktop');
        expect(await screen.findByText('Salary A')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Income/ })).toHaveAttribute('aria-expanded', 'true');
    });
});

describe('CategoriesPhone: a long list', () => {
    it('hands about eighty cards to the windowed list rather than drawing them itself', async () => {
        const many = Array.from({ length: 80 }, (_, i) => node(`m${i}`, `Category ${String(i).padStart(2, '0')}`));
        openSections('expense');
        serve({ nodes: many });
        renderCategories('phone');
        await settledPhone('Expense');

        // The one windowed list holds the heading and every card; the setup's stand-in draws them all.
        const list = await screen.findByTestId('virtuoso-mock');
        expect(list.querySelectorAll('[data-virtuoso-index]')).toHaveLength(81);
        expect(within(list).getByRole('button', { name: 'Category 79' })).toBeInTheDocument();
        // Nothing but the windowed list draws a card: the page holds none of its own.
        expect(screen.getAllByRole('button', { name: /^Category \d\d$/ })).toHaveLength(80);
    });
});

describe('CategoriesPhone: who is offered what', () => {
    it.each(['owner', 'editor'] as const)('offers the floating New category pill and a kebab to the %s', async (role) => {
        openSections('expense');
        serve({ role });
        renderCategories('phone');
        await settledPhone();

        expect(await screen.findByRole('button', { name: /New category/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Actions for Food' })).toBeInTheDocument();
    });

    it('offers a viewer the cards and the registers, with no pill and no kebab', async () => {
        openSections('expense');
        serve({ role: 'viewer' });
        renderCategories('phone');
        await settledPhone();

        // The role arrives from its own read, after the cards: wait for it before the absences mean anything.
        expect(await screen.findByText('View only')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Food' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /New category/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Food' }));
        expect(await screen.findByText('register page')).toBeInTheDocument();
    });
});

describe('CategoriesPhone: the other states', () => {
    it('holds six 64px skeleton cards and greys the controls while the list loads', async () => {
        const { stub } = serve();
        let release: (v: unknown) => void = () => {};
        stub.on('GET', ROUTES.categories, () => new Promise((resolve) => { release = resolve; }));
        renderCategories('phone');

        const busy = await screen.findByLabelText('Loading categories');
        expect(busy.getAttribute('aria-busy')).toBe('true');
        expect(busy.children).toHaveLength(6);
        expect([...busy.children].every((c) => c.className.includes('h-fixed-64px'))).toBe(true);
        expect(screen.getByRole('searchbox', { name: 'Search categories' })).toHaveAttribute('aria-disabled', 'true');
        release({ categories: [], currencyCode: 'USD' });
    });

    it('says an empty ledger has none, with a 48px New category button and no floating pill', async () => {
        serve({ nodes: [] });
        renderCategories('phone');

        expect(await screen.findByText('No categories yet')).toBeInTheDocument();
        expect(screen.getByText('Categories say what each transaction was for. Start with a few and add more as you go.'))
            .toBeInTheDocument();
        const buttons = screen.getAllByRole('button', { name: 'New category' });
        expect(buttons).toHaveLength(1);
        expect(buttons[0]!.className).toContain('h-control-48px');
    });

    it('says the read failed and offers Try again, with the search and the pill off', async () => {
        const { stub } = serve();
        stub.on('GET', ROUTES.categories, problem(500, 'The categories could not be read.'));
        renderCategories('phone');

        expect(await screen.findByRole('alert')).toHaveTextContent('The categories could not be read.');
        expect(screen.getByRole('searchbox', { name: 'Search categories' })).toHaveAttribute('disabled');

        stub.on('GET', ROUTES.categories, { categories: SAMPLE, currencyCode: 'USD' });
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('button', { name: /^Income/ })).toBeInTheDocument();
    });

    it('draws nothing under a section that has no category of its kind', async () => {
        serve({ nodes: SAMPLE.filter((c) => c.categoryKind === 'expense') });
        renderCategories('phone');
        await screen.findByRole('button', { name: /^Expense/ });

        expect(screen.queryByRole('button', { name: /^Income/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Adjustment/ })).toBeNull();
    });
});

describe('CategoriesPhone: reads', () => {
    it('reads the categories once per Show inactive state, not once per keystroke', async () => {
        serve();
        renderCategories('phone');
        await settledPhone();
        const before = currentStub().callsTo('GET', ROUTES.categories).length;
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search categories' }), 'gro');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Groceries' })).toBeInTheDocument());

        expect(currentStub().callsTo('GET', ROUTES.categories)).toHaveLength(before);
    });
});
