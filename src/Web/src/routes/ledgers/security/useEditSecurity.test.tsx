import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import type { ModalPlacement } from '@/components/ui/Modal';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { SecurityComponent, SecurityDetail } from '@/lib/types';

import { useEditSecurity } from './useEditSecurity';

// The Edit security hook, which the desktop dialog and the phone sheet both draw: the two
// sequenced versioned requests, the wait for a multi-asset security's sleeves read, and where its
// stale-version dialog sits. Mocked at `fetch`. No money is written: the PATCH body is the
// security's fields, the PUT its sleeves.

const LEDGER = 'ledger-1';
const SECURITY = 'security-1';
const ONE = /\/securities\/[^/]+$/;
const COMPONENTS = /\/securities\/[^/]+\/components$/;

const detail = (over: Partial<SecurityDetail> = {}): SecurityDetail => ({
    id: SECURITY, version: 3, ticker: 'FNDC', cusip: null, name: 'Fund C', assetClass: 'multi_asset',
    exchange: null, isActive: true, totalQuantity: 10, totalCostBasis: 100, latestPrice: 12,
    latestPriceAsOf: '2026-10-01', recentPrices: [], quoteSymbol: null, autoPrice: true,
    quoteSymbolPublic: true, vehicleType: null, region: null, equitySize: null, equityStyle: null,
    fiDuration: null, fiCredit: null, taxCharacter: null, classificationSource: null,
    classificationConfidence: null, priceCurrencyCode: 'USD', holdingsCurrencyCode: 'USD',
    shareDecimals: 4, hasMoneydanceImportedTrades: false,
    costBasisCurrencyCode: 'USD', costBasisRateUnavailable: [],
    marketValue: 120, marketValueCurrencyCode: 'USD', marketValueRateUnavailable: [],
    unrealizedGain: 20, unrealizedGainCurrencyCode: 'USD', unrealizedGainRateUnavailable: [],
    ...over,
});

const SLEEVES: SecurityComponent[] = [
    { assetClass: 'equity', region: 'us', weight: 60 },
    { assetClass: 'fixed_income', region: null, weight: 40 },
];

let stub: FetchStub;
let queryClient: QueryClient;

function wrapper() {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
    stub = stubFetch();
    stub.on('PATCH', ONE, undefined).on('PUT', COMPONENTS, undefined);
});
afterEach(() => { vi.unstubAllGlobals(); });

const open = (initial: SecurityDetail, over: { onClose?: () => void; onDiscarded?: () => void } = {}) => renderHook(
    () => useEditSecurity({
        ledgerId: LEDGER, securityId: SECURITY, initial,
        onClose: over.onClose ?? (() => {}), onDiscarded: over.onDiscarded ?? (() => {}),
    }),
    { wrapper: wrapper() },
);

const writes = () => stub.calls.filter((c) => c.method === 'PATCH' || c.method === 'PUT');

describe('useEditSecurity: a multi-asset security waits for its sleeves read', () => {
    it('refuses a save, from a button or a direct call, until the read has landed, then sends the sleeves it read', async () => {
        let release!: (rows: SecurityComponent[]) => void;
        stub.on('GET', COMPONENTS, new Promise<SecurityComponent[]>((resolve) => { release = resolve; }));
        const onClose = vi.fn();
        const { result } = open(detail(), { onClose });

        expect(result.current.saveDisabled).toBe(true);
        expect(result.current.sleeves).toEqual([]);
        act(() => result.current.submit());
        expect(writes()).toEqual([]);

        release(SLEEVES);
        await waitFor(() => expect(result.current.saveDisabled).toBe(false));
        // The sleeves are in the render the save is enabled in: no moment holds one without the other.
        expect(result.current.sleeves).toEqual(SLEEVES);

        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        // The PATCH went at the read version and the PUT at the one it answered.
        expect(stub.callsTo('PATCH', ONE)[0]!.body).toMatchObject({ version: 3 });
        expect(stub.callsTo('PUT', COMPONENTS)[0]!.body).toEqual({ components: SLEEVES, version: 4 });
        expect(writes().map((c) => c.method)).toEqual(['PATCH', 'PUT']);
    });

    it('keeps the save refused after a failed read, with the failure to read', async () => {
        stub.on('GET', COMPONENTS, problem(500, 'The sleeves could not be read.'));
        const { result } = open(detail());

        await waitFor(() => expect(result.current.sleevesReadError).toBe('The sleeves could not be read.'));
        expect(result.current.saveDisabled).toBe(true);
        act(() => result.current.submit());
        expect(writes()).toEqual([]);
    });

    it('says something when the failure has no words of its own', async () => {
        stub.on('GET', COMPONENTS, () => { throw new TypeError(''); });
        const { result } = open(detail());

        await waitFor(() => expect(result.current.sleevesReadError).toBe('Could not load the look-through sleeves.'));
    });

    it('does not take the save back when a later refetch fails: the sleeves already seeded stay savable', async () => {
        stub.on('GET', COMPONENTS, SLEEVES);
        const { result } = open(detail());
        await waitFor(() => expect(result.current.saveDisabled).toBe(false));

        stub.on('GET', COMPONENTS, problem(500, 'The sleeves could not be read.'));
        await act(async () => { await queryClient.refetchQueries({ queryKey: ['security-components', LEDGER, SECURITY] }); });

        // Anchor: the refetch did fail, and the query says so, with the sleeves it read still held.
        await waitFor(() => expect(queryClient.getQueryState(['security-components', LEDGER, SECURITY])?.status).toBe('error'));
        expect(queryClient.getQueryData(['security-components', LEDGER, SECURITY])).toEqual(SLEEVES);
        expect(result.current.saveDisabled).toBe(false);
        expect(result.current.sleevesReadError).toBeNull();
        expect(result.current.sleeves).toEqual(SLEEVES);
    });

    it('does not replace the sleeves being edited when the read comes again', async () => {
        stub.on('GET', COMPONENTS, SLEEVES);
        const { result } = open(detail());
        await waitFor(() => expect(result.current.sleeves).toEqual(SLEEVES));

        act(() => result.current.setSleeves([{ assetClass: 'cash', region: null, weight: 100 }]));
        stub.on('GET', COMPONENTS, [{ assetClass: 'equity', region: null, weight: 5 }]);
        await act(async () => { await queryClient.refetchQueries({ queryKey: ['security-components', LEDGER, SECURITY] }); });

        expect(result.current.sleeves).toEqual([{ assetClass: 'cash', region: null, weight: 100 }]);
    });
});

