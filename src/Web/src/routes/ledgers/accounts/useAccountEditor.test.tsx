import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import type { ModalPlacement } from '@/components/ui/Modal';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountDetail, AccountSummary } from '@/lib/types';

import { LOAN_TERMS_INCOMPLETE, NAME_REQUIRED } from './accountEditorModel';
import { useAccountEditor } from './useAccountEditor';

// The account editor's hook, which the desktop dialog and the phone sheet both draw: what it
// refuses and when, where its stale-version dialog sits, and that a refused press sends nothing.
// Mocked at `fetch`.

const LEDGER = 'ledger-1';
const ACCOUNTS_URL = /\/accounts$/;
const ONE_URL = /\/accounts\/a1$/;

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

function wrapper() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', ACCOUNTS_URL, [])
        .on('POST', ACCOUNTS_URL, summary)
        .on('GET', ONE_URL, detail)
        .on('PATCH', ONE_URL, { becameTwoAmount: 0 });
});
afterEach(() => { vi.unstubAllGlobals(); });

const create = () => renderHook(
    () => useAccountEditor({ ledgerId: LEDGER, account: null, onClose: () => {}, onSaved: () => {} }),
    { wrapper: wrapper() },
);

describe('useAccountEditor: titles', () => {
    it('is New account on a create and Edit <name> on an edit', () => {
        expect(create().result.current.title).toBe('New account');
        const edit = renderHook(
            () => useAccountEditor({ ledgerId: LEDGER, account: summary, onClose: () => {}, onSaved: () => {} }),
            { wrapper: wrapper() },
        );
        expect(edit.result.current.title).toBe('Edit Checking A');
    });
});

describe('useAccountEditor: refusals', () => {
    it('lists them from the first render, with no error printed until a press', () => {
        const { result } = create();
        expect(result.current.refusals).toEqual([NAME_REQUIRED]);
        expect(result.current.error).toBeNull();
    });

    it('drops the name refusal once a name is typed, and adds the loan sentence for a loan', () => {
        const { result } = create();
        act(() => result.current.setName('Loan C'));
        expect(result.current.refusals).toEqual([]);
        act(() => result.current.setAccountType('loan'));
        expect(result.current.refusals).toEqual([LOAN_TERMS_INCOMPLETE]);
        act(() => { result.current.setLtPrincipal('1000'); result.current.setLtCount('360'); });
        expect(result.current.refusals).toEqual([]);
    });

    it('a refused press prints the first refusal and sends nothing', async () => {
        const { result } = create();
        act(() => result.current.handleSave());
        expect(result.current.error).toBe(NAME_REQUIRED);
        // Typing does not clear it: it stays until the next save's result replaces it.
        act(() => result.current.setName('Checking A'));
        expect(result.current.error).toBe(NAME_REQUIRED);
        expect(stub.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    });

    it('a press with nothing refused creates the account', async () => {
        const onClose = vi.fn();
        const { result } = renderHook(
            () => useAccountEditor({ ledgerId: LEDGER, account: null, onClose, onSaved: () => {} }),
            { wrapper: wrapper() },
        );
        act(() => result.current.setName('Checking A'));
        act(() => result.current.handleSave());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(stub.callsTo('POST', ACCOUNTS_URL)[0]!.body).toMatchObject({ name: 'Checking A', accountType: 'bank' });
    });
});

// ADR-0135, sheet placement: a save refused for a stale version asks in the placement the host
// names, the centred dialog by default and a sheet on the phone.

/** The sheet's grab bar: the decorative bar every partial-height sheet draws at its top edge. */
const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

function Host({ conflictPlacement }: { conflictPlacement?: ModalPlacement }) {
    const editor = useAccountEditor({
        ledgerId: LEDGER, account: summary, onClose: () => {}, onSaved: () => {}, conflictPlacement,
    });
    return (
        <>
            <button type="button" disabled={editor.notes === ''} onClick={editor.handleSave}>save</button>
            {editor.conflictDialog}
        </>
    );
}

describe('useAccountEditor: where the stale-version dialog sits', () => {
    beforeEach(() => {
        stub.on('PATCH', ONE_URL, problem(
            409, 'This account was changed by someone else.', 'accounts-version-conflict',
            { entity: 'accounts', entityId: 'a1', currentVersion: 5, current: { ...detail, version: 5 } },
        ));
    });

    async function pressSave(placement?: ModalPlacement) {
        const Wrapper = wrapper();
        render(<Wrapper><Host conflictPlacement={placement} /></Wrapper>);
        // The details are seeded when the notes the stub carries have reached the editor.
        await waitFor(() => expect(screen.getByRole('button', { name: 'save' })).toBeEnabled());
        await userEvent.click(screen.getByRole('button', { name: 'save' }));
        return screen.findByRole('dialog', { name: /changed while you were editing/ });
    }

    it('is the centred dialog by default', async () => {
        const dialog = await pressSave();
        expect(within(dialog).getByRole('heading')).toBeInTheDocument();
        expect(grabBarOf(dialog)).toBeNull();
        expect(stub.callsTo('PATCH', ONE_URL)[0]!.body).toMatchObject({ version: 3 });
    });

    it('is a sheet when the host asks for one', async () => {
        const dialog = await pressSave('sheet');
        expect(grabBarOf(dialog)).not.toBeNull();
        expect(stub.callsTo('PATCH', ONE_URL)[0]!.body).toMatchObject({ version: 3 });
    });
});
