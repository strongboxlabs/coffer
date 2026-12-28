import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountDetail, AccountSummary } from '@/lib/types';

import { MONEY_CASES } from '../accountEditorContractFixtures';
import { AccountEditorDialog } from '../AccountEditorDialog';
import { AccountEditorSheet } from './AccountEditorSheet';

/**
 * The account editor sheet's write contract, mocked at `fetch`, over standards 5.2.1's boundary
 * matrix and the production shapes (accountEditorContractFixtures.ts): the figure a person types
 * in a 0-, a 2- or a 3-place currency is sent at that currency's places, half away from zero. The
 * desktop dialog holds the same expectations over the same fixtures
 * (AccountEditorDialog.contract.test.tsx), and the last block here renders both over one stub and
 * holds their request bodies equal. Every name and figure is synthetic.
 */

const LEDGER = 'ledger-1';
const ACCOUNTS_URL = /\/accounts$/;
const ONE_URL = /\/accounts\/a1$/;
const PREVIEW_URL = /\/accounts\/loan-payment-preview$/;

const summary: AccountSummary = {
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking A', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 2,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null,
};

const detail: AccountDetail = {
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking A', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 3,
    institutionName: null, accountNumber: null, routingNumber: null, accountUrl: null, notes: 'Notes A',
    openingBalance: 0, openedOn: null, taxStatus: null, countsInNetWorth: true, loanTerms: null,
    managedReminder: null,
};

let stub: FetchStub;

function newClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

function renderSheet(account: AccountSummary | null) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const qc = newClient();
    render(
        <QueryClientProvider client={qc}>
            <AccountEditorSheet ledgerId={LEDGER} account={account} onClose={onClose} onSaved={onSaved} />
        </QueryClientProvider>,
    );
    return { onClose, onSaved, qc };
}

function renderDialog(account: AccountSummary | null) {
    const qc = newClient();
    return render(
        <QueryClientProvider client={qc}>
            <AccountEditorDialog ledgerId={LEDGER} account={account} onClose={() => {}} onSaved={() => {}} />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }])
        .on('POST', PREVIEW_URL, { periodicPayment: 1, escrowAmount: 0, totalPayment: 1 })
        .on('POST', ACCOUNTS_URL, summary)
        .on('GET', ACCOUNTS_URL, [])
        .on('GET', ONE_URL, detail)
        .on('PATCH', ONE_URL, { becameTwoAmount: 0 });
});
afterEach(() => { vi.unstubAllGlobals(); });

const posts = () => stub.callsTo('POST', ACCOUNTS_URL);
const patches = () => stub.callsTo('PATCH', ONE_URL);

type User = ReturnType<typeof userEvent.setup>;

/** The details are read and seeded into the fields: only then may the test type, or the seed
 *  would replace what it typed. */
async function seeded() {
    await waitFor(() => expect(screen.getByLabelText('Notes')).toHaveValue('Notes A'));
}

/** Types into a field, replacing what it held. */
async function fill(user: User, label: string, text: string) {
    const field = screen.getByLabelText(label);
    await user.clear(field);
    await user.type(field, text);
}

/** A figure with a sign: the phone's keypad has no minus, so the key is pressed first. */
async function fillSigned(user: User, label: string, typed: string) {
    if (typed.startsWith('-')) {
        await user.click(screen.getByRole('button', { name: `${label} sign: positive` }));
        await fill(user, label, typed.slice(1));
    } else {
        await fill(user, label, typed);
    }
}

/** Opens a picker row's sheet and takes the row. */
async function choose(user: User, row: RegExp, sheetTitle: string, option: RegExp) {
    await user.click(screen.getByRole('button', { name: row }));
    const sheet = await screen.findByRole('dialog', { name: sheetTitle });
    await user.click(within(sheet).getByRole('button', { name: option }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: sheetTitle })).toBeNull());
}

