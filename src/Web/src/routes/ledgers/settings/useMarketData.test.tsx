import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';

import { stubFetch, problem, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { LEDGER_ID, seedRole, testQueryClient } from '../structure/structureTestFixtures';
import { providerLines, useMarketData, YAHOO, FRANKFURTER } from './useMarketData';

// The Quotes section's read and write model (useMarketData), which the desktop's panel and the phone's
// section share, the server mocked at fetch. Every name is invented.

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/quote-providers$/, [
            { key: 'yahoo', displayName: 'Price provider A', host: 'prices.example.test' },
            { key: 'frankfurter', displayName: 'Rate provider A', host: null },
        ])
        .on('GET', /\/preferences\/quotes$/, { enabledProviders: ['yahoo'] })
        .on('PUT', /\/preferences\/quotes$/, (call: StubbedCall) => call.body);
});
afterEach(() => { vi.unstubAllGlobals(); });

function render(role = 'owner'): { client: QueryClient; hook: ReturnType<typeof renderHook<ReturnType<typeof useMarketData>, unknown>> } {
    const client = testQueryClient();
    seedRole(client, role);
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return { client, hook: renderHook(() => useMarketData(LEDGER_ID), { wrapper }) };
}

describe('useMarketData', () => {
    it('reads the providers and the reader\'s switches, and the opt-in is unknown until read', async () => {
        const { hook } = render();
        expect(hook.result.current.yahooOn).toBeUndefined();
        expect(hook.result.current.loading).toBe(true);
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        expect(hook.result.current.providers.map((p) => p.key)).toEqual(['yahoo', 'frankfurter']);
        expect(hook.result.current.enabled).toEqual(['yahoo']);
        expect(hook.result.current.yahooOn).toBe(true);
        expect(hook.result.current.canEdit).toBe(true);
    });

    it('says a viewer cannot edit the schedule', async () => {
        const { hook } = render('viewer');
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        expect(hook.result.current.canEdit).toBe(false);
    });

    it('writes the whole list when one switch turns on, keeping the one already on', async () => {
        const { hook } = render();
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        await act(async () => { hook.result.current.toggle(FRANKFURTER, true); });
        await waitFor(() => expect(stub.callsTo('PUT', /\/preferences\/quotes$/)).toHaveLength(1));
        expect(stub.callsTo('PUT', /\/preferences\/quotes$/)[0].body).toEqual({ enabledProviders: ['yahoo', 'frankfurter'] });
        await waitFor(() => expect(hook.result.current.enabled).toEqual(['yahoo', 'frankfurter']));
    });

    it('writes the whole list when one switch turns off, never one provider alone', async () => {
        const { hook } = render();
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        await act(async () => { hook.result.current.toggle(YAHOO, false); });
        await waitFor(() => expect(stub.callsTo('PUT', /\/preferences\/quotes$/)).toHaveLength(1));
        expect(stub.callsTo('PUT', /\/preferences\/quotes$/)[0].body).toEqual({ enabledProviders: [] });
        await waitFor(() => expect(hook.result.current.yahooOn).toBe(false));
    });

    it('does not list a provider twice when it is turned on again', async () => {
        const { hook } = render();
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        await act(async () => { hook.result.current.toggle(YAHOO, true); });
        await waitFor(() => expect(stub.callsTo('PUT', /\/preferences\/quotes$/)).toHaveLength(1));
        expect(stub.callsTo('PUT', /\/preferences\/quotes$/)[0].body).toEqual({ enabledProviders: ['yahoo'] });
    });

    it('re-reads the exchange rates and the benchmarks after a save', async () => {
        const { client, hook } = render();
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        await act(async () => { hook.result.current.toggle(FRANKFURTER, true); });
        await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
        const keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey);
        expect(keys).toEqual([['fx-rates', LEDGER_ID], ['benchmarks', LEDGER_ID]]);
    });

    it('carries a refused save, and keeps the switches as they were read', async () => {
        stub.on('PUT', /\/preferences\/quotes$/, problem(422, 'Not allowed.', 'prefs-refused'));
        const { hook } = render();
        await waitFor(() => expect(hook.result.current.loading).toBe(false));
        await act(async () => { hook.result.current.toggle(FRANKFURTER, true); });
        await waitFor(() => expect(hook.result.current.saveError).not.toBeNull());
        expect(hook.result.current.enabled).toEqual(['yahoo']);
    });

    it('names no lines for a provider the app does not know, and the host in brackets for one it does', () => {
        expect(providerLines('other', 'h.example.test')).toEqual([]);
        expect(providerLines(YAHOO, 'prices.example.test')[0]).toContain('(prices.example.test)');
        expect(providerLines(YAHOO, null)[0]).not.toContain('(');
        expect(providerLines(FRANKFURTER, null)[1]).toBe('Sent: currency codes and dates only. No amounts and no account data.');
    });
});
