import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency, roundToMinorUnits } from '@/lib/money';
import type { AccountSummary } from '@/lib/types';

import { MatchChips, PhoneTitleBar } from './PhoneControls';

/**
 * The shared phone controls' parameters (prerequisite 4 of the bank phone): the title bar's crumb
 * and leading slot, and the filter chips' counterparty kind. The investment register passes none
 * of them, so its default is the proof the parameters change nothing for it
 * (InvestmentRegisterPhone.titleBar.test.tsx and .controlCues.test.tsx). Synthetic names only.
 */

const LEDGER = '00000000-0000-0000-0000-000000000010';

/** The bar in a router that knows the two routes its links name, so each link has its real href. */
async function renderBar(bar: ReactNode) {
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/here', component: () => <>{bar}</> }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => <main>overview</main> }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/categories', component: () => <main>tree</main> }),
        ]),
        history: createMemoryHistory({ initialEntries: ['/here'] }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    render(<RouterProvider router={router as any} />);
    await screen.findByRole('banner');
}

describe('PhoneTitleBar', () => {
    const bar = (over: Partial<Parameters<typeof PhoneTitleBar>[0]> = {}) => (
        <PhoneTitleBar
            ledgerId={LEDGER}
            ledgerName="Ledger A"
            accountName="Checking A"
            onSelect={null}
            onMore={null}
            {...over}
        />
    );

    it('leads an account\'s name with the ledger, a link to the Overview, as it always did', async () => {
        await renderBar(bar());

        expect(screen.getByRole('link', { name: 'Ledger A' })).toHaveAttribute('href', `/ledgers/${LEDGER}`);
        expect(screen.getByRole('heading', { name: 'Checking A' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER}`);
    });

    it('leads a category register\'s name with Categories, a link to the tree, whatever the ledger is called', async () => {
        await renderBar(bar({ crumb: 'categories', accountName: 'Groceries' }));

        expect(screen.getByRole('link', { name: 'Categories' })).toHaveAttribute('href', `/ledgers/${LEDGER}/categories`);
        expect(screen.queryByRole('link', { name: 'Ledger A' })).toBeNull();
        // The leaf is always shown, and Back still returns to the Overview (ADR-0134 D7).
        expect(screen.getByRole('heading', { name: 'Groceries' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER}`);
    });

    it('shows the Categories crumb before the ledger has loaded', async () => {
        await renderBar(bar({ crumb: 'categories', ledgerName: null, accountName: 'Groceries' }));

        expect(screen.getByRole('link', { name: 'Categories' })).toBeTruthy();
    });

    it('draws a page\'s own leading control in place of Back, keeping the rest of the bar', async () => {
        await renderBar(bar({
            leading: <button type="button" aria-label="Menu" className="size-control-44px" />,
            onSelect: () => {},
            onMore: () => {},
        }));

        expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Back' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Select' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'More' })).toBeTruthy();
    });
});

/**
 * The bar for a page that is not under an account, or not under a ledger at all (ADR-0135, the
 * generalised title bar: a System or Settings section, a report, a tag, a security): an optional ledger, a
 * trail of crumbs with optional targets, an explicit Back target or handler, and a trailing control.
 */
