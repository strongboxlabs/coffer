import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';

import { ApiError } from '@/lib/api';
import * as apiModule from '@/lib/api';

import { renderHookInRouter } from '../publicHookTestKit';
import { useCreateLedger } from './useCreateLedger';

// Creating an empty ledger from the hub, driven without a screen: the form's defaults, what a submit
// sends, and what a success does. The desktop's dialog and the phone's sheet create one through this.
// Every name is synthetic. No amount is written: the one figure-like field is the reporting
// currency's code, held here as a string and sent as chosen.

const ledger = { id: 'l1', name: 'Ledger A', role: 'owner', currencyCode: 'USD' };
const mount = (client?: QueryClient) =>
    renderHookInRouter(useCreateLedger, { path: '/', routes: ['/', '/ledgers/$ledgerId'], client });
type Mounted = Awaited<ReturnType<typeof mount>>;
const submit = (hook: Mounted) => act(async () => hook.current.submit({ preventDefault: () => {} } as never));

beforeEach(() => vi.restoreAllMocks());

describe('useCreateLedger', () => {
    it('starts closed, with default categories on, USD, and Create off', async () => {
        const hook = await mount();
        expect(hook.current.creating).toBe(false);
        expect(hook.current.seedCategories).toBe(true);
        expect(hook.current.currency).toBe('USD');
        expect(hook.current.newName).toBe('');
        expect(hook.current.submitDisabled).toBe(true);
        expect(hook.current.error).toBeNull();
    });

    it('opens and closes', async () => {
        const hook = await mount();
        act(() => hook.current.open());
        expect(hook.current.creating).toBe(true);
        act(() => hook.current.close());
        expect(hook.current.creating).toBe(false);
    });

    it('sends nothing for a blank name', async () => {
        const create = vi.spyOn(apiModule, 'createLedger').mockResolvedValue(ledger as never);
        const hook = await mount();
        act(() => hook.current.setNewName('   '));
        expect(hook.current.submitDisabled).toBe(true);
        await submit(hook);
        expect(create).not.toHaveBeenCalled();
    });

    it.each(['USD', 'JPY', 'KWD', 'EUR'])('sends the trimmed name, the default-categories choice and %s as chosen', async (code) => {
        const create = vi.spyOn(apiModule, 'createLedger').mockResolvedValue(ledger as never);
        const hook = await mount();
        act(() => hook.current.setNewName('  Ledger A  '));
        act(() => hook.current.setCurrency(code));
        act(() => hook.current.setSeedCategories(false));
        await submit(hook);

        await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
        expect(create).toHaveBeenCalledWith('Ledger A', false, code);
    });

    it('on success reads the ledger list again, resets the form, closes it and opens the new ledger', async () => {
        vi.spyOn(apiModule, 'createLedger').mockResolvedValue(ledger as never);
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        const hook = await mount(client);
        act(() => hook.current.open());
        act(() => hook.current.setNewName('Ledger A'));
        act(() => hook.current.setCurrency('JPY'));
        act(() => hook.current.setSeedCategories(false));
        await submit(hook);

        await screen.findByText('at /ledgers/$ledgerId');
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ledgers'] });
        expect(hook.router.state.location.pathname).toBe('/ledgers/l1');
        expect(hook.current.creating).toBe(false);
        expect(hook.current.newName).toBe('');
        expect(hook.current.currency).toBe('USD');
        expect(hook.current.seedCategories).toBe(true);
    });

    it('prints a refusal and keeps the form as typed', async () => {
        vi.spyOn(apiModule, 'createLedger').mockRejectedValue(new ApiError(409, 'A ledger with that name exists.'));
        const hook = await mount();
        act(() => hook.current.open());
        act(() => hook.current.setNewName('Ledger A'));
        await submit(hook);

        await waitFor(() => expect(hook.current.error).toBe('A ledger with that name exists.'));
        expect(hook.current.creating).toBe(true);
        expect(hook.current.newName).toBe('Ledger A');
        expect(hook.current.isPending).toBe(false);
    });

    it('does not send a second create while one is in flight', async () => {
        let finish: (value: never) => void = () => {};
        const create = vi.spyOn(apiModule, 'createLedger').mockImplementation(
            () => new Promise((resolve) => { finish = resolve as never; }),
        );
        const hook = await mount();
        act(() => hook.current.setNewName('Ledger A'));
        await submit(hook);
        await waitFor(() => expect(hook.current.isPending).toBe(true));
        await submit(hook);
        expect(create).toHaveBeenCalledTimes(1);
        await act(async () => finish(ledger as never));
    });
});
