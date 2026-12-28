import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type StubbedCall } from '@/lib/annotations/fetchStub';
import { formatLedgerDate } from '@/lib/dates';
import { formatCurrency } from '@/lib/money';

import {
    LEDGER_ID, ROUTES, account, installTagsHarness, line, page, renderTagPage, serveTags, tag,
} from '../../settings/phone/tagsPhoneTestKit';

/**
 * The phone tag page (ADR-0135, ADR-0111 D6): the title bar's crumb and back, the header, the search and
 * the Filter button, the line cards in the desktop's column facts, paging and the states. Mocked at
 * `fetch`; every name and figure is synthetic. The first read and the searched read are held equal to the desktop's
 * at the end of this file; the filter sheet's own parameters are checked against the shared hook's names.
 */

installTagsHarness();

const HOUSEHOLD = tag('t1', { name: 'household', color: '#14b8a6', usageCount: 16, transactionCount: 14 });
const ACCOUNTS = [account('a1', 'Checking A'), account('a2', 'Card B', 'credit_card'), account('c1', 'Food', 'category')];

/** The page once its title, its sentence and the first line have arrived and every read has settled. */
async function settled(client: { isFetching: () => number }, firstPayee = 'Payee 1') {
    await screen.findByRole('heading', { level: 1, name: 'household' });
    await screen.findByRole('link', { name: firstPayee });
    await waitFor(() => expect(client.isFetching()).toBe(0));
}

const serve = (over: Parameters<typeof serveTags>[0] = {}) =>
    serveTags({ tags: [HOUSEHOLD, tag('t2', { name: 'weekly', color: '#64748b' })], accounts: ACCOUNTS, ...over });

const cardOf = (payee: string) => screen.getByRole('link', { name: payee }).closest('.border') as HTMLElement;

