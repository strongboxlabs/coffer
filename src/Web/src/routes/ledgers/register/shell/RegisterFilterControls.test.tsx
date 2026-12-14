import { createRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as apiModule from '@/lib/api';
import type { RegisterFilterArgs } from '@/lib/api/register';
import { currencyAffix, formatCurrency } from '@/lib/money';
import { useSelection } from '@/lib/useSelection';
import type { AccountSummary, SecuritySummary, TagDto } from '@/lib/types';
import { RegisterFilterChips } from './RegisterFilterChips';
import { RegisterFilterControls, type RegisterFilterControlsProps } from './RegisterFilterControls';

afterEach(() => {
    vi.restoreAllMocks();
});

// The register's Filter popover holds its counterparty, tag and security as LISTS
// (ADR-0076 amendment): the report filters' shared checkbox list over the options,
// a pill for each value picked. Every name and id here is invented.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';

const pad = (n: number, width = 3) => String(n).padStart(width, '0');

const account = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, ledgerId: LEDGER_ID, parentId: null, name, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, ...over,
} as AccountSummary);

const category = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary =>
    account(id, name, { accountType: 'category', categoryKind: 'expense', ...over });

const tag = (name: string): TagDto => ({ id: `tag-${name}`, name, color: null, version: 1, usageCount: 1, transactionCount: 1 });

const security = (id: string, name: string, ticker: string | null): SecuritySummary => ({
    id, ticker, cusip: null, name, assetClass: null, exchange: null, isActive: true, totalQuantity: 0,
    latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD', shareDecimals: 4,
});

const CATEGORY = category('00000000-0000-0000-0000-000000000301', 'Category One');
const SEC_A = security('sec-a', 'Alpha Index', 'ALPH');
const SEC_B = security('sec-b', 'Beta Stock', 'BETA');
const SEC_C = security('sec-c', 'Gamma Bond', null);
const SECURITY = security('00000000-0000-0000-0000-000000000701', 'Synthetic Fund', 'AAA');

/** The popover over a filter it keeps, handing every change up. */
function Controls({ initial = {}, onFilter, ...props }: {
    initial?: RegisterFilterArgs;
    onFilter?: (next: RegisterFilterArgs) => void;
} & Partial<RegisterFilterControlsProps>) {
    const [filter, setFilter] = useState<RegisterFilterArgs>(initial);
    return (
        <RegisterFilterControls
            filter={filter}
            onChange={(next) => { onFilter?.(next); setFilter(next); }}
            accounts={[]}
            currency="USD"
            tags={[]}
            {...props}
        />
    );
}

async function openFilter(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: /^Filter/ }));
}

/** The names of the rows a list shows. */
const rowsOf = (list: HTMLElement) => within(list).queryAllByRole('checkbox')
    .filter((c) => c.hasAttribute('data-option-id'))
    .map((c) => c.getAttribute('aria-label'));

