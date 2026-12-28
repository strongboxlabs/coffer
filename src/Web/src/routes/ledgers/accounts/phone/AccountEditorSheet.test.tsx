import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { TwoAmountDone } from '@/components/TwoAmountDone';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { formatLedgerDate } from '@/lib/dates';
import type { AccountDetail, AccountSummary } from '@/lib/types';

import { AccountEditorDialog } from '../AccountEditorDialog';
import { AccountEditorSheet } from './AccountEditorSheet';
import { DETAIL_FAILED_TEXT, TYPE_LOCKED_HINT, twoAmountLine } from './accountSheetChoices';

/**
 * The account editor sheet's behaviour on a phone, mocked at `fetch`: what it prints and holds
 * before anything is typed (the reasons, the ledger's name, the 48px fields), the choices that open
 * a sheet of their own, a failed detail read, a stale version, a refused currency change, a saved
 * one that leaves transfers keeping two amounts, and a loan's scheduled payment. The write
 * contract over the boundary matrix is AccountEditorSheet.contract.test.tsx. Every name and figure
 * is synthetic.
 */

const LEDGER = 'ledger-1';
const ONE = /\/accounts\/a1$/;
const LIST = /\/accounts$/;
const PAYMENT_REMINDER = /\/accounts\/a1\/payment-reminder$/;

const summary: AccountSummary = {
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking A', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 2,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: 'Bank A',
};

const detail = (over: Partial<AccountDetail> = {}): AccountDetail => ({
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking A', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 3,
    institutionName: 'Bank A', accountNumber: '1234', routingNumber: '5678', accountUrl: null, notes: 'Notes A',
    openingBalance: 0, openedOn: null, taxStatus: null, countsInNetWorth: true, loanTerms: null,
    managedReminder: null, ...over,
});

const category = (id: string, name: string): AccountSummary => ({
    ...summary, id, name, accountType: 'category', categoryKind: 'income', institutionName: null,
});

let stub: FetchStub;

function renderSheet(account: AccountSummary | null = summary) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    function Host() {
        const [open, setOpen] = useState(true);
        return open ? (
            <AccountEditorSheet
                ledgerId={LEDGER}
                account={account}
                onClose={() => { onClose(); setOpen(false); }}
                onSaved={onSaved}
            />
        ) : null;
    }
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: '/', component: Host })]),
        history: createMemoryHistory({ initialEntries: ['/'] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { onClose, onSaved, queryClient };
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', ONE, detail())
        .on('GET', LIST, [])
        .on('POST', LIST, summary)
        .on('PATCH', ONE, { becameTwoAmount: 0 })
        .on('POST', /\/accounts\/loan-payment-preview$/, { periodicPayment: 1, escrowAmount: 0, totalPayment: 1 });
});
afterEach(() => { vi.unstubAllGlobals(); });

const patches = () => stub.callsTo('PATCH', ONE);
const reasonsList = () => screen.queryByRole('list', { name: 'Why this cannot be saved' });

/** The edit sheet once its details have been read and seeded. */
async function loaded() {
    await screen.findByRole('heading', { name: 'Edit Checking A' });
    await waitFor(() => expect(screen.getByLabelText('Account number')).toHaveValue('1234'));
}

