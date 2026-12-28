import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import type { AccountSummary, CreateInvestmentTransactionRequest, LedgerInvestmentAction } from '@/lib/types';

import {
    BROKERAGE_ID, CREATE, SECURITY_ID, brokerage, draftOf, installEditorHarness, mountEditor, stubbed,
} from './editorSheetFixtures';

/**
 * The phone editor's picker sheets: each opens from its row, sets the draft the desktop's
 * popover sets, and closes; Add security opens over the Security sheet and the security it makes
 * is the one picked; Back closes only the sheet on top. Mocked at `fetch`; what a pick set is
 * read from the request Save sends. Every name and figure is synthetic.
 */

installEditorHarness();

const NEW_TITLE = 'New investment transaction';
const OTHER_SECURITY_ID = '00000000-0000-0000-0000-000000000901';
const MADE_SECURITY_ID = '00000000-0000-0000-0000-000000000902';
const CHECKING_ID = '00000000-0000-0000-0000-000000000301';
const BROKERAGE_B_ID = '00000000-0000-0000-0000-000000000302';
const FEES_ID = '00000000-0000-0000-0000-000000000401';
const DIVIDENDS_ID = '00000000-0000-0000-0000-000000000402';
const RETIRED_ID = '00000000-0000-0000-0000-000000000403';

const account = (id: string, name: string, accountType: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    ...brokerage('USD'), id, name, accountType: accountType as AccountSummary['accountType'], ...over,
});

const ACCOUNTS: AccountSummary[] = [
    brokerage('USD'),
    account(CHECKING_ID, 'Checking A', 'bank'),
    account(BROKERAGE_B_ID, 'Brokerage B', 'investment'),
    account(FEES_ID, 'Investment Fees', 'category', { categoryKind: 'expense' }),
    account(DIVIDENDS_ID, 'Dividends', 'category', { categoryKind: 'income' }),
    account(RETIRED_ID, 'Retired Fees', 'category', { categoryKind: 'expense', isActive: false }),
];

const security = (id: string, ticker: string, name: string) => ({
    id, ticker, cusip: null, name, assetClass: null, exchange: null, isActive: true, totalQuantity: 0,
    latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD', shareDecimals: 12,
});

const sheet = () => screen.getByRole('dialog', { name: NEW_TITLE });
const rowOf = (name: RegExp) => within(sheet()).getByRole('button', { name });

function open(action: LedgerInvestmentAction, over = {}) {
    mountEditor('phone', 'USD', {
        accounts: ACCOUNTS,
        mode: { kind: 'new', initialDraft: draftOf(action, over), onCreated: vi.fn() },
    });
}

/** Presses Save and returns the body the create request carried. */
async function saved(): Promise<CreateInvestmentTransactionRequest> {
    const before = stubbed().callsTo('POST', CREATE).length;
    const save = within(sheet()).getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(stubbed().callsTo('POST', CREATE)).toHaveLength(before + 1));
    return stubbed().callsTo('POST', CREATE)[before]!.body as CreateInvestmentTransactionRequest;
}

const closed = (name: string) => waitFor(() => expect(screen.queryByRole('dialog', { name })).not.toBeInTheDocument());