describe('useEditSecurity: a save that fails', () => {
    it('says what the server said for a failure with no code, and none for a refusal a field shows', async () => {
        stub.on('PATCH', ONE, problem(500, 'The server could not save the security.'));
        const { result } = open(detail({ assetClass: 'equity' }));
        expect(result.current.saveError).toBeNull();

        act(() => result.current.submit());
        await waitFor(() => expect(result.current.saveError).toBe('The server could not save the security.'));

        stub.on('PATCH', ONE, problem(422, 'Duplicate.', 'security-duplicate-cusip'));
        act(() => result.current.submit());
        await waitFor(() => expect(result.current.errorCode).toBe('security-duplicate-cusip'));
        expect(result.current.saveError).toBeNull();
    });

    it('names the part that failed when the sleeves, saved second, are it', async () => {
        stub.on('GET', COMPONENTS, SLEEVES);
        stub.on('PUT', COMPONENTS, problem(500, 'The sleeves could not be saved.'));
        const { result } = open(detail());
        await waitFor(() => expect(result.current.saveDisabled).toBe(false));

        act(() => result.current.submit());

        await waitFor(() => expect(result.current.saveError).toBe('The sleeves could not be saved.'));
        expect(stub.callsTo('PATCH', ONE)).toHaveLength(1);
    });
});

describe('useEditSecurity: a security that is not multi-asset', () => {
    it('reads no sleeves, refuses nothing and saves the fields alone', async () => {
        const onClose = vi.fn();
        const { result } = open(detail({ assetClass: 'equity' }), { onClose });

        expect(result.current.saveDisabled).toBe(false);
        expect(result.current.wasMultiAsset).toBe(false);
        expect(result.current.switchedToMultiAsset).toBe(false);
        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(stub.callsTo('GET', COMPONENTS)).toEqual([]);
        expect(stub.callsTo('PUT', COMPONENTS)).toEqual([]);
        expect(stub.callsTo('PATCH', ONE)[0]!.body).toMatchObject({ version: 3, isActive: true });
    });

    it('says so when its asset class is moved onto multi-asset, which sends no sleeves to edit', () => {
        const { result } = open(detail({ assetClass: 'equity' }));

        act(() => result.current.form.setAssetClass('multi_asset'));

        expect(result.current.switchedToMultiAsset).toBe(true);
        expect(result.current.wasMultiAsset).toBe(false);
    });

    it('refuses a save the form refuses, and sends nothing', () => {
        const { result } = open(detail({ assetClass: 'equity' }));

        act(() => result.current.form.setName('   '));

        expect(result.current.saveDisabled).toBe(true);
        act(() => result.current.submit());
        expect(writes()).toEqual([]);
    });

    it('sends the style axes only for their asset class', async () => {
        const onClose = vi.fn();
        const { result } = open(detail({ assetClass: 'equity', equitySize: 'large', equityStyle: 'value', fiDuration: 'long', fiCredit: 'high_yield' }), { onClose });

        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalled());

        expect(stub.callsTo('PATCH', ONE)[0]!.body).toMatchObject({
            equitySize: 'large', equityStyle: 'value', fiDuration: '', fiCredit: '',
        });
    });
});

// ADR-0135, sheet placement: a save refused for a stale version asks in the placement the host
// names, the centred dialog by default and a sheet on the phone.

const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

function Host({ conflictPlacement }: { conflictPlacement?: ModalPlacement }) {
    const editor = useEditSecurity({
        ledgerId: LEDGER, securityId: SECURITY, initial: detail({ assetClass: 'equity' }),
        onClose: () => {}, onDiscarded: () => {}, conflictPlacement,
    });
    return (
        <>
            <button type="button" onClick={editor.submit}>save</button>
            {editor.conflictDialog}
        </>
    );
}

describe('useEditSecurity: where the stale-version dialog sits', () => {
    beforeEach(() => {
        stub.on('PATCH', ONE, problem(
            409, 'This security was changed by someone else.', 'securities-version-conflict',
            { entity: 'securities', entityId: SECURITY, currentVersion: 5, current: detail({ version: 5 }) },
        ));
    });

    async function pressSave(placement?: ModalPlacement) {
        const Wrapper = wrapper();
        render(<Wrapper><Host conflictPlacement={placement} /></Wrapper>);
        await userEvent.click(screen.getByRole('button', { name: 'save' }));
        return screen.findByRole('dialog', { name: /changed while you were editing/ });
    }

    it('is the centred dialog by default', async () => {
        const dialog = await pressSave();
        expect(within(dialog).getByRole('heading')).toBeInTheDocument();
        expect(grabBarOf(dialog)).toBeNull();
    });

    it('is a sheet when the host asks for one', async () => {
        const dialog = await pressSave('sheet');
        expect(grabBarOf(dialog)).not.toBeNull();
    });
});