// The editors' tag selects read "Tags (optional)" while empty (ADR-0023). The
// register's filter has its own tag list, searched for the tag to filter by.
describe('RegisterFilterControls tag filter', () => {
    it('searches the ledger\'s tags by name, not the editors\' "Tags (optional)"', async () => {
        const user = userEvent.setup();
        render(<Controls tags={[tag('Tag A')]} />);
        await openFilter(user);

        expect(screen.getByRole('searchbox', { name: 'Search tags' })).toHaveAttribute('placeholder', 'Search tags…');
        expect(screen.queryByText('Tags (optional)')).not.toBeInTheDocument();
        expect(screen.queryByPlaceholderText('Tags (optional)')).not.toBeInTheDocument();
    });

    it('holds the tags by NAME: ticking two hands up both names', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        render(<Controls tags={[tag('Trips'), tag('Work'), tag('Home')]} onFilter={(f) => seen.push(f)} />);
        await openFilter(user);

        await user.click(screen.getByRole('searchbox', { name: 'Search tags' }));
        const list = screen.getByRole('group', { name: 'Tags' });
        await user.click(within(list).getByRole('checkbox', { name: 'Work' }));
        await user.click(within(list).getByRole('checkbox', { name: 'Trips' }));

        expect(seen.at(-1)!.tags).toEqual(['Work', 'Trips']);
        // Nothing but the names: the API's `tag` matches a name.
        expect(seen.at(-1)).not.toHaveProperty('tag');
    });

    it('offers 150 tags, and Select all stores exactly the rows the search shows', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        const tags = Array.from({ length: 150 }, (_, i) => tag(`Tag ${pad(i)}`));
        render(<Controls tags={tags} onFilter={(f) => seen.push(f)} />);
        await openFilter(user);

        const box = screen.getByRole('searchbox', { name: 'Search tags' });
        await user.click(box);
        const list = screen.getByRole('group', { name: 'Tags' });
        expect(within(list).getByRole('status')).toHaveTextContent('150 shown');

        // A search narrows what Select all acts on: "Tag 01" is Tag 010..Tag 019.
        await user.type(box, 'Tag 01');
        expect(within(list).getByRole('status')).toHaveTextContent('10 shown');
        await user.click(within(list).getByRole('button', { name: 'Select all' }));
        expect(new Set(seen.at(-1)!.tags)).toEqual(new Set(Array.from({ length: 10 }, (_, i) => `Tag ${pad(10 + i)}`)));

        await user.clear(box);
        await user.click(within(list).getByRole('button', { name: 'Select all' }));
        expect(seen.at(-1)!.tags).toHaveLength(150);
        expect(new Set(seen.at(-1)!.tags)).toEqual(new Set(tags.map((t) => t.name)));

        // Clear takes the shown rows off, and the last one off is no filter, never [].
        await user.click(within(list).getByRole('button', { name: 'Clear' }));
        expect(seen.at(-1)!.tags).toBeUndefined();
    });
});

// A pill for each value, over the list: its ✕ takes that one value off. Taking one
// off removes the button that held focus, so focus goes on to the next pill's ✕, else
// the list's search, and stays in the popover (ADR-0023 §L).
describe('RegisterFilterControls pills, where focus goes', () => {
    const TAGS = [tag('Tag A'), tag('Tag B'), tag('Tag C')];

    it('removes one value, moves focus to the next pill, then the search, and the popover still closes on Escape', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        render(<Controls initial={{ tags: ['Tag A', 'Tag B'] }} tags={TAGS} onFilter={(f) => seen.push(f)} />);
        const toggle = screen.getByRole('button', { name: /^Filter/ });
        await user.click(toggle);

        await user.click(screen.getByRole('button', { name: 'Remove Tag A' }));
        expect(seen.at(-1)!.tags).toEqual(['Tag B']);
        expect(screen.getByRole('button', { name: 'Remove Tag B' })).toHaveFocus();

        await user.click(screen.getByRole('button', { name: 'Remove Tag B' }));
        expect(seen.at(-1)!.tags).toBeUndefined();
        const search = screen.getByRole('searchbox', { name: 'Search tags' });
        expect(search).toHaveFocus();

        await user.keyboard('{Escape}');
        expect(screen.queryByRole('searchbox', { name: 'Search tags' })).toBeNull();
        expect(toggle).toHaveFocus();
    });

    it('closes the open list on the first Escape and the popover on the next, focus back on Filter', async () => {
        const user = userEvent.setup();
        render(<Controls tags={TAGS} />);
        const toggle = screen.getByRole('button', { name: /^Filter/ });
        await user.click(toggle);
        await user.click(screen.getByRole('searchbox', { name: 'Search tags' }));
        expect(screen.getByRole('group', { name: 'Tags' })).toContainElement(screen.getByRole('button', { name: 'Select all' }));

        await user.keyboard('{Escape}');
        expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();
        expect(screen.getByRole('searchbox', { name: 'Search tags' })).toBeInTheDocument();
        expect(toggle).toHaveAttribute('aria-expanded', 'true');

        await user.keyboard('{Escape}');
        expect(screen.queryByRole('searchbox', { name: 'Search tags' })).toBeNull();
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveFocus();
    });
});

