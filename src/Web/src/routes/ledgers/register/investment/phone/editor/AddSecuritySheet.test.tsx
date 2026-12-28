import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';

import { AddSecuritySheet } from './AddSecuritySheet';

/**
 * Add security as a phone sheet, mocked at `fetch`: its two checkbox rows are the phone's 44 px rows
 * (ADR-0132's touch-target rule), as Edit security's are, and they still write what they say. The
 * create request held equal to the desktop dialog's is covered where the sheet opens over the Security
 * sheet (InvestmentTxnEditorSheet.pickers.test.tsx). Every name is synthetic.
 */

let stub: FetchStub;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => { vi.unstubAllGlobals(); });

const LEDGER = '00000000-0000-0000-0000-0000000000aa';
const CREATE = /\/securities$/;

function renderSheet(props: { initialTicker?: string; initialName?: string } = {}) {
    const onCreated = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
        <QueryClientProvider client={queryClient}>
            <AddSecuritySheet ledgerId={LEDGER} onClose={vi.fn()} onCreated={onCreated} {...props} />
        </QueryClientProvider>,
    );
    return { onCreated, user: userEvent.setup({ delay: null }) };
}

describe('AddSecuritySheet: the checkbox rows', () => {
    it('draws Public quote symbol and Auto-update prices as teal boxes on 44 px rows, hints at the 13 px note size', async () => {
        renderSheet({ initialTicker: 'SECA', initialName: 'Security A' });
        const sheet = await screen.findByRole('dialog', { name: 'Add security' });

        for (const name of [/^Public quote symbol/, /^Auto-update prices/]) {
            const box = within(sheet).getByLabelText(name);
            expect(box).toHaveClass('size-icon-lg');
            expect(box.closest('label')).toHaveClass('min-h-control-44px');
        }
        const hint = within(sheet).getByText(/Uncheck for a private/);
        expect(hint).toHaveClass('text-[0.8125rem]');
        expect(hint).not.toHaveClass('text-xs');
    });

    it('prints the Auto-update prices hint at the 13 px note size when there is no symbol', async () => {
        renderSheet();
        const sheet = await screen.findByRole('dialog', { name: 'Add security' });

        const hint = within(sheet).getByText('Add a ticker or quote symbol to enable.');
        expect(hint).toHaveClass('text-[0.8125rem]');
        expect(hint).not.toHaveClass('text-xs');
        expect(within(sheet).getByLabelText(/^Auto-update prices/)).toBeDisabled();
    });

    it('sends the Auto-update prices row as ticked or cleared', async () => {
        stub.on('POST', CREATE, { securityId: '00000000-0000-0000-0000-0000000000f9' });
        const { user, onCreated } = renderSheet({ initialTicker: 'SECA', initialName: 'Security A' });
        const sheet = await screen.findByRole('dialog', { name: 'Add security' });

        const auto = within(sheet).getByLabelText(/^Auto-update prices/);
        expect(auto).toBeChecked();
        await user.click(auto);
        await user.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('POST', CREATE)).toHaveLength(1));
        expect(stub.callsTo('POST', CREATE)[0]!.body).toMatchObject({
            name: 'Security A', ticker: 'SECA', autoPrice: false, quoteSymbolPublic: true,
        });
        await waitFor(() => expect(onCreated).toHaveBeenCalledWith('00000000-0000-0000-0000-0000000000f9'));
    });
});