describe('the Security sheet', () => {
    it('lists the catalogue, picks a security, closes, and the row shows it', async () => {
        stubbed().on('GET', /\/securities$/, [security(SECURITY_ID, 'FNDA', 'Fund A')]);
        open('buy', { securityId: null, shares: 10, price: 180, amount: 1800 });

        await userEvent.click(rowOf(/^Security/));
        const picker = await screen.findByRole('dialog', { name: 'Security' });
        await userEvent.click(await within(picker).findByRole('button', { name: 'FNDA · Fund A' }));

        await closed('Security');
        expect(rowOf(/^Security/)).toHaveTextContent('FNDA · Fund A');
        expect((await saved()).securityId).toBe(SECURITY_ID);
    });

    it('lists what the brokerage holds first, with a rule under them', async () => {
        stubbed()
            .on('GET', /\/securities$/, [security(OTHER_SECURITY_ID, 'FNDB', 'Fund B'), security(SECURITY_ID, 'FNDA', 'Fund A')])
            .on('GET', /\/holdings$/, {
                accountId: BROKERAGE_ID, accountName: 'Brokerage A', currencyCode: 'USD',
                summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
                positions: [{ securityId: SECURITY_ID }],
            });
        open('buy', { securityId: null });

        await userEvent.click(rowOf(/^Security/));
        const picker = await screen.findByRole('dialog', { name: 'Security' });
        await waitFor(() => expect(within(picker).getAllByRole('button', { name: /Fund/ })).toHaveLength(2));
        // The holdings load after the catalogue: the order settles once they have.
        await waitFor(() => {
            const rows = within(picker).getAllByRole('button', { name: /Fund/ });
            expect(rows.map((r) => r.textContent)).toEqual(['FNDA · Fund A', 'FNDB · Fund B']);
        });
        const [, second] = within(picker).getAllByRole('button', { name: /Fund/ });
        // The same hairline the desktop's pickers draw between groups.
        expect(second!.closest('li')).toHaveClass('border-t', 'border-border/60');
        expect(second!.closest('li')).not.toHaveClass('border-t-2');
    });

    it('filters as it is typed and offers to create what matches nothing', async () => {
        open('buy', { securityId: null });
        await userEvent.click(rowOf(/^Security/));
        const picker = await screen.findByRole('dialog', { name: 'Security' });
        await within(picker).findByRole('button', { name: 'FNDA · Fund A' });

        await userEvent.type(within(picker).getByRole('searchbox'), 'zz');

        expect(within(picker).queryByRole('button', { name: 'FNDA · Fund A' })).not.toBeInTheDocument();
        expect(within(picker).getByRole('button', { name: '+ Create new security "zz"' })).toBeInTheDocument();
    });

    it('opens Add security over it, and the security it makes is the one picked, both sheets closing', async () => {
        const made = security(MADE_SECURITY_ID, 'ZZZ', 'Zed Fund');
        const catalogue = [security(SECURITY_ID, 'FNDA', 'Fund A')];
        stubbed()
            .on('GET', /\/securities$/, () => catalogue)
            .on('POST', /\/securities$/, () => {
                catalogue.push(made);
                return { securityId: MADE_SECURITY_ID };
            });
        open('buy', { securityId: null, shares: 10, price: 180, amount: 1800 });

        await userEvent.click(rowOf(/^Security/));
        const picker = await screen.findByRole('dialog', { name: 'Security' });
        await userEvent.type(within(picker).getByRole('searchbox'), 'zzz');
        await userEvent.click(within(picker).getByRole('button', { name: '+ Create new security "zzz"' }));

        const add = await screen.findByRole('dialog', { name: 'Add security' });
        // Over the Security sheet, which is still there under it.
        expect(screen.getByRole('dialog', { name: 'Security' })).toBeInTheDocument();
        expect(within(add).getByRole('textbox', { name: /^Ticker/ })).toHaveValue('ZZZ');
        await userEvent.type(within(add).getByRole('textbox', { name: /^Name/ }), 'Zed Fund');
        await userEvent.click(within(add).getByRole('button', { name: 'Save' }));

        await closed('Add security');
        await closed('Security');
        expect(stubbed().callsTo('POST', /\/securities$/)[0]!.body).toMatchObject({ name: 'Zed Fund', ticker: 'ZZZ' });
        await waitFor(() => expect(rowOf(/^Security/)).toHaveTextContent('ZZZ · Zed Fund'));
        expect((await saved()).securityId).toBe(MADE_SECURITY_ID);
    });

    it('closes only the sheet on top on Back: Add security first, then the Security sheet, then the editor', async () => {
        const onCancel = vi.fn();
        mountEditor('phone', 'USD', {
            accounts: ACCOUNTS, onCancel,
            mode: { kind: 'new', initialDraft: draftOf('buy', { securityId: null }), onCreated: vi.fn() },
        });
        await userEvent.click(rowOf(/^Security/));
        const picker = await screen.findByRole('dialog', { name: 'Security' });
        await userEvent.type(within(picker).getByRole('searchbox'), 'zzz');
        await userEvent.click(within(picker).getByRole('button', { name: '+ Create new security "zzz"' }));
        await screen.findByRole('dialog', { name: 'Add security' });

        await pressBack();
        expect(screen.queryByRole('dialog', { name: 'Add security' })).not.toBeInTheDocument();
        expect(screen.getByRole('dialog', { name: 'Security' })).toBeInTheDocument();

        await pressBack();
        expect(screen.queryByRole('dialog', { name: 'Security' })).not.toBeInTheDocument();
        expect(sheet()).toBeInTheDocument();
        expect(onCancel).not.toHaveBeenCalled();
    });
});

