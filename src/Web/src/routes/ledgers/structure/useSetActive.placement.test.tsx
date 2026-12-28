import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ModalPlacement } from '@/components/ui/Modal';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { useSetActive } from './useSetActive';

// ADR-0135, sheet placement: a stale-version refusal of the active toggle opens the shared
// conflict dialog where the host asks for it. The default is the desktop's centred dialog,
// so the Accounts and Categories tabs are unchanged.

const LEDGER = 'ledger-1';
const ACTIVE_URL = /\/accounts\/a1\/active$/;

/** The sheet's grab bar: the decorative bar every partial-height sheet draws at its top edge. */
const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

function Host({ placement }: { placement?: ModalPlacement }) {
    const setActive = useSetActive(LEDGER, placement);
    return (
        <>
            <button type="button" onClick={() => setActive.mutate({ accountId: 'a1', active: false, version: 7 })}>
                toggle
            </button>
            {setActive.dialog}
        </>
    );
}

let stub: FetchStub;

function renderHost(placement?: ModalPlacement) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
        <QueryClientProvider client={qc}>
            <Host placement={placement} />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    stub = stubFetch();
    stub.on('PATCH', ACTIVE_URL, problem(
        409, 'This account was changed by someone else.', 'accounts-version-conflict',
        { entity: 'accounts', entityId: 'a1', currentVersion: 9, current: null },
    ));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('useSetActive placement', () => {
    it('opens the conflict dialog centred by default', async () => {
        renderHost();
        await userEvent.click(screen.getByRole('button', { name: 'toggle' }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        expect(within(dialog).getByRole('heading')).toBeInTheDocument();
        expect(grabBarOf(dialog)).toBeNull();
    });

    it('opens the conflict dialog as a sheet when the host asks for one', async () => {
        renderHost('sheet');
        await userEvent.click(screen.getByRole('button', { name: 'toggle' }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        expect(grabBarOf(dialog)).not.toBeNull();
        // The refusal and the version are the same either way: one PATCH, at the row's version.
        expect(stub.callsTo('PATCH', ACTIVE_URL)).toHaveLength(1);
        expect(stub.callsTo('PATCH', ACTIVE_URL)[0]!.body).toEqual({ active: false, version: 7 });
    });
});