const currencyRow = /^Currency/;
const currencyOption = (code: string) => new RegExp(`^${code}( ·|$)`);

describe('AccountEditorSheet: the figures it writes, over the boundary matrix', () => {
    it.each(MONEY_CASES)('create: the opening balance, $name ($typed -> $sent)', async ({ currency, typed, sent }) => {
        const user = userEvent.setup({ delay: null });
        renderSheet(null);
        await user.type(screen.getByLabelText('Name'), 'Checking A');
        await choose(user, currencyRow, 'Currency', currencyOption(currency));
        await fillSigned(user, 'Opening balance', typed);
        await user.click(screen.getByRole('button', { name: 'Create' }));

        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]!.body).toMatchObject({ name: 'Checking A', currencyCode: currency, openingBalance: sent });
    });

    it.each(MONEY_CASES)('edit: the opening balance, $name ($typed -> $sent)', async ({ currency, typed, sent }) => {
        stub.on('GET', ONE_URL, { ...detail, currencyCode: currency });
        const user = userEvent.setup({ delay: null });
        renderSheet({ ...summary, currencyCode: currency });
        await seeded();
        await fillSigned(user, 'Opening balance', typed);
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ currencyCode: currency, openingBalance: sent, version: 3 });
    });

    it.each(MONEY_CASES)('create a loan: principal, escrow and a fixed payment, $name ($typed -> $sent)', async ({ currency, typed, sent }) => {
        const user = userEvent.setup({ delay: null });
        renderSheet(null);
        await user.type(screen.getByLabelText('Name'), 'Loan C');
        await choose(user, /^Type/, 'Type', /^Loan$/);
        await choose(user, currencyRow, 'Currency', currencyOption(currency));
        await fill(user, 'Original principal', typed);
        await fill(user, 'Annual rate %', '4');
        await fill(user, 'Term (payments)', '360');
        await fill(user, 'Escrow amount', typed);
        await user.click(screen.getByRole('button', { name: 'Fixed amount' }));
        await fill(user, 'Fixed payment amount', typed);

        // A principal that rounds to 0 is refused: the reason is printed and Create stays off.
        if (sent <= 0) {
            expect(await screen.findByText(/Loan terms are incomplete/)).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
            expect(posts()).toHaveLength(0);
            return;
        }
        await user.click(screen.getByRole('button', { name: 'Create' }));
        await waitFor(() => expect(posts()).toHaveLength(1));
        const terms = (posts()[0]!.body as { loanTerms: Record<string, unknown> }).loanTerms;
        expect(terms).toMatchObject({
            originalPrincipal: sent, escrowAmount: sent, fixedPayment: sent,
            annualInterestRate: 4, paymentCount: 360, paymentsPerYear: 12, paymentIsComputed: false,
        });
    });
});

describe('AccountEditorSheet: a seeded figure is sent as stored', () => {
    it('keeps the digits a stored opening balance carries beyond its currency\'s places', async () => {
        stub.on('GET', ONE_URL, { ...detail, openingBalance: 1.2345678 });
        renderSheet(summary);
        await seeded();
        expect(screen.getByLabelText('Opening balance')).toHaveValue(1.2345678);
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ openingBalance: 1.2345678 });
    });

    it('shows a stored negative opening balance as its size under a negative key, and sends it back unchanged', async () => {
        stub.on('GET', ONE_URL, { ...detail, openingBalance: -12.34 });
        renderSheet(summary);
        await seeded();
        await waitFor(() => expect(screen.getByLabelText('Opening balance')).toHaveValue(12.34));
        expect(screen.getByRole('button', { name: 'Opening balance sign: negative' })).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ openingBalance: -12.34 });
    });

    it('seeds a new account\'s opening balance as the desktop does: zero, on the positive key', async () => {
        renderSheet(null);

        expect(screen.getByLabelText('Opening balance')).toHaveValue(0);
        expect(screen.getByRole('button', { name: 'Opening balance sign: positive' })).toBeInTheDocument();
    });
});