describe('the title bar and the header', () => {
    it('is a crumb "Tags / household" whose back goes to the Tags tab', async () => {
        serve();
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        expect(screen.getByRole('heading', { level: 1, name: 'household' })).toBeInTheDocument();
        const tagsLink = screen.getByRole('link', { name: 'Tags' });
        expect(tagsLink).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/tags`);
        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/tags`);

        await userEvent.click(screen.getByRole('link', { name: 'Back' }));
        expect(await screen.findByText('tags page')).toBeInTheDocument();
    });

    it('says how many transactions carry the tag, in the desktop\'s words', async () => {
        serve();
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        expect(screen.getByText('14 transactions carry this tag.')).toBeInTheDocument();
        // The 12px dot, in the tag's colour.
        const dot = screen.getByText('14 transactions carry this tag.').previousElementSibling as HTMLElement;
        expect(dot.className).toContain('size-dot-lg');
        expect(dot).toHaveStyle({ backgroundColor: '#14b8a6' });
    });

    it.each([
        [1, '1 transaction carries this tag.'],
        [0, 'No transaction carries this tag yet.'],
    ])('says it for %s transaction(s)', async (count, sentence) => {
        serve({ tags: [{ ...HOUSEHOLD, transactionCount: count }] });
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        expect(screen.getByText(sentence)).toBeInTheDocument();
    });

    it.each(['owner', 'editor'] as const)('gives %s "Edit tag…" as a 44px text button', async (role) => {
        serve({ role });
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        const edit = await screen.findByRole('button', { name: 'Edit tag…' });
        expect(edit.className).toContain('min-h-control-44px');
        await userEvent.click(edit);
        expect(await screen.findByRole('dialog', { name: 'Edit tag' })).toBeInTheDocument();
    });

    it('gives a viewer no "Edit tag…"', async () => {
        serve({ role: 'viewer' });
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        // Every read has settled, the reader's role included, so the absence is the role's.
        expect(screen.getByRole('heading', { level: 1, name: 'household' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Edit tag…' })).toBeNull();
    });

    it('says the tag no longer exists, and leads back to the Tags tab, when it is gone', async () => {
        serve({ tags: [tag('t9', { name: 'other' })] });
        renderTagPage('phone');

        expect(await screen.findByText('That tag no longer exists')).toBeInTheDocument();
        expect(screen.getByText('It was deleted or merged into another tag.')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'Tag not found' })).toBeInTheDocument();
        const back = screen.getByRole('link', { name: 'Back to Tags' });
        expect(back).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/tags`);
        expect(back.className).toContain('min-h-control-48px');
    });

    it('says the tag could not be read, with Try again, in place of the sentence', async () => {
        const stub = serve();
        stub.on('GET', ROUTES.tags, problem(500, 'The tags could not be read.'));
        renderTagPage('phone');

        expect(await screen.findByText('The tags could not be read.')).toBeInTheDocument();
        expect(screen.queryByText(/carry this tag|carries this tag/)).toBeNull();
        expect(screen.getByRole('button', { name: 'Try again' }).className).toContain('h-control-48px');
    });
});

describe('a line\'s card', () => {
    it('shows the payee as the register link, the amount, the date, the account, the other side and the other tags', async () => {
        serve({
            lines: [line('1', { tags: ['household', 'Weekly', 'monthly'], counterpartyAccountName: 'Food/Groceries' })],
        });
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        const link = screen.getByRole('link', { name: 'Payee 1' });
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/accounts/a1?focus=h1`);
        const card = cardOf('Payee 1');
        expect(within(card).getByText(formatCurrency(-123.45, 'USD'))).toBeInTheDocument();
        expect(card).toHaveTextContent(`${formatLedgerDate('2026-12-22T00:00:00Z')} · Checking A`);
        // The other side's account name, muted: not a chip, and no memo line.
        const counterparty = within(card).getByText('Food/Groceries');
        expect(counterparty.className).not.toContain('rounded-full');
        // The page's own tag is left out of the line's other tags, whatever its case.
        expect(within(card).getByText('Weekly, monthly')).toBeInTheDocument();
        expect(within(card).queryByText(/household/)).toBeNull();

        await userEvent.click(link);
        expect(await screen.findByText('register page')).toBeInTheDocument();
    });

    it('shows a dash for a line with no payee, and no third line for a line with no other side and no other tags', async () => {
        serve({ lines: [line('1', { payee: null, counterpartyAccountName: null, tags: ['household'] })] });
        const { queryClient } = renderTagPage('phone');
        await screen.findByRole('heading', { level: 1, name: 'household' });
        await screen.findByRole('link', { name: '—' });
        await waitFor(() => expect(queryClient.isFetching()).toBe(0));

        const card = screen.getByRole('link', { name: '—' }).closest('.border') as HTMLElement;
        expect(card.children).toHaveLength(2);
    });

    it('opens a line to its payee even when the payee is long, never cutting the amount', async () => {
        const long = 'A very long payee name that cannot fit beside its amount on a 360px phone';
        serve({ lines: [line('1', { payee: long, amount: -12345.67 })] });
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient, long);

        const payee = screen.getByRole('link', { name: long });
        expect(payee.className).toContain('truncate');
        const amount = screen.getByText(formatCurrency(-12345.67, 'USD'));
        expect(amount.className).toContain('shrink-0');
        expect(amount.className).toContain('whitespace-nowrap');
    });

    // The amount is the line's own currency at that currency's places, as the desktop's cell prints it,
    // in the default text colour with its minus: never red, never cut. The shapes are the boundary
    // matrix's currencies (no, two and three decimal places) and the production shapes: an inexact float sum,
    // a figure that rounds at the half, a large figure.
    it.each([
        ['JPY, 0 places, large', -12345, 'JPY'],
        ['USD, 2 places, large', -12345.67, 'USD'],
        ['KWD, 3 places, large', -12345.678, 'KWD'],
        ['USD, an inexact float sum', 0.1 + 0.2, 'USD'],
        ['USD, 12.345 rounds up', 12.345, 'USD'],
        ['USD, 1.005 rounds up', 1.005, 'USD'],
        ['JPY, 1234.5 rounds up', 1234.5, 'JPY'],
        ['KWD, 1.2345 rounds up', 1.2345, 'KWD'],
    ])('prints the amount as the desktop does: %s', async (_name, amount, currencyCode) => {
        serve({ lines: [line('1', { amount, currencyCode })] });
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        const expected = formatCurrency(amount, currencyCode);
        // The printed figure may carry a no-break space, which the text matcher does not fold in a string.
        const printed = within(cardOf('Payee 1')).getByText((_text, el) => el?.tagName === 'SPAN' && el.textContent === expected);
        expect(printed.className).not.toContain('state-danger');
        expect(printed.className).toContain('text-text');
        expect(printed.className).toContain('whitespace-nowrap');
    });
});