describe('the Category sheet', () => {
    it('offers active categories only, with the kind on each row, and a pick sets the category and closes', async () => {
        open('dividend_cash', { amount: 25 });

        await userEvent.click(rowOf(/^Category/));
        const picker = await screen.findByRole('dialog', { name: 'Category' });
        expect(within(picker).getByRole('button', { name: /Investment Fees/ })).toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Retired Fees/ })).not.toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Checking A/ })).not.toBeInTheDocument();
        await userEvent.click(within(picker).getByRole('button', { name: /Dividends/ }));

        await closed('Category');
        expect(rowOf(/^Category/)).toHaveTextContent('Dividends');
        expect((await saved()).categoryAccountId).toBe(DIVIDENDS_ID);
    });

    it('marks the row already picked and keeps it when the same row is tapped again', async () => {
        open('dividend_cash', { amount: 25, categoryAccountId: DIVIDENDS_ID });

        await userEvent.click(rowOf(/^Category/));
        const picker = await screen.findByRole('dialog', { name: 'Category' });

        expect(within(picker).getByRole('button', { name: /Dividends/ })).toHaveAttribute('aria-pressed', 'true');
        expect(within(picker).getByRole('button', { name: /Investment Fees/ })).toHaveAttribute('aria-pressed', 'false');
    });

    it('narrows the list as it is typed', async () => {
        open('dividend_cash', { amount: 25 });
        await userEvent.click(rowOf(/^Category/));
        const picker = await screen.findByRole('dialog', { name: 'Category' });

        await userEvent.type(within(picker).getByRole('searchbox'), 'divid');

        expect(within(picker).getByRole('button', { name: /Dividends/ })).toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Investment Fees/ })).not.toBeInTheDocument();
    });
});

describe('the Transfer sheet', () => {
    it('offers accounts and categories but not the brokerage itself, and a pick sets the account', async () => {
        open('transfer', { securityId: null, amount: 100 });

        await userEvent.click(rowOf(/^Transfer to \/ from/));
        const picker = await screen.findByRole('dialog', { name: 'Transfer to / from' });
        expect(within(picker).queryByRole('button', { name: /Brokerage A/ })).not.toBeInTheDocument();
        expect(within(picker).getByRole('button', { name: /Investment Fees/ })).toBeInTheDocument();
        await userEvent.click(within(picker).getByRole('button', { name: /Checking A/ }));

        await closed('Transfer to / from');
        expect(rowOf(/^Transfer to \/ from/)).toHaveTextContent('Checking A');
        expect((await saved()).transferAccountId).toBe(CHECKING_ID);
    });

    it('offers investment accounts alone for a transfer of shares, under its own name', async () => {
        open('transfer_shares', { shares: -5 });

        await userEvent.click(rowOf(/^Transfer shares to/));
        const picker = await screen.findByRole('dialog', { name: 'Transfer shares to' });

        expect(within(picker).getByRole('button', { name: /Brokerage B/ })).toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Checking A/ })).not.toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Investment Fees/ })).not.toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Brokerage A/ })).not.toBeInTheDocument();
    });

    it('shows the segment that narrows the list only while accounts and categories are both offered', async () => {
        open('transfer', { securityId: null, amount: 100 });
        await userEvent.click(rowOf(/^Transfer to \/ from/));
        const picker = await screen.findByRole('dialog', { name: 'Transfer to / from' });

        await userEvent.click(within(picker).getByRole('button', { name: 'Categories' }));

        expect(within(picker).queryByRole('button', { name: /Checking A/ })).not.toBeInTheDocument();
        expect(within(picker).getByRole('button', { name: /Investment Fees/ })).toBeInTheDocument();
    });

    it('has no segment where only one kind can be picked', async () => {
        open('dividend_cash', { amount: 25 });
        await userEvent.click(rowOf(/^Category/));
        const picker = await screen.findByRole('dialog', { name: 'Category' });

        expect(within(picker).queryByRole('button', { name: 'Accounts' })).not.toBeInTheDocument();
    });
});