// A filter change resets the register's selection (ADR-0024), and the register
// re-reads its rows on a new filter object. An edit that leaves the filter as it
// was is no change, so the Filter popover hands up nothing for it: Select all over
// the values the filter already holds, in another order.

/** A register in miniature: the filter the popover edits, and the selection
 *  that resets when the filter changes. */
function Register({ initial, securities, accounts = [CATEGORY] }: {
    initial: RegisterFilterArgs;
    securities?: SecuritySummary[];
    accounts?: AccountSummary[];
}) {
    const [filter, setFilter] = useState<RegisterFilterArgs>(initial);
    const [changes, setChanges] = useState(0);
    const selection = useSelection({ ledgerId: LEDGER_ID, accountId: 'account-1', statusFilter: 'all', filter });
    const selected = selection.selection.kind === 'explicit' ? selection.selection.headerIds.length : -1;
    return (
        <div>
            <button type="button" onClick={() => selection.setExplicit(['header-1'])}>Select a row</button>
            <output aria-label="Selected rows">{selected}</output>
            <output aria-label="Filter changes">{changes}</output>
            <RegisterFilterControls
                filter={filter}
                onChange={(next) => { setFilter(next); setChanges((n) => n + 1); }}
                accounts={accounts}
                currency="USD"
                tags={[]}
                securities={securities}
            />
        </div>
    );
}

const selectedRows = () => screen.getByRole('status', { name: 'Selected rows' }).textContent;
const filterChanges = () => screen.getByRole('status', { name: 'Filter changes' }).textContent;

async function selectARowAndOpenFilter(user: ReturnType<typeof userEvent.setup>) {
    vi.spyOn(apiModule, 'fetchSelectionSummary')
        .mockResolvedValue({ count: 1, totalCount: 1, readOnlyCount: 0, sumOnAccount: 0, currencyCode: 'USD' });
    await user.click(screen.getByRole('button', { name: 'Select a row' }));
    expect(selectedRows()).toBe('1');
    await openFilter(user);
}

describe('RegisterFilterControls and the selection', () => {
    it('keeps the selection while a search names nothing, and resets it on a tick', async () => {
        const user = userEvent.setup();
        render(<Register initial={{}} securities={[SECURITY]} />);
        await selectARowAndOpenFilter(user);

        await user.type(screen.getByRole('searchbox', { name: 'Search securities' }), 'A');

        expect(filterChanges()).toBe('0');
        expect(selectedRows()).toBe('1');

        // A real change still resets it.
        await user.click(screen.getByRole('checkbox', { name: 'Synthetic Fund' }));

        expect(filterChanges()).toBe('1');
        expect(selectedRows()).toBe('0');
    });

    it('keeps the selection when Select all re-reports the values the filter already has, in another order', async () => {
        const user = userEvent.setup();
        const other = category('cat-two', 'Category Two');
        render(<Register initial={{ categoryIds: [other.id, CATEGORY.id] }} accounts={[CATEGORY, other]} />);
        await selectARowAndOpenFilter(user);

        await user.click(screen.getByRole('searchbox', { name: 'Search categories' }));
        await user.click(screen.getByRole('button', { name: 'Select all' }));

        expect(filterChanges()).toBe('0');
        expect(selectedRows()).toBe('1');
    });
});

/**
 * The mouse going down on `target`, as a browser dispatches it.
 *
 * A browser runs microtasks after every listener it calls, and React renders a
 * discrete update in one, so a handler that removes the node pressed has done
 * so before any listener on the document hears the press. jsdom calls every
 * listener in one stretch of script with no microtasks between them, so each
 * still sees the page as it was. React's work is flushed here where a browser
 * would do it: on the body, after the app's root (which sits inside it) and
 * before the document. Outside act, which would hold that work back until the
 * end.
 */