describe('paging', () => {
    function pages() {
        const first = Array.from({ length: 50 }, (_, i) => line(String(i + 1)));
        const rest = Array.from({ length: 3 }, (_, i) => line(String(i + 51)));
        const stub = serve();
        stub.on('GET', ROUTES.tagLines, ({ search }: StubbedCall) =>
            (search.get('offset') === '0'
                ? page(first, { hasMore: true, offset: 0 })
                : page(rest, { hasMore: false, offset: 50 })));
        return stub;
    }

    it('says "Showing 50 so far" with a 44px Load more, which reads the next 50 and then goes', async () => {
        const stub = pages();
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        expect(screen.getByText('Showing 50 so far')).toBeInTheDocument();
        const more = screen.getByRole('button', { name: 'Load more' });
        expect(more.className).toContain('h-control-44px');
        await userEvent.click(more);

        expect(await screen.findByRole('link', { name: 'Payee 53' })).toBeInTheDocument();
        const reads = stub.callsTo('GET', ROUTES.tagLines);
        expect(reads.map((c) => [c.search.get('limit'), c.search.get('offset')])).toEqual([['50', '0'], ['50', '50']]);
        expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
        expect(screen.queryByText(/so far/)).toBeNull();
    });
});

describe('the search', () => {
    it('sends what was typed once, after the pause, and not a request per key', async () => {
        const stub = serve();
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        const box = screen.getByRole('searchbox', { name: 'Search transactions' });
        expect(box.className).toContain('h-control-48px');
        await userEvent.type(box, 'cafe');
        // Nothing has been sent for the text typed so far: it is still resting.
        expect(stub.callsTo('GET', ROUTES.tagLines).filter((c) => c.search.has('search'))).toHaveLength(0);

        await waitFor(() => expect(stub.callsTo('GET', ROUTES.tagLines).filter((c) => c.search.has('search'))).toHaveLength(1));
        expect(stub.callsTo('GET', ROUTES.tagLines).at(-1)!.search.get('search')).toBe('cafe');
    });

    it('says nothing matches, and Clear filters empties the search', async () => {
        const stub = serve();
        stub.on('GET', ROUTES.tagLines, ({ search }: StubbedCall) =>
            page(search.get('search') === 'zq' ? [] : [line('1')]));
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'zq');
        expect(await screen.findByText('No transaction matches')).toBeInTheDocument();
        expect(screen.getByText(/Loosen the search or the dates/)).toBeInTheDocument();
        const clear = screen.getByRole('button', { name: 'Clear filters' });
        expect(clear.className).toContain('h-control-48px');

        await userEvent.click(clear);
        expect(await screen.findByRole('link', { name: 'Payee 1' })).toBeInTheDocument();
        expect(screen.getByRole('searchbox', { name: 'Search transactions' })).toHaveValue('');
    });
});

describe('the Filter button', () => {
    async function openFilter() {
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        return screen.findByRole('dialog', { name: 'Filter' });
    }

    it('opens the table filter for Account, From and To, and applies them once, on Done', async () => {
        const stub = serve();
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);
        expect(screen.getByRole('button', { name: 'Filter' }).className).toContain('size-control-48px');

        const sheet = await openFilter();
        // Account, then From, then To, as the desktop draws its three controls.
        const labels = ['Account', 'From', 'To'].map((n) => within(sheet).getByText(n));
        for (let i = 1; i < labels.length; i += 1) {
            expect(labels[i - 1]!.compareDocumentPosition(labels[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
        await userEvent.click(within(sheet).getByRole('button', { name: /^Account/ }));
        const choices = await screen.findByRole('radiogroup', { name: 'Account' });
        // "All accounts" and the real accounts: the categories the read also carries are not offered.
        expect(within(choices).getAllByRole('radio').map((r) => (r.textContent ?? '').replace('✓', ''))).toEqual(['All accounts', 'Checking A', 'Card B']);
        await userEvent.click(within(choices).getByRole('radio', { name: 'Card B' }));
        fireDate(within(sheet).getByLabelText('From'), '2026-12-01');
        fireDate(within(sheet).getByLabelText('To'), '2026-12-31');
        // Nothing is sent until Done.
        expect(stub.callsTo('GET', ROUTES.tagLines).filter((c) => c.search.has('account_id'))).toHaveLength(0);
        await userEvent.click(within(sheet).getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(stub.callsTo('GET', ROUTES.tagLines).filter((c) => c.search.has('account_id'))).toHaveLength(1));
        const sent = stub.callsTo('GET', ROUTES.tagLines).at(-1)!.search;
        expect([sent.get('account_id'), sent.get('date_from'), sent.get('date_to')]).toEqual(['a2', '2026-12-01', '2026-12-31']);
        // The button says how many dimensions it filters.
        expect(await screen.findByRole('button', { name: 'Filter · 2' })).toBeInTheDocument();
    });

    it('discards the draft when the sheet is closed any other way', async () => {
        const stub = serve();
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        const sheet = await openFilter();
        fireDate(within(sheet).getByLabelText('From'), '2026-12-01');
        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Filter/ })).toBeNull());

        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
        expect(stub.callsTo('GET', ROUTES.tagLines).filter((c) => c.search.has('date_from'))).toHaveLength(0);
    });
});