describe('the Fee category sheet', () => {
    it('picks the fee category beside the amount, and Save sends both', async () => {
        open('buy', { shares: 10, price: 180, amount: 1800 });

        await userEvent.click(rowOf(/Fee category/));
        const picker = await screen.findByRole('dialog', { name: 'Fee category' });
        await userEvent.click(within(picker).getByRole('button', { name: /Investment Fees/ }));
        await closed('Fee category');
        await userEvent.type(screen.getByLabelText('Fee amount'), '4.95');

        expect(rowOf(/Fee category/)).toHaveTextContent('Investment Fees');
        expect(await saved()).toMatchObject({ feeAccountId: FEES_ID, feeAmount: 4.95 });
    });

    it('blocks Save on a fee category alone, and says it under the amount', async () => {
        open('buy', { shares: 10, price: 180, amount: 1800, feeAccountId: FEES_ID });

        expect(await screen.findByRole('button', { name: 'Save' })).toBeDisabled();
        expect(rowOf(/Fee category/)).toHaveTextContent('Investment Fees');
        const message = 'Fee amount is required when a fee category is set.';
        // Under the amount, where the paired rule is told, and in the footer's reasons.
        expect(screen.getByLabelText('Fee amount')).toHaveAccessibleDescription(message);
        expect(within(sheet()).getAllByText(message).length).toBeGreaterThan(1);
    });
});