describe('AccountEditorSheet: request bodies equal the dialog\'s', () => {
    /** Renders the editor, fills it as `act` says, saves, and returns the one body it sent. */
    async function bodyOf(
        draw: 'dialog' | 'sheet', account: AccountSummary | null, act: (user: User, draw: 'dialog' | 'sheet') => Promise<void>,
    ): Promise<unknown> {
        const user = userEvent.setup({ delay: null });
        (draw === 'dialog' ? renderDialog : renderSheet)(account);
        if (account !== null) await seeded();
        await act(user, draw);
        await user.click(screen.getByRole('button', { name: account === null ? 'Create' : 'Save' }));
        const sent = account === null ? posts : patches;
        await waitFor(() => expect(sent()).toHaveLength(1));
        return sent()[0]!.body;
    }

    const setCurrency = async (user: User, draw: 'dialog' | 'sheet', code: string) => {
        if (draw === 'dialog') await user.selectOptions(screen.getByLabelText('Currency'), code);
        else await choose(user, currencyRow, 'Currency', currencyOption(code));
    };

    it('a create with an opening balance', async () => {
        const fillIt = async (user: User, draw: 'dialog' | 'sheet') => {
            await user.type(screen.getByLabelText('Name'), 'Checking A');
            await user.type(screen.getByLabelText('Institution'), 'Bank A');
            await setCurrency(user, draw, 'KWD');
            await fill(user, 'Opening balance', '12.3456');
            await fill(user, 'Website', 'https://example.test');
        };
        const dialog = await bodyOf('dialog', null, fillIt);
        cleanup();
        stub.calls.length = 0;
        const sheet = await bodyOf('sheet', null, fillIt);

        expect(sheet).toEqual(dialog);
        expect(sheet).toMatchObject({ currencyCode: 'KWD', openingBalance: 12.346 });
    });

    it('an edit of the notes, the website and the tax treatment', async () => {
        const fillIt = async (user: User, draw: 'dialog' | 'sheet') => {
            await fill(user, 'Notes', 'Notes B');
            await fill(user, 'Website', 'https://example.test');
            if (draw === 'dialog') await user.selectOptions(screen.getByLabelText('Tax treatment'), 'tax_free');
            else await choose(user, /^Tax treatment/, 'Tax treatment', /^Tax-free \(Roth\)$/);
        };
        const dialog = await bodyOf('dialog', summary, fillIt);
        cleanup();
        stub.calls.length = 0;
        const sheet = await bodyOf('sheet', summary, fillIt);

        expect(sheet).toEqual(dialog);
        expect(sheet).toMatchObject({ notes: 'Notes B', taxStatus: 'tax_free', version: 3 });
    });

    it('a loan create with every term', async () => {
        const fillIt = async (user: User, draw: 'dialog' | 'sheet') => {
            await user.type(screen.getByLabelText('Name'), 'Loan C');
            if (draw === 'dialog') await user.selectOptions(screen.getByLabelText('Type'), 'loan');
            else await choose(user, /^Type/, 'Type', /^Loan$/);
            await fill(user, 'Original principal', '123456.78');
            await fill(user, 'Annual rate %', '4.25');
            await fill(user, 'Term (payments)', '360');
            await fill(user, 'Payments / year', '12');
            await fill(user, 'First payment', '2027-01-01');
            await fill(user, 'Escrow amount', '123.45');
        };
        const dialog = await bodyOf('dialog', null, fillIt);
        cleanup();
        stub.calls.length = 0;
        const sheet = await bodyOf('sheet', null, fillIt);

        expect(sheet).toEqual(dialog);
        expect(sheet).toMatchObject({
            accountType: 'loan',
            loanTerms: { originalPrincipal: 123456.78, annualInterestRate: 4.25, escrowAmount: 123.45, paymentsPerYear: 12 },
        });
    });
});