describe('the other states', () => {
    it('says nothing is tagged yet, and how to tag something', async () => {
        serve({ lines: [] });
        renderTagPage('phone');

        expect(await screen.findByText('Nothing is tagged with this yet')).toBeInTheDocument();
        expect(screen.getByText(/Add the tag to a transaction in its register/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    });

    it('says the lines could not be read, with Try again, and tries again', async () => {
        const stub = serve();
        let failing = true;
        stub.on('GET', ROUTES.tagLines, () => (failing ? problem(500, 'The lines could not be read.') : page([line('1')])));
        renderTagPage('phone');

        expect(await screen.findByText('The lines could not be read.')).toBeInTheDocument();
        failing = false;
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('link', { name: 'Payee 1' })).toBeInTheDocument();
    });

    it('draws six skeleton cards while the lines are on their way', async () => {
        const stub = serve();
        stub.on('GET', ROUTES.tagLines, new Promise(() => {}));
        renderTagPage('phone');

        const loading = await screen.findByLabelText('Loading transactions');
        expect(loading.children).toHaveLength(6);
    });

    it('says what a merge did, above the page, where the reader is', async () => {
        const stub = serve();
        stub.on('PATCH', ROUTES.tag, problem(422, 'A tag with that name exists.', 'tag-name-exists'));
        stub.on('POST', ROUTES.tagMerge, { transactionsRepointed: 14, savedReportsRepointed: 0 });
        const { queryClient } = renderTagPage('phone');
        await settled(queryClient);

        await userEvent.click(await screen.findByRole('button', { name: 'Edit tag…' }));
        const edit = await screen.findByRole('dialog', { name: 'Edit tag' });
        const name = within(edit).getByLabelText('Name');
        await userEvent.clear(name);
        await userEvent.type(name, 'Weekly');
        await userEvent.click(within(edit).getByRole('button', { name: 'Save' }));
        await userEvent.click(await within(edit).findByRole('button', { name: 'Merge “household” into “weekly” instead…' }));
        const merge = await screen.findByRole('dialog', { name: 'Merge “household”' });
        await userEvent.click(within(merge).getByRole('button', { name: 'Merge' }));

        expect(await screen.findByRole('status')).toHaveTextContent(
            'Merged “household” into “weekly”: 14 tag assignments moved.',
        );
    });
});

describe('the reads match the desktop page', () => {
    async function readsOf(layout: 'phone' | 'desktop') {
        const stub = serve();
        const { queryClient } = renderTagPage(layout);
        await screen.findByRole('link', { name: 'Payee 1' });
        await waitFor(() => expect(queryClient.isFetching()).toBe(0));
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'cafe');
        await waitFor(() => expect(stub.callsTo('GET', ROUTES.tagLines).some((c) => c.search.get('search') === 'cafe')).toBe(true));
        return stub.callsTo('GET', ROUTES.tagLines).map((c) => c.search.toString());
    }

    // One literal for both layouts: a read the desktop sends is the read the phone sends.
    const FIRST_AND_SEARCHED = ['limit=50&offset=0', 'limit=50&offset=0&search=cafe'];

    it.each(['phone', 'desktop'] as const)('sends the first read and the searched read the desktop page sends: %s', async (layout) => {
        const reads = await readsOf(layout);
        expect(reads.slice(0, 2)).toEqual(FIRST_AND_SEARCHED);
    });
});

function fireDate(input: HTMLElement, value: string) {
    // A native date field takes its value as one change, as a picker commits it.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
}