describe('AccountEditorSheet: what it prints before anything is typed', () => {
    it('prints the reason Save is off from the first paint, keeps Create off, and clears it as the name is typed', async () => {
        renderSheet(null);

        const heading = await screen.findByRole('heading', { name: 'New account' });
        expect(heading).toBeInTheDocument();
        expect(within(reasonsList()!).getByText('Name is required.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
        await userEvent.type(screen.getByLabelText('Name'), 'Checking A');

        expect(reasonsList()).toBeNull();
        expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
    });

    it('prints every reason for a loan: the name and the terms', async () => {
        renderSheet(null);
        await userEvent.click(await screen.findByRole('button', { name: /^Type/ }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Type' })).getByRole('button', { name: 'Loan' }));

        await waitFor(() => expect(within(reasonsList()!).getAllByRole('listitem')).toHaveLength(2));
        expect(within(reasonsList()!).getByText(/Loan terms are incomplete/)).toBeInTheDocument();
    });

    it('names the ledger under the title, on a create and on an edit', async () => {
        renderSheet(null);
        expect(await screen.findByText('Ledger A')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'New account' }).parentElement).toHaveTextContent('Ledger A');
    });

    it('names the ledger under the title on an edit too, not the account', async () => {
        renderSheet();
        await loaded();

        const header = screen.getByRole('heading', { name: 'Edit Checking A' }).parentElement!;
        expect(header).toHaveTextContent('Ledger A');
    });

    it('draws the sections in the desktop order, under their captions', async () => {
        renderSheet();
        await loaded();

        expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Identity', 'Details']);
        const fields = ['Name', 'Type', 'Institution', 'Account number', 'Routing number', 'Tax treatment', 'Currency',
            'Opening balance', 'Opened on', 'Website', 'Notes'];
        const positions = fields.map((f) => {
            const el = screen.queryByLabelText(f) ?? screen.getByText(f, { selector: 'label, span' });
            return el;
        });
        for (let i = 1; i < positions.length; i += 1) {
            expect(positions[i - 1]!.compareDocumentPosition(positions[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
    });

    it('draws every field at the phone\'s 48px, and the count-in-net-worth row at 44px', async () => {
        renderSheet();
        await loaded();

        expect(screen.getByLabelText('Name').className).toContain('h-control-48px');
        expect(screen.getByLabelText('Website').className).toContain('h-control-48px');
        expect(screen.getByLabelText('Opening balance').className).toContain('h-control-48px');
        expect(screen.getByRole('button', { name: /^Currency/ }).className).toContain('h-control-48px');
        expect(screen.getByRole('checkbox', { name: 'Count in net worth' }).closest('label')!.className)
            .toContain('min-h-control-44px');
    });
});

describe('AccountEditorSheet: the choices that open a sheet', () => {
    it('shows the account type as read-only on an edit, with its reason under it', async () => {
        renderSheet();
        await loaded();

        const type = screen.getByLabelText('Type');
        expect(type).toHaveValue('Bank');
        expect(type).toBeDisabled();
        expect(screen.getByText("Account type can't be changed after creation")).toBeInTheDocument();
    });

    it('picks a currency by typing in the sheet, under Most used and All currencies, and sends it', async () => {
        const user = userEvent.setup({ delay: null });
        renderSheet();
        await loaded();
        await user.click(screen.getByRole('button', { name: /^Currency/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Currency' });

        expect(within(sheet).getAllByRole('heading', { level: 3 }).map((h) => h.textContent))
            .toEqual(['Most used', 'All currencies']);
        await user.type(within(sheet).getByRole('searchbox'), 'euro');
        await user.click(within(sheet).getByRole('button', { name: /^EUR/ }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Currency' })).toBeNull());
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ currencyCode: 'EUR' });
    });

    it('opens the tax treatment sheet with the desktop\'s five options, and sends the one picked', async () => {
        const user = userEvent.setup({ delay: null });
        renderSheet();
        await loaded();
        await user.click(screen.getByRole('button', { name: /^Tax treatment/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Tax treatment' });

        const options = within(sheet).getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'));
        expect(options.map((b) => b.textContent?.replace('✓', ''))).toEqual([
            '(unspecified)', 'Taxable', 'Tax-deferred (401k, IRA)', 'Tax-free (Roth)', 'Other (529, HSA)',
        ]);
        await user.click(within(sheet).getByRole('button', { name: 'Tax-deferred (401k, IRA)' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ taxStatus: 'tax_deferred' });
    });

    it('leaves Count in net worth with its help text, and sends the box as ticked', async () => {
        const user = userEvent.setup({ delay: null });
        renderSheet();
        await loaded();
        const box = screen.getByRole('checkbox', { name: 'Count in net worth' });

        expect(box).toBeChecked();
        expect(box).toHaveAccessibleDescription(/Its balance stays in its register/);
        await user.click(box);
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ countsInNetWorth: false });
    });

    describe('an investment account\'s default categories', () => {
        const investment: AccountSummary = { ...summary, accountType: 'investment', name: 'Brokerage A' };

        async function loadedInvestment(over: Partial<AccountDetail> = {}) {
            stub
                .on('GET', ONE, detail({ accountType: 'investment', name: 'Brokerage A', ...over }))
                .on('GET', LIST, [category('cat1', 'Dividends A'), category('cat2', 'Fees A')]);
            renderSheet(investment);
            await screen.findByRole('heading', { name: 'Edit Brokerage A' });
            await waitFor(() => expect(screen.getByLabelText('Account number')).toHaveValue('1234'));
        }

        it('opens the category sheet from each row, and sends the pair the sheet holds', async () => {
            const user = userEvent.setup({ delay: null });
            await loadedInvestment();
            await user.click(screen.getByRole('button', { name: /^Dividend category/ }));
            await user.click(within(await screen.findByRole('dialog', { name: 'Dividend category' }))
                .getByRole('button', { name: /Dividends A/ }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Dividend category' })).toBeNull());
            await user.click(screen.getByRole('button', { name: /^Fee category/ }));
            await user.click(within(await screen.findByRole('dialog', { name: 'Fee category' }))
                .getByRole('button', { name: /Fees A/ }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Fee category' })).toBeNull());
            await user.click(screen.getByRole('button', { name: 'Save' }));

            await waitFor(() => expect(patches()).toHaveLength(1));
            expect(patches()[0]!.body).toMatchObject({
                defaults: { dividendCategoryId: 'cat1', feeCategoryId: 'cat2' },
            });
        });

        it('clears a stored default with its Clear, which a sheet row cannot', async () => {
            const user = userEvent.setup({ delay: null });
            await loadedInvestment({ defaults: { dividendCategoryId: 'cat1', feeCategoryId: 'cat2' } });
            await user.click(await screen.findByRole('button', { name: 'Clear Dividend category' }));
            await user.click(screen.getByRole('button', { name: 'Save' }));

            await waitFor(() => expect(patches()).toHaveLength(1));
            expect(patches()[0]!.body).toMatchObject({
                defaults: { dividendCategoryId: null, feeCategoryId: 'cat2' },
            });
        });
    });
});

describe('AccountEditorSheet: a failed read of the details', () => {
    it('says so at the top with Try again, keeps Save off with the reason in the footer, and recovers on a retry', async () => {
        let healthy = false;
        stub.on('GET', ONE, () => (healthy ? detail() : problem(500, 'Boom.')));
        const user = userEvent.setup({ delay: null });
        renderSheet();

        const retry = await screen.findByRole('button', { name: 'Try again' });
        expect(screen.getAllByText(DETAIL_FAILED_TEXT).length).toBeGreaterThanOrEqual(1);
        expect(within(reasonsList()!).getByText(DETAIL_FAILED_TEXT)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        expect(retry.className).toContain('h-control-48px');
        healthy = true;
        await user.click(retry);

        await waitFor(() => expect(screen.getByLabelText('Account number')).toHaveValue('1234'));
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
        expect(patches()).toHaveLength(0);
    });

    it('says what the desktop dialog says, word for word', () => {
        expect(DETAIL_FAILED_TEXT).toBe('Could not load this account’s details, so it cannot be saved until they have been.');
    });
});

describe('AccountEditorSheet: saving', () => {
    it('reads Saving… on the held press and refuses a second one', async () => {
        let release: (v: unknown) => void = () => {};
        stub.on('PATCH', ONE, () => new Promise((resolve) => { release = resolve; }));
        const user = userEvent.setup({ delay: null });
        renderSheet();
        await loaded();
        await user.click(screen.getByRole('button', { name: 'Save' }));

        const saving = await screen.findByRole('button', { name: 'Saving…' });
        expect(saving).toHaveAttribute('aria-disabled', 'true');
        await user.click(saving);
        expect(patches()).toHaveLength(1);
        release({ becameTwoAmount: 0 });
    });

    it('closes on a saved edit and tells the host', async () => {
        const user = userEvent.setup({ delay: null });
        const { onClose, onSaved } = renderSheet();
        await loaded();
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('prints the server\'s refusal above Cancel and Save, and keeps the sheet open on the draft', async () => {
        stub.on('PATCH', ONE, problem(422, 'That name is taken.'));
        const user = userEvent.setup({ delay: null });
        const { onClose } = renderSheet();
        await loaded();
        await user.type(screen.getByLabelText('Website'), 'https://example.test');
        await user.click(screen.getByRole('button', { name: 'Save' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('That name is taken.');
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByLabelText('Website')).toHaveValue('https://example.test');
    });

    it('stacks the footer: Cancel and Save are 48px buttons in one row under the reasons', async () => {
        renderSheet();
        await loaded();

        for (const name of ['Cancel', 'Save']) {
            expect(screen.getByRole('button', { name }).className).toContain('h-control-48px');
        }
    });
});

describe('AccountEditorSheet: a save refused for a stale version, drawn as a sheet', () => {
    const MOVED_ON = detail({
        version: 5, name: 'Current Name', institutionName: 'Current Bank', currencyCode: 'EUR',
        accountNumber: '9999', routingNumber: '1111', notes: 'Current notes',
    });
    const conflict = problem(409, 'This account was changed by someone else.', 'accounts-version-conflict',
        { entity: 'accounts', entityId: 'a1', currentVersion: 5, current: MOVED_ON });

    async function refused() {
        stub.on('PATCH', ONE, conflict);
        const user = userEvent.setup({ delay: null });
        const rendered = renderSheet();
        await loaded();
        const name = screen.getByLabelText('Name');
        await user.clear(name);
        await user.type(name, 'My Name');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        return { ...rendered, dialog, user };
    }

    it('asks in a bottom sheet', async () => {
        const { dialog } = await refused();

        expect(dialog.className).toContain('rounded-t-lg');
    });

    it('Use current takes every field from the account as it is now and sends nothing', async () => {
        const { dialog, user, onClose } = await refused();
        await user.click(within(dialog).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while/ })).toBeNull());
        expect(screen.getByLabelText('Name')).toHaveValue('Current Name');
        expect(screen.getByLabelText('Institution')).toHaveValue('Current Bank');
        expect(screen.getByRole('button', { name: /^Currency/ })).toHaveTextContent('EUR');
        expect(screen.getByLabelText('Account number')).toHaveValue('9999');
        expect(screen.getByLabelText('Notes')).toHaveValue('Current notes');
        expect(patches()).toHaveLength(1);
        expect(onClose).not.toHaveBeenCalled();

        stub.on('PATCH', ONE, { becameTwoAmount: 0 });
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(patches()).toHaveLength(2));
        expect(patches()[1]!.body).toMatchObject({ name: 'Current Name', notes: 'Current notes', version: 5 });
    });

    it('Keep mine resends the edit at the current version', async () => {
        const { dialog, user, onClose } = await refused();
        stub.on('PATCH', ONE, { becameTwoAmount: 0 });
        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(patches()).toHaveLength(2);
        expect(patches()[1]!.body).toMatchObject({ name: 'My Name', version: 5 });
    });
});

describe('AccountEditorSheet: a currency change', () => {
    it('links each transaction a refused change was merged into, each in a 44px row of the footer', async () => {
        stub.on('PATCH', ONE, problem(422, 'A transfer would end up with two amounts that differ.', 'relabel-pair-not-representable', {
            count: 2,
            mergedInto: [
                { headerId: 'h1', accountId: 'a2', account: 'Account B', date: '2026-03-02', payee: 'Payee A', hidden: false },
                { headerId: 'h2', accountId: 'a1', account: 'Account A', date: '2026-03-04', payee: null, hidden: true },
            ],
        }));
        const user = userEvent.setup({ delay: null });
        renderSheet();
        await loaded();
        await user.click(screen.getByRole('button', { name: /^Currency/ }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Currency' })).getByRole('button', { name: /^EUR/ }));
        await user.click(screen.getByRole('button', { name: 'Save' }));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('A transfer would end up with two amounts that differ.');
        expect(screen.getByText('Merged into:')).toBeInTheDocument();
        const links = screen.getAllByRole('link');
        expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
            [`Account B · ${formatLedgerDate('2026-03-02')} · Payee A`, `/ledgers/${LEDGER}/accounts/a2?focus=h1`],
            [`Account A · ${formatLedgerDate('2026-03-04')}`, `/ledgers/${LEDGER}/accounts/a1?focus=h2&status=hidden`],
        ]);
        expect(links[0]!.parentElement!.className).toContain('min-h-control-44px');
    });

    it('replaces the form with the two-amount line and one Done, the title staying', async () => {
        stub.on('PATCH', ONE, { becameTwoAmount: 2 });
        const user = userEvent.setup({ delay: null });
        const { onClose } = renderSheet();
        await loaded();
        await user.click(screen.getByRole('button', { name: /^Currency/ }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Currency' })).getByRole('button', { name: /^EUR/ }));
        await user.click(screen.getByRole('button', { name: 'Save' }));

        const line = await screen.findByRole('status');
        expect(line).toHaveTextContent("2 transfers now keep two amounts, one in each account's currency.");
        expect(screen.getByRole('heading', { name: 'Edit Checking A' })).toBeInTheDocument();
        expect(screen.queryByLabelText('Name')).toBeNull();
        const done = screen.getByRole('button', { name: 'Done' });
        expect(done).toHaveFocus();
        expect(done.className).toContain('h-control-48px');
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
        expect(onClose).not.toHaveBeenCalled();
        await user.click(done);

        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it.each([1, 2, 9])('says the line as the desktop\'s TwoAmountDone does, for %i', (count) => {
        render(<TwoAmountDone count={count} onDone={() => {}} />);

        expect(screen.getByRole('status')).toHaveTextContent(twoAmountLine(count));
    });
});

describe('AccountEditorSheet: a loan', () => {
    const loan: AccountSummary = { ...summary, accountType: 'loan', name: 'Loan A' };
    const terms = {
        originalPrincipal: 100000, annualInterestRate: 4, points: 0, paymentCount: 360, paymentsPerYear: 12,
        escrowAmount: 0, firstPaymentDate: null, interestAccountId: null, escrowAccountId: null,
        paymentIsComputed: true, fixedPayment: null,
    };

    async function loadedLoan(over: Partial<AccountDetail> = {}) {
        stub.on('GET', ONE, detail({ accountType: 'loan', name: 'Loan A', loanTerms: terms, ...over }));
        renderSheet(loan);
        await screen.findByRole('heading', { name: 'Edit Loan A' });
        await waitFor(() => expect(screen.getByLabelText('Annual rate %')).toHaveValue('4'));
    }

    it('draws Loan terms under Details, in the desktop order and words', async () => {
        await loadedLoan();

        expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent))
            .toEqual(['Identity', 'Details', 'Loan terms']);
        const labels = ['Original principal', 'Annual rate %', 'Term (payments)', 'Payments / year', 'First payment',
            'Escrow amount', 'Interest category', 'Escrow account', 'Payment'];
        const els = labels.map((l) => screen.queryByLabelText(l) ?? screen.getByText(l, { selector: 'span, label' }));
        for (let i = 1; i < els.length; i += 1) {
            expect(els[i - 1]!.compareDocumentPosition(els[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
    });

    it('chooses Computed or Fixed on a 44px bar, and shows the fixed amount only for Fixed', async () => {
        const user = userEvent.setup({ delay: null });
        await loadedLoan();
        const computed = screen.getByRole('button', { name: 'Computed (amortized)' });

        expect(computed).toHaveAttribute('aria-pressed', 'true');
        expect(computed.className).toContain('h-control-44px');
        expect(screen.queryByLabelText('Fixed payment amount')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Fixed amount' }));

        expect(screen.getByLabelText('Fixed payment amount')).toBeInTheDocument();
    });

    it('prints the estimated payment under the terms at the note size', async () => {
        stub.on('POST', /\/accounts\/loan-payment-preview$/, { periodicPayment: 477.42, escrowAmount: 0, totalPayment: 477.42 });
        await loadedLoan();

        const note = await screen.findByText(/Estimated payment:/, undefined, { timeout: 3000 });
        expect(note).toHaveTextContent('Estimated payment: $477.42/period ($477.42 P&I)');
        expect(note.className).toContain('text-[0.8125rem]');
    });

    it('shows a managed reminder as its cadence, next due and Managed chip, with the desktop\'s note', async () => {
        await loadedLoan({ managedReminder: { reminderId: 'r1', rrule: 'FREQ=MONTHLY;BYMONTHDAY=5', nextDue: '2027-01-05' } });

        expect(screen.getByText('Monthly (day 5)')).toBeInTheDocument();
        expect(screen.getByText(/next 2027-01-05/)).toBeInTheDocument();
        expect(screen.getByText('Managed')).toBeInTheDocument();
        expect(screen.getByText(/Manage or delete it on the Reminders page\./)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Set up scheduled payment' })).toBeNull();
    });

    it('sets a scheduled payment up from the Pays from row and the first date, and holds the button until both are given', async () => {
        const user = userEvent.setup({ delay: null });
        stub
            .on('GET', LIST, [{ ...summary, id: 'b9', name: 'Checking B' }])
            .on('POST', PAYMENT_REMINDER, { reminderId: 'r9' });
        await loadedLoan();
        const setUp = screen.getByRole('button', { name: 'Set up scheduled payment' });

        expect(setUp.className).toContain('h-control-48px');
        expect(setUp).toBeDisabled();
        await user.click(screen.getByRole('button', { name: /^Pays from/ }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Pays from' })).getByRole('button', { name: /Checking B/ }));
        await waitFor(() => expect(setUp).toBeEnabled());
        await user.click(setUp);

        await waitFor(() => expect(stub.callsTo('POST', PAYMENT_REMINDER)).toHaveLength(1));
        expect(stub.callsTo('POST', PAYMENT_REMINDER)[0]!.body).toMatchObject({ sourceAccountId: 'b9' });
    });

    it('says why a scheduled payment could not be set up, in the desktop\'s words', async () => {
        const user = userEvent.setup({ delay: null });
        stub
            .on('GET', LIST, [{ ...summary, id: 'b9', name: 'Checking B' }])
            .on('POST', PAYMENT_REMINDER, problem(500, 'No.'));
        await loadedLoan();
        await user.click(screen.getByRole('button', { name: /^Pays from/ }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Pays from' })).getByRole('button', { name: /Checking B/ }));
        await user.click(screen.getByRole('button', { name: 'Set up scheduled payment' }));

        expect(await screen.findByText(/No\.|Could not set up the scheduled payment\./)).toBeInTheDocument();
    });
});

describe('AccountEditorSheet: the sentences are the dialog\'s', () => {
    // Each sentence is held against BOTH drawings, so a change to either one alone fails here.
    const SENTENCES = {
        investment: [
            'A new dividend in this account starts on it. You can still change it on each transaction.',
            'Fills in when you type a fee amount.',
            "Its balance stays in its register and in the sidebar's totals. Net worth, its history and the Net worth reports leave it out.",
        ],
        loanWithoutReminder: [
            'No scheduled auto-payment yet. Set one up and Coffer computes each payment’s split from the terms above.',
        ],
        loanWithReminder: [
            'Each payment’s split (principal · interest · escrow) is computed from these loan terms. Manage or delete it on the Reminders page.',
        ],
    } as const;

    const terms = {
        originalPrincipal: 100000, annualInterestRate: 4, points: 0, paymentCount: 360, paymentsPerYear: 12,
        escrowAmount: 0, firstPaymentDate: null, interestAccountId: null, escrowAccountId: null,
        paymentIsComputed: true, fixedPayment: null,
    };

    async function bothShow(
        account: AccountSummary, over: Partial<AccountDetail>, sentences: readonly string[],
    ) {
        for (const draw of ['dialog', 'sheet'] as const) {
            stub.on('GET', ONE, detail({ accountType: account.accountType, ...over }));
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            const ui = draw === 'dialog'
                ? <AccountEditorDialog ledgerId={LEDGER} account={account} onClose={() => {}} onSaved={() => {}} />
                : <AccountEditorSheet ledgerId={LEDGER} account={account} onClose={() => {}} onSaved={() => {}} />;
            const { unmount } = render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
            await waitFor(() => expect(screen.getByLabelText('Account number')).toHaveValue('1234'));
            for (const sentence of sentences) {
                expect(screen.getByText(sentence), `${draw}: ${sentence}`).toBeInTheDocument();
            }
            unmount();
        }
    }

    it('says the investment account\'s default-category hints and the net-worth help', async () => {
        await bothShow({ ...summary, accountType: 'investment' }, {}, SENTENCES.investment);
    });

    it('says a loan\'s scheduled-payment note, with and without a managed reminder', async () => {
        const loan = { ...summary, accountType: 'loan' };
        await bothShow(loan, { loanTerms: terms }, SENTENCES.loanWithoutReminder);
        await bothShow(loan, {
            loanTerms: terms, managedReminder: { reminderId: 'r1', rrule: 'FREQ=MONTHLY', nextDue: null },
        }, SENTENCES.loanWithReminder);
    });

    it('says the read-only Type\'s reason in the title the dialog gives it, and the failed read the way the dialog does', async () => {
        stub.on('GET', ONE, problem(500, 'Boom.'));
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={queryClient}>
                <AccountEditorDialog ledgerId={LEDGER} account={summary} onClose={() => {}} onSaved={() => {}} />
            </QueryClientProvider>,
        );

        expect(await screen.findByText(DETAIL_FAILED_TEXT)).toBeInTheDocument();
        expect(screen.getByLabelText('Type')).toHaveAttribute('title', TYPE_LOCKED_HINT);
    });
});