describe('PhoneTitleBar generalised', () => {
    const REPORTS_TRAIL = [{ label: 'Reports', to: { to: '/ledgers/$ledgerId', params: { ledgerId: LEDGER } } }] as const;

    it('draws no Back and no crumb for a page with no ledger, no trail and no target', async () => {
        await renderBar(<PhoneTitleBar accountName="Security" onSelect={null} onMore={null} />);

        expect(screen.getByRole('heading', { name: 'Security' })).toBeTruthy();
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
        expect(screen.queryByText('/')).toBeNull();
    });

    it('draws a page\'s own leading control with no ledger, and still no crumb', async () => {
        await renderBar(
            <PhoneTitleBar
                accountName="System"
                leading={<button type="button" aria-label="Menu" className="size-control-44px" />}
                titleAs="p"
                onSelect={null}
                onMore={null}
            />,
        );

        expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy();
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.queryByText('/')).toBeNull();
    });

    it('draws a trail as the crumb, a link where a crumb has a target, a leaf last, and a Back button for onBack', async () => {
        const onBack = vi.fn();
        await renderBar(
            <PhoneTitleBar
                trail={REPORTS_TRAIL}
                accountName="Income and Expenses"
                onBack={onBack}
                onSelect={null}
                onMore={null}
            />,
        );

        expect(screen.getByRole('link', { name: 'Reports' })).toHaveAttribute('href', `/ledgers/${LEDGER}`);
        expect(screen.getByRole('heading', { name: 'Income and Expenses' })).toBeTruthy();
        expect(screen.getByText('/')).toBeTruthy();
        // Back is a button, not a link, and it runs the page's own handler.
        expect(screen.queryByRole('link', { name: 'Back' })).toBeNull();
        const back = screen.getByRole('button', { name: 'Back' });
        expect(back).toHaveClass('size-control-44px');
        await userEvent.click(back);
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('draws a crumb with no target as text, not a link, and keeps the ones with a target as links', async () => {
        await renderBar(
            <PhoneTitleBar
                trail={[{ label: 'Settings' }, { label: 'Members', to: { to: '/ledgers/$ledgerId', params: { ledgerId: LEDGER } } }]}
                accountName="Invite"
                onBack={() => {}}
                onSelect={null}
                onMore={null}
            />,
        );

        expect(screen.getByText('Settings')).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Members' })).toBeTruthy();
        expect(screen.getAllByText('/')).toHaveLength(2);
    });

    it('draws Back as a link to the target given by backTo', async () => {
        await renderBar(
            <PhoneTitleBar
                trail={REPORTS_TRAIL}
                accountName="Income and Expenses"
                backTo={{ to: '/ledgers/$ledgerId/categories', params: { ledgerId: LEDGER } }}
                onSelect={null}
                onMore={null}
            />,
        );

        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER}/categories`);
        expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    });

    it('lets onBack win when both a handler and a target are given', async () => {
        const onBack = vi.fn();
        await renderBar(
            <PhoneTitleBar
                accountName="Tag"
                backTo={{ to: '/ledgers/$ledgerId', params: { ledgerId: LEDGER } }}
                onBack={onBack}
                onSelect={null}
                onMore={null}
            />,
        );

        expect(screen.queryByRole('link', { name: 'Back' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('replaces the ledger crumb with the trail, and keeps Back to the Overview when no target is given', async () => {
        await renderBar(
            <PhoneTitleBar
                ledgerId={LEDGER}
                ledgerName="Ledger A"
                trail={REPORTS_TRAIL}
                accountName="Income and Expenses"
                onSelect={null}
                onMore={null}
            />,
        );

        expect(screen.queryByRole('link', { name: 'Ledger A' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Reports' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER}`);
    });

    it('lets the name give way before the trail only when keepTrail is set', async () => {
        await renderBar(
            <PhoneTitleBar
                trail={REPORTS_TRAIL}
                accountName="Income and Expenses"
                onBack={() => {}}
                keepTrail
                onSelect={null}
                onMore={null}
            />,
        );
        const trail = screen.getByRole('link', { name: 'Reports' }).parentElement!;
        const title = screen.getByRole('heading', { name: 'Income and Expenses' });
        expect(trail).toHaveClass('shrink-0');
        expect(title).toHaveClass('min-w-0', 'shrink');
        expect(title).not.toHaveClass('shrink-0');
    });

    it('draws a trailing control after the name and before More', async () => {
        await renderBar(
            <PhoneTitleBar
                accountName="FNDA"
                trail={[{ label: 'Securities' }]}
                onBack={() => {}}
                trailing={<button type="button" className="h-control-44px">Edit</button>}
                onSelect={null}
                onMore={() => {}}
            />,
        );

        const edit = screen.getByRole('button', { name: 'Edit' });
        const more = screen.getByRole('button', { name: 'More' });
        expect(edit.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'FNDA' }).compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('draws no Categories crumb link with no ledger to link to', async () => {
        await renderBar(<PhoneTitleBar crumb="categories" accountName="Groceries" onSelect={null} onMore={null} />);

        expect(screen.queryByRole('link', { name: 'Categories' })).toBeNull();
        expect(screen.getByRole('heading', { name: 'Groceries' })).toBeTruthy();
    });

    /** The three bars every shipped page draws, as the markup they had before the generalisation. */
    const stripIcons = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>');
    const L = `/ledgers/${LEDGER}`;
    const TITLE_CLASS = 'max-w-full shrink-0 truncate text-[1.0625rem] font-semibold text-text';
    const ICON = 'flex size-control-44px flex-none items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent text-text';
    const CRUMB_LINK = 'flex min-h-control-44px min-w-0 items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent';
    const CRUMB_BOX = 'flex min-w-0 max-w-crumb-max items-center overflow-hidden text-[0.9375rem] font-medium text-accent';
    const BAR_OPEN = '<header class="flex-none border-b border-border bg-surface pt-safe"><div class="flex h-fixed-56px items-center gap-1 pl-1 pr-1">';
    const BACK = `<a aria-label="Back" class="${ICON}" href="${L}"><svg/></a>`;
    const MORE = `<button type="button" aria-label="More" class="${ICON}"><svg/></button>`;
    const SELECT = '<button type="button" class="flex h-control-44px flex-none items-center rounded px-2.5 text-[0.9375rem] font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">Select</button>';

    it('draws byte for byte what it drew before, for a ledger crumb with Select and More', async () => {
        await renderBar(<PhoneTitleBar ledgerId={LEDGER} ledgerName="Ledger A" accountName="Checking A" onSelect={() => {}} onMore={() => {}} />);
        const html = stripIcons(screen.getByRole('banner').outerHTML);

        expect(html).toBe(
            `${BAR_OPEN}${BACK}<div class="flex min-w-0 flex-1 items-center"><span class="${CRUMB_BOX}"><a class="${CRUMB_LINK}" href="${L}"><span class="min-w-0 truncate">Ledger A</span></a><span aria-hidden="true" class="mx-1.5 flex-none text-text-subtle">/</span></span><h1 class="${TITLE_CLASS}">Checking A</h1></div>${SELECT}${MORE}</div></header>`,
        );
    });

    it('draws byte for byte what it drew before, for the Categories crumb', async () => {
        await renderBar(<PhoneTitleBar ledgerId={LEDGER} ledgerName="Ledger A" accountName="Groceries" crumb="categories" onSelect={null} onMore={() => {}} />);
        const html = stripIcons(screen.getByRole('banner').outerHTML);

        expect(html).toBe(
            `${BAR_OPEN}${BACK}<div class="flex min-w-0 flex-1 items-center"><span class="${CRUMB_BOX}"><a class="${CRUMB_LINK}" href="${L}/categories"><span class="min-w-0 truncate">Categories</span></a><span aria-hidden="true" class="mx-1.5 flex-none text-text-subtle">/</span></span><h1 class="${TITLE_CLASS}">Groceries</h1></div>${MORE}</div></header>`,
        );
    });

    it('draws byte for byte what it drew before, for a leading control with no crumb', async () => {
        await renderBar(
            <PhoneTitleBar
                ledgerId={LEDGER}
                ledgerName={null}
                accountName="Reminders"
                leading={<button type="button" aria-label="Menu" />}
                titleAs="p"
                onSelect={null}
                onMore={null}
            />,
        );
        const html = stripIcons(screen.getByRole('banner').outerHTML);

        expect(html).toBe(
            `${BAR_OPEN}<button type="button" aria-label="Menu"></button><div class="flex min-w-0 flex-1 items-center"><p class="${TITLE_CLASS}">Reminders</p></div></div></header>`,
        );
    });
});