function mouseDownAsABrowserDoes(target: Element): void {
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const wasActEnvironment = env.IS_REACT_ACT_ENVIRONMENT;
    const flush = () => flushSync(() => {});
    env.IS_REACT_ACT_ENVIRONMENT = false;
    document.body.addEventListener('pointerdown', flush);
    document.body.addEventListener('mousedown', flush);
    try {
        const init = { bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1 };
        const pointer = new PointerEvent('pointerdown', { ...init, pointerType: 'mouse', isPrimary: true });
        // A cancelled pointerdown sends no mousedown (Pointer Events).
        if (target.dispatchEvent(pointer)) target.dispatchEvent(new MouseEvent('mousedown', init));
        flush();
    } finally {
        document.body.removeEventListener('pointerdown', flush);
        document.body.removeEventListener('mousedown', flush);
        env.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment;
    }
}

// A press inside an open list is a press inside the popover (ADR-0023 §L): the
// popover stays open, and a press outside it closes it.
describe('RegisterFilterControls, a press in an open list', () => {
    it('keeps the popover open, and one outside closes it', async () => {
        const user = userEvent.setup();
        render(<Register initial={{}} />);
        await openFilter(user);
        await user.click(screen.getByRole('searchbox', { name: 'Search categories' }));
        const row = screen.getByRole('checkbox', { name: 'Category One' });

        mouseDownAsABrowserDoes(row);
        mouseDownAsABrowserDoes(screen.getByRole('button', { name: 'Select all' }));

        expect(screen.getByRole('button', { name: /^Filter/ })).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('checkbox', { name: 'Category One' })).toBeInTheDocument();

        mouseDownAsABrowserDoes(document.body);
        expect(screen.getByRole('button', { name: /^Filter/ })).toHaveAttribute('aria-expanded', 'false');
    });
});