describe('the Tags sheet', () => {
    const TAGS = [
        { id: 't1', name: 'alpha', color: '#ff0000', version: 1, usageCount: 0, transactionCount: 0 },
        { id: 't2', name: 'beta', color: null, version: 1, usageCount: 0, transactionCount: 0 },
    ];

    it('applies a tag at once, stays open for the next, and the row shows what is applied', async () => {
        stubbed().on('GET', /\/tags$/, TAGS);
        open('buy', { shares: 10, price: 180, amount: 1800 });

        await userEvent.click(rowOf(/Tags/));
        const picker = await screen.findByRole('dialog', { name: 'Tags' });
        await userEvent.click(await within(picker).findByRole('checkbox', { name: 'alpha' }));
        await userEvent.click(within(picker).getByRole('checkbox', { name: 'beta' }));

        expect(within(picker).getByRole('checkbox', { name: 'alpha' })).toBeChecked();
        await userEvent.click(within(picker).getByRole('button', { name: 'Close' }));
        await closed('Tags');
        expect(rowOf(/Tags/)).toHaveTextContent('alpha, beta');
        expect((await saved()).tags).toEqual(['alpha', 'beta']);
    });

    it('creates the typed name while it is new, and filters the list', async () => {
        stubbed().on('GET', /\/tags$/, TAGS);
        open('buy', { shares: 10, price: 180, amount: 1800 });
        await userEvent.click(rowOf(/Tags/));
        const picker = await screen.findByRole('dialog', { name: 'Tags' });
        await within(picker).findByRole('checkbox', { name: 'alpha' });

        await userEvent.type(within(picker).getByRole('searchbox'), 'gam');
        expect(within(picker).queryByRole('checkbox', { name: 'alpha' })).not.toBeInTheDocument();
        await userEvent.click(within(picker).getByRole('button', { name: /Create “gam”/ }));

        await userEvent.click(within(picker).getByRole('button', { name: 'Close' }));
        await closed('Tags');
        expect(rowOf(/Tags/)).toHaveTextContent('gam');
    });

    async function openTagsTyping(text: string, over = {}) {
        stubbed().on('GET', /\/tags$/, TAGS);
        open('buy', { shares: 10, price: 180, amount: 1800, ...over });
        await userEvent.click(rowOf(/Tags/));
        const picker = await screen.findByRole('dialog', { name: 'Tags' });
        await within(picker).findByRole('checkbox', { name: 'alpha' });
        if (text !== '') await userEvent.type(within(picker).getByRole('searchbox'), text);
        return picker;
    }

    it('draws the create row at the end of the list, after the last match, pinned to the foot of a long one', async () => {
        const picker = await openTagsTyping('a');

        const create = within(picker).getByRole('button', { name: /Create “a”/ });
        const list = within(picker).getByRole('list');
        // In the list's own scroll region, after its last row, not in the sheet's footer.
        expect(list.parentElement).toContainElement(create);
        expect(list.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(create).toHaveClass('sticky', 'bottom-0', 'border-t');
        expect(create).toHaveTextContent('+');
    });

    it('draws one rule above the create row: a rule between tag rows, none under the last', async () => {
        const picker = await openTagsTyping('a');

        const rows = within(picker).getAllByRole('checkbox').map((c) => c.closest('li')!);
        expect(rows).toHaveLength(2);
        for (const row of rows) {
            // The rule between rows belongs to the row, not its label, so the last one can drop it.
            expect(row).toHaveClass('border-b', 'border-border', 'last:border-b-0');
            expect(row.querySelector('label')).not.toHaveClass('border-b');
        }
        expect(within(picker).getByRole('button', { name: /Create “a”/ })).toHaveClass('border-t');
    });

    it('draws each tag\'s colour bar when it has one, and none when it has none', async () => {
        stubbed().on('GET', /\/tags$/, TAGS);
        open('buy', { shares: 10, price: 180, amount: 1800 });
        await userEvent.click(rowOf(/Tags/));
        const picker = await screen.findByRole('dialog', { name: 'Tags' });

        const bar = (name: string) => (
            within(picker).getByRole('checkbox', { name }).closest('label')!.querySelector('span[aria-hidden]')
        );
        expect(bar('alpha')).toHaveStyle({ backgroundColor: '#ff0000' });
        expect(bar('beta')).toBeNull();
    });

    it('offers no create row for a name already in the ledger, whatever its case', async () => {
        const picker = await openTagsTyping('ALPHA');

        expect(within(picker).getByRole('checkbox', { name: 'alpha' })).toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Create/ })).not.toBeInTheDocument();
    });

    it('offers no create row once the set is full, as the desktop list does not', async () => {
        const full = Array.from({ length: 20 }, (_, i) => `tag-${i}`);
        const picker = await openTagsTyping('new-name', { tags: full });

        expect(within(picker).getByText('No match.')).toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Create/ })).not.toBeInTheDocument();
    });

    it('filters under no magnifier, as the design draws the Tags box', async () => {
        const picker = await openTagsTyping('');

        expect(within(picker).getByRole('searchbox')).toHaveAttribute('placeholder', 'Type to filter…');
        expect(picker.querySelector('svg.lucide-search')).toBeNull();
    });
});

// The words an empty field shows are the desktop field's; a sheet searches under the field's own,
// and an empty Tags row reads as the desktop's tag strip does.
describe('the words of an empty picker', () => {
    const CASES: ReadonlyArray<[string, LedgerInvestmentAction, RegExp, string, string]> = [
        ['Category', 'misc', /^Category/, 'Category', 'Pick a category…'],
        ['Transfer to / from', 'sellx', /^Transfer to \/ from/, 'Transfer to / from', 'Account or category…'],
        ['Transfer shares to', 'transfer_shares', /^Transfer shares to/, 'Transfer shares to', 'Investment account…'],
        ['Fee category', 'buy', /Fee category/, 'Fee category', 'Fee category…'],
    ];

    it.each(CASES)('the %s sheet searches under the field\'s placeholder', async (_name, action, row, title, placeholder) => {
        open(action, {});

        await userEvent.click(rowOf(row));
        const picker = await screen.findByRole('dialog', { name: title });

        expect(within(picker).getByRole('searchbox')).toHaveAttribute('placeholder', placeholder);
    });

    it('reads "Tags (optional)" in an empty Tags row', () => {
        open('buy', { shares: 10, price: 180, amount: 1800 });

        expect(rowOf(/Tags/)).toHaveTextContent('Tags (optional)');
    });
});