describe('MatchChips on a register that faces accounts', () => {
    const account = (over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary => ({
        ledgerId: LEDGER, parentId: null, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
        isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
        version: 1, isTradeCommission: false, ...over,
    });
    const ACCOUNTS = [
        account({ id: 'a-1', name: 'Checking A' }),
        account({ id: 'a-2', name: 'Savings A' }),
        account({ id: 'c-1', name: 'Groceries', accountType: 'category', categoryKind: 'expense' }),
    ];
    const noop = () => {};

    it('names the counterparty chip and its values as accounts on a category register', () => {
        render(
            <MatchChips
                filter={{ categoryIds: ['a-1', 'a-2'] }}
                onChange={noop}
                accounts={ACCOUNTS}
                counterpartyKind="account"
                currency={null}
                resultCount={2}
            />,
        );

        expect(screen.getByText('Accounts: Checking A, Savings A')).toBeTruthy();
        expect(screen.getByText('2 matches')).toBeTruthy();
    });

    it('says "Unknown account", not "Unknown category", for an id the list no longer holds there', () => {
        render(
            <MatchChips
                filter={{ categoryIds: ['gone'] }}
                onChange={noop}
                accounts={ACCOUNTS}
                counterpartyKind="account"
                currency={null}
                resultCount={0}
            />,
        );

        expect(screen.getByText('Account: Unknown account')).toBeTruthy();
    });

    it('keeps the account register\'s words when no kind is passed', () => {
        render(
            <MatchChips
                filter={{ categoryIds: ['c-1'] }}
                onChange={noop}
                accounts={ACCOUNTS}
                currency="USD"
                resultCount={1}
            />,
        );

        expect(screen.getByText('Category: Groceries')).toBeTruthy();
    });

    it('draws no Securities chip for a register that passes no securities', () => {
        render(
            <MatchChips
                filter={{ securityIds: ['sec-1'] }}
                onChange={noop}
                accounts={ACCOUNTS}
                currency="USD"
                resultCount={0}
            />,
        );

        // A filter this register cannot set is still shown, and removable, by name.
        expect(screen.getByText('Security: (no longer exists)')).toBeTruthy();
    });

    const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
    const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

    it.each(MATRIX)('prints an amount range at the currency\'s places, and as typed with no currency: %s', (_, p, currency) => {
        const bound = roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        const { unmount } = render(
            <MatchChips
                filter={{ amountMin: bound }}
                onChange={noop}
                accounts={ACCOUNTS}
                currency={currency}
                resultCount={1}
            />,
        );
        const chip = screen.getByText(/^Amount: /);
        expect(chip.textContent).toBe(`Amount: ${formatCurrency(bound, currency)} – ∞`);
        // The places the currency keeps: none for JPY, two for USD, three for KWD.
        const places = SHAPE_CURRENCIES[currency];
        const shown = (chip.textContent ?? '').replace(/^Amount: /, '').split(' – ')[0]!;
        const decimals = /\.(\d+)/.exec(shown)?.[1]?.length ?? 0;
        expect(decimals).toBe(places);
        unmount();

        // A category register's rows can be in several currencies: the bound reads as typed.
        render(
            <MatchChips
                filter={{ amountMin: bound }}
                onChange={noop}
                accounts={ACCOUNTS}
                counterpartyKind="account"
                currency={null}
                resultCount={1}
            />,
        );
        expect(screen.getByText(/^Amount: /).textContent).toBe(`Amount: ${bound} – ∞`);
    });
});