describe('RegisterFilterControls, the security list', () => {
    it('ticking two securities hands up both ids, and the list says ticker beside the name', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        render(<Controls securities={[SEC_A, SEC_B, SEC_C]} onFilter={(f) => seen.push(f)} />);
        await openFilter(user);

        await user.click(screen.getByRole('searchbox', { name: 'Search securities' }));
        const list = screen.getByRole('group', { name: 'Securities' });
        expect(rowsOf(list)).toEqual(['Alpha Index', 'Beta Stock', 'Gamma Bond']);
        expect(within(list).getByRole('checkbox', { name: 'Alpha Index' })).toHaveAccessibleDescription('ALPH');

        await user.click(within(list).getByRole('checkbox', { name: 'Alpha Index' }));
        await user.click(within(list).getByRole('checkbox', { name: 'Gamma Bond' }));

        expect(seen.at(-1)!.securityIds).toEqual(['sec-a', 'sec-c']);
        expect(seen.at(-1)).not.toHaveProperty('securityId');
        // A pill each, named as the chip names them: ticker, else name.
        expect(screen.getByRole('button', { name: 'Remove ALPH' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Remove Gamma Bond' })).toBeInTheDocument();
    });

    it('is not offered on a register with no securities (a bank register)', async () => {
        const user = userEvent.setup();
        render(<Controls />);
        await openFilter(user);
        // Anchored on a list the popover does hold.
        expect(screen.getByRole('searchbox', { name: 'Search tags' })).toBeInTheDocument();
        expect(screen.queryByRole('searchbox', { name: 'Search securities' })).toBeNull();
    });

    it('takes one security off by its pill and leaves the other', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        render(<Controls initial={{ securityIds: ['sec-a', 'sec-b'] }} securities={[SEC_A, SEC_B]} onFilter={(f) => seen.push(f)} />);
        await openFilter(user);

        await user.click(screen.getByRole('button', { name: 'Remove ALPH' }));

        expect(seen.at(-1)!.securityIds).toEqual(['sec-b']);
    });
});

describe('RegisterFilterControls, the category list on an account register', () => {
    const ACCOUNTS = [
        category('inc', 'Salary', { categoryKind: 'income' }),
        category('exp-1', 'Food'),
        category('exp-2', 'Groceries', { parentId: 'exp-1' }),
        category('adj', 'Rounding', { categoryKind: 'adjustment' }),
        account('acct-x', 'Checking'),
    ];

    it('lists the categories by whole path under Income, Expense and Adjustment, and no account', async () => {
        const user = userEvent.setup();
        render(<Controls accounts={ACCOUNTS} />);
        await openFilter(user);

        await user.click(screen.getByRole('searchbox', { name: 'Search categories' }));
        const list = screen.getByRole('group', { name: 'Categories' });

        expect(rowsOf(list)).toEqual(['Salary', 'Food', 'Food/Groceries', 'Rounding']);
        for (const heading of ['Income', 'Expense', 'Adjustment']) expect(within(list).getByText(heading)).toBeInTheDocument();
        expect(within(list).queryByRole('checkbox', { name: 'Checking' })).toBeNull();
        expect(screen.queryByRole('checkbox', { name: 'Show closed accounts' })).toBeNull();
    });

    it('stores two categories and names them in pills by whole path', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        render(<Controls accounts={ACCOUNTS} onFilter={(f) => seen.push(f)} />);
        await openFilter(user);
        await user.click(screen.getByRole('searchbox', { name: 'Search categories' }));
        const list = screen.getByRole('group', { name: 'Categories' });

        await user.click(within(list).getByRole('checkbox', { name: 'Food/Groceries' }));
        await user.click(within(list).getByRole('checkbox', { name: 'Salary' }));

        expect(seen.at(-1)!.categoryIds).toEqual(['exp-2', 'inc']);
        expect(screen.getByRole('button', { name: 'Remove Food/Groceries' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Remove Salary' })).toBeInTheDocument();
    });
});

describe('RegisterFilterControls, inactive categories', () => {
    // 100 categories, every fourth inactive: 25 inactive, 75 active.
    const CATS = Array.from({ length: 100 }, (_, i) => category(`cat-${pad(i + 1)}`, `Category ${pad(i + 1)}`, {
        isActive: (i + 1) % 4 !== 0,
    }));
    const ACTIVE_IDS = CATS.filter((c) => c.isActive).map((c) => c.id);

    it('lists them marked Inactive with Show inactive categories ticked', async () => {
        const user = userEvent.setup();
        render(<Controls accounts={CATS} />);
        await openFilter(user);
        await user.click(screen.getByRole('searchbox', { name: 'Search categories' }));
        const list = screen.getByRole('group', { name: 'Categories' });

        expect(screen.getByRole('checkbox', { name: 'Show inactive categories' })).toBeChecked();
        expect(within(list).getByRole('status')).toHaveTextContent('100 shown');
        expect(within(list).getByRole('checkbox', { name: 'Category 004' })).toHaveAccessibleDescription('Inactive');
        expect(within(list).getByRole('checkbox', { name: 'Category 001' })).not.toHaveAccessibleDescription();
    });

    it('hides them when unticked, and Select all then stores the active ones only', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        render(<Controls accounts={CATS} onFilter={(f) => seen.push(f)} />);
        await openFilter(user);
        await user.click(screen.getByRole('searchbox', { name: 'Search categories' }));
        const list = screen.getByRole('group', { name: 'Categories' });

        await user.click(screen.getByRole('checkbox', { name: 'Show inactive categories' }));
        expect(within(list).getByRole('status')).toHaveTextContent('75 shown');
        expect(within(list).queryByRole('checkbox', { name: 'Category 004' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Select all' }));

        expect(seen.at(-1)!.categoryIds).toHaveLength(75);
        expect(new Set(seen.at(-1)!.categoryIds)).toEqual(new Set(ACTIVE_IDS));

        // Showing them again lists the inactive ones, none of them ticked.
        await user.click(screen.getByRole('checkbox', { name: 'Show inactive categories' }));
        expect(within(list).getByRole('checkbox', { name: 'Category 004' })).not.toBeChecked();
        expect(within(list).getByRole('checkbox', { name: 'Category 001' })).toBeChecked();
    });

    it('keeps an inactive category that is ticked in the list, and a search reads only what is shown', async () => {
        const user = userEvent.setup();
        render(<Controls initial={{ categoryIds: ['cat-004'] }} accounts={CATS} />);
        await openFilter(user);
        const box = screen.getByRole('searchbox', { name: 'Search categories' });
        await user.click(box);

        await user.click(screen.getByRole('checkbox', { name: 'Show inactive categories' }));
        expect(screen.getByRole('checkbox', { name: 'Category 004' })).toBeChecked();
        expect(screen.queryByRole('checkbox', { name: 'Category 008' })).toBeNull();

        await user.type(box, 'Category 008');
        expect(screen.queryByRole('checkbox', { name: 'Category 008' })).toBeNull();
        expect(screen.getByRole('status')).toHaveTextContent('0 shown');
    });
});

describe('RegisterFilterControls, the account list on a category register', () => {
    const ACCOUNTS = [
        ...Array.from({ length: 100 }, (_, i) => account(`acct-${pad(i + 1)}`, `Account ${pad(i + 1)}`, {
            accountType: i < 50 ? 'bank' : 'credit_card',
            // Every fourth is closed: 25 closed, 75 open.
            isActive: (i + 1) % 4 !== 0,
        })),
        account('acct-holdings', 'Holdings', { accountType: 'investment', isSystem: true }),
        category('cat-1', 'Food'),
    ];
    const ALL_IDS = Array.from({ length: 100 }, (_, i) => `acct-${pad(i + 1)}`);

    it('offers the accounts by type with closed ones marked, never a category, labelled for accounts', async () => {
        const user = userEvent.setup();
        render(<Controls accounts={ACCOUNTS} counterpartyKind="account" />);
        await openFilter(user);

        await user.click(screen.getByRole('searchbox', { name: 'Search accounts' }));
        const list = screen.getByRole('group', { name: 'Accounts' });

        expect(within(list).getByRole('status')).toHaveTextContent('100 shown');
        expect(screen.getByRole('checkbox', { name: 'Show closed accounts' })).toBeChecked();
        expect(within(list).getByText('Bank')).toBeInTheDocument();
        expect(within(list).getByRole('checkbox', { name: 'Account 004' })).toHaveAccessibleDescription('Closed');
        expect(within(list).queryByRole('checkbox', { name: 'Food' })).toBeNull();
        expect(screen.queryByRole('searchbox', { name: 'Search categories' })).toBeNull();
    });

    it('Select all on 100 accounts stores exactly those ids', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        render(<Controls accounts={ACCOUNTS} counterpartyKind="account" onFilter={(f) => seen.push(f)} />);
        await openFilter(user);
        await user.click(screen.getByRole('searchbox', { name: 'Search accounts' }));

        await user.click(screen.getByRole('button', { name: 'Select all' }));

        expect(seen.at(-1)!.categoryIds).toHaveLength(100);
        expect(new Set(seen.at(-1)!.categoryIds)).toEqual(new Set(ALL_IDS));
        // The badge counts the dimension once, not its hundred values.
        expect(screen.getByRole('button', { name: /^Filter/ })).toHaveTextContent('Filter · 1');
    });

    it('hides the closed accounts when Show closed accounts is unticked, and Select all then stores the open ones only', async () => {
        const user = userEvent.setup();
        const seen: RegisterFilterArgs[] = [];
        render(<Controls accounts={ACCOUNTS} counterpartyKind="account" onFilter={(f) => seen.push(f)} />);
        await openFilter(user);
        await user.click(screen.getByRole('searchbox', { name: 'Search accounts' }));
        const list = screen.getByRole('group', { name: 'Accounts' });

        await user.click(screen.getByRole('checkbox', { name: 'Show closed accounts' }));
        expect(within(list).getByRole('status')).toHaveTextContent('75 shown');
        expect(within(list).queryByRole('checkbox', { name: 'Account 004' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Select all' }));

        const open = ALL_IDS.filter((_, i) => (i + 1) % 4 !== 0);
        expect(seen.at(-1)!.categoryIds).toHaveLength(75);
        expect(new Set(seen.at(-1)!.categoryIds)).toEqual(new Set(open));

        // Showing them again lists the closed ones, none of them ticked.
        await user.click(screen.getByRole('checkbox', { name: 'Show closed accounts' }));
        expect(within(list).getByRole('checkbox', { name: 'Account 004' })).not.toBeChecked();
        expect(within(list).getByRole('checkbox', { name: 'Account 001' })).toBeChecked();
    });

    it('keeps a closed account that is ticked in the list while closed ones are hidden', async () => {
        const user = userEvent.setup();
        render(<Controls initial={{ categoryIds: ['acct-004'] }} accounts={ACCOUNTS} counterpartyKind="account" />);
        await openFilter(user);
        await user.click(screen.getByRole('searchbox', { name: 'Search accounts' }));

        await user.click(screen.getByRole('checkbox', { name: 'Show closed accounts' }));

        expect(screen.getByRole('checkbox', { name: 'Account 004' })).toBeChecked();
        expect(screen.queryByRole('checkbox', { name: 'Account 008' })).toBeNull();
    });
});

describe('RegisterFilterControls, the Filter badge', () => {
    it('counts the dimensions that are set, one each however many values they hold', () => {
        render(
            <Controls
                initial={{ tags: ['a', 'b', 'c'], securityIds: ['sec-a', 'sec-b'], categoryIds: ['x'], dateFrom: '2026-01-01' }}
                securities={[SEC_A, SEC_B]}
            />,
        );
        expect(screen.getByRole('button', { name: /^Filter/ })).toHaveTextContent('Filter · 4');
    });

    it('reads an empty list as no dimension', () => {
        render(<Controls initial={{ tags: [], securityIds: [], categoryIds: [] }} />);
        expect(screen.getByRole('button', { name: /^Filter/ })).toHaveTextContent(/^Filter▾$/);
    });
});

// An account register's amount range is in the account's currency: its inputs show the
// symbol and round at its places, and its chip reads each bound as the account's
// amounts read. A category register's rows can be in different currencies, so its
// range carries no symbol and no places (ADR-0114 D14).
describe('the amount range\'s currency', () => {
    function Range({ currency, initial = {} }: { currency: string | null; initial?: RegisterFilterArgs }) {
        const [filter, setFilter] = useState<RegisterFilterArgs>(initial);
        const search = createRef<HTMLInputElement>();
        return (
            <>
                <RegisterFilterControls filter={filter} onChange={setFilter} accounts={[]} currency={currency} tags={[]} />
                <RegisterFilterChips
                    filter={filter} onChange={setFilter} accounts={[]} currency={currency}
                    resultCount={null} fallbackFocusRef={search}
                />
            </>
        );
    }
    const openRange = (currency: string | null, initial?: RegisterFilterArgs) => {
        render(<Range currency={currency} initial={initial} />);
        fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
        // By role: the symbol inside each field is hidden from its name.
        return {
            min: screen.getByRole('spinbutton', { name: 'Amount min' }) as HTMLInputElement,
            max: screen.getByRole('spinbutton', { name: 'Amount max' }) as HTMLInputElement,
        };
    };
    const affixOf = (input: HTMLElement) =>
        input.parentElement!.querySelector('[data-money-affix]')?.textContent ?? null;
    const typeAndLeave = (input: HTMLElement, text: string) => {
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: text } });
        fireEvent.blur(input);
    };
    const chip = () => screen.getByTitle('Remove filter').textContent;

    it('shows the account\'s symbol on both bounds and formats both ends of the chip', () => {
        const { min, max } = openRange('JPY', { amountMin: 10, amountMax: 2500 });
        expect(affixOf(min)).toBe(currencyAffix('JPY')!.symbol);
        expect(affixOf(max)).toBe(currencyAffix('JPY')!.symbol);
        expect(chip()).toContain(`Amount: ${formatCurrency(10, 'JPY')} – ${formatCurrency(2500, 'JPY')}`);
    });

    it('keeps the chip\'s open end', () => {
        openRange('USD', { amountMin: 10 });
        expect(chip()).toContain(`Amount: ${formatCurrency(10, 'USD')} – ∞`);
    });

    it('shows no symbol on a category register, in the inputs or the chip', () => {
        const { min, max } = openRange(null, { amountMin: 10, amountMax: 2500 });
        expect(affixOf(min)).toBeNull();
        expect(affixOf(max)).toBeNull();
        expect(chip()).toContain('Amount: 10 – 2500');
    });

    it('rounds a typed bound at the account\'s places on blur, and nothing with no currency', () => {
        const { min } = openRange('JPY');
        typeAndLeave(min, '12.5');
        expect(min.value).toBe('13');
        cleanup();

        const loose = openRange(null).min;
        typeAndLeave(loose, '12.345');
        expect(loose.value).toBe('12.345');
    });
});

// The search box applies its text when typing pauses, trimmed, and at once on Enter.
// The box keeps what was typed: a pause after a space must not take the space away,
// or the next word runs on into the last one.
describe('the search box', () => {
    function Search({ handedUp }: { handedUp: RegisterFilterArgs[] }) {
        const [filter, setFilter] = useState<RegisterFilterArgs>({});
        return (
            <RegisterFilterControls
                filter={filter}
                onChange={(next) => { handedUp.push(next); setFilter(next); }}
                accounts={[]}
                currency="USD"
                tags={[]}
            />
        );
    }
    const searches = (handedUp: RegisterFilterArgs[]) => handedUp.map((f) => f.search);

    it('keeps a space typed before a pause, so the next word is a word of its own', async () => {
        const user = userEvent.setup();
        const handedUp: RegisterFilterArgs[] = [];
        render(<Search handedUp={handedUp} />);
        const box = screen.getByRole('searchbox', { name: 'Search transactions' });

        await user.type(box, 'word ');
        // The pause applies the text, trimmed; the box keeps what was typed.
        await waitFor(() => expect(searches(handedUp)).toEqual(['word']), { timeout: 2000 });
        expect(box).toHaveValue('word ');
        await user.type(box, 'two');

        await waitFor(() => expect(searches(handedUp)).toEqual(['word', 'word two']), { timeout: 2000 });
        expect(box).toHaveValue('word two');
    });

    it('applies the text at once on Enter', async () => {
        const user = userEvent.setup();
        const handedUp: RegisterFilterArgs[] = [];
        render(<Search handedUp={handedUp} />);
        const box = screen.getByRole('searchbox', { name: 'Search transactions' });

        // Typing on straight after Enter leaves no pause: only Enter can have sent the first word.
        await user.type(box, 'word{Enter} two');

        await waitFor(() => expect(searches(handedUp)).toEqual(['word', 'word two']), { timeout: 2000 });
        expect(box).toHaveValue('word two');
    });

    it('still empties when the search is cleared from elsewhere, its chip or Clear all', async () => {
        const user = userEvent.setup();
        function Cleared() {
            const [filter, setFilter] = useState<RegisterFilterArgs>({ search: 'word' });
            return (
                <>
                    <button type="button" onClick={() => setFilter({})}>Clear all</button>
                    <RegisterFilterControls filter={filter} onChange={setFilter} accounts={[]} currency="USD" tags={[]} />
                </>
            );
        }
        render(<Cleared />);
        const box = screen.getByRole('searchbox', { name: 'Search transactions' });
        await user.type(box, ' ');
        expect(box).toHaveValue('word ');

        await user.click(screen.getByRole('button', { name: 'Clear all' }));
        expect(box).toHaveValue('');
    });
});
