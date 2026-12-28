import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { CreateSecurityRequest } from '@/lib/types';
import { useCreateSecurity } from './useCreateSecurity';

/**
 * Add security's create flow apart from its frame: the one request, when Save is
 * allowed, and how a refusal is told. Mocked at `fetch`. Every name is synthetic.
 */

const CREATE = /\/api\/ledgers\/ledger-1\/securities$/;

const PAYLOAD: CreateSecurityRequest = {
    name: 'Fund A', ticker: 'FNDA', cusip: null, assetClass: null, quoteSymbol: null,
    autoPrice: true, quoteSymbolPublic: true, shareDecimals: 4,
};

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function setup(isValid = true) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const onCreated = vi.fn();
    const buildCreatePayload = vi.fn(() => PAYLOAD);
    const hook = renderHook(
        () => useCreateSecurity({ ledgerId: 'ledger-1', form: { isValid, buildCreatePayload }, onCreated }),
        { wrapper },
    );
    return { ...hook, onCreated, buildCreatePayload };
}

describe('useCreateSecurity', () => {
    it('sends the form\'s payload and hands the new id to the caller', async () => {
        stub.on('POST', CREATE, { securityId: 'sec-new' });
        const { result, onCreated } = setup();

        act(() => result.current.submit());

        await waitFor(() => expect(onCreated).toHaveBeenCalledWith('sec-new'));
        expect(stub.callsTo('POST', CREATE)).toHaveLength(1);
        expect(stub.callsTo('POST', CREATE)[0]!.body).toEqual(PAYLOAD);
        expect(result.current.errorCode).toBeUndefined();
        expect(result.current.errorMessage).toBeNull();
    });

    it('sends nothing while the form is not valid, and says Save is off', () => {
        const { result, buildCreatePayload } = setup(false);

        expect(result.current.saveDisabled).toBe(true);
        act(() => result.current.submit());

        expect(stub.calls).toHaveLength(0);
        expect(buildCreatePayload).not.toHaveBeenCalled();
    });

    it('is pending while the request is in flight, and a second submit sends nothing', async () => {
        let answer!: (v: { securityId: string }) => void;
        stub.on('POST', CREATE, () => new Promise((resolve) => { answer = resolve; }));
        const { result, onCreated } = setup();

        act(() => result.current.submit());
        await waitFor(() => expect(result.current.isPending).toBe(true));

        act(() => result.current.submit());
        expect(stub.callsTo('POST', CREATE)).toHaveLength(1);

        answer({ securityId: 'sec-new' });
        await waitFor(() => expect(result.current.isPending).toBe(false));
        expect(onCreated).toHaveBeenCalledTimes(1);
    });

    it('hands a refusal the server names by code to the form field it belongs to', async () => {
        stub.on('POST', CREATE, problem(409, 'That ticker is taken.', 'duplicate-ticker'));
        const { result, onCreated } = setup();

        act(() => result.current.submit());

        await waitFor(() => expect(result.current.errorCode).toBe('duplicate-ticker'));
        expect(result.current.errorMessage).toBeNull();
        expect(onCreated).not.toHaveBeenCalled();
    });

    it('says any other failure as a sentence of its own, and creates nothing', async () => {
        stub.on('POST', CREATE, () => { throw new TypeError('network down'); });
        const { result, onCreated } = setup();

        act(() => result.current.submit());

        await waitFor(() => expect(result.current.errorMessage).not.toBeNull());
        expect(result.current.errorCode).toBeUndefined();
        expect(onCreated).not.toHaveBeenCalled();
    });
});
