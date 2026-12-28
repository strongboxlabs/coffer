import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import type { ModalPlacement } from '@/components/ui/Modal';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { todayInputValue } from '@/lib/dates';
import type { SecurityDetail, SecurityPriceRow } from '@/lib/types';

import {
    CURRENCY_HINT, CURRENCY_HINT_UNSETTLED, errorMessageForCode, usePriceEditor, type PriceEditorMode,
} from './usePriceEditor';

// The price editor's hook, which the desktop dialog and the phone sheet both draw: the three
// versioned writes, the drafts, the currency's default and what a refusal says. Mocked at `fetch`.
// A price is not money, so nothing it sends is rounded (ADR-0114 D15): the cases hold that over the
// boundary positions in each currency's places and over inexact sums.

const LEDGER = 'ledger-1';
const SECURITY = 'security-1';
const PRICES = /\/securities\/[^/]+\/prices$/;
const ONE_PRICE = /\/securities\/[^/]+\/prices\/[^/]+$/;
const SECURITY_KEY = ['security', LEDGER, SECURITY];

const security = (version = 3): SecurityDetail => ({
    id: SECURITY, version, ticker: 'SECA', cusip: null, name: 'Security A', assetClass: 'equity',
    exchange: null, isActive: true, totalQuantity: 10, totalCostBasis: 100, latestPrice: 12,
    latestPriceAsOf: '2026-10-01', recentPrices: [], quoteSymbol: null, autoPrice: true,
    quoteSymbolPublic: true, vehicleType: null, region: null, equitySize: null, equityStyle: null,
    fiDuration: null, fiCredit: null, taxCharacter: null, classificationSource: null,
    classificationConfidence: null, priceCurrencyCode: 'USD', holdingsCurrencyCode: 'USD',
    shareDecimals: 4, hasMoneydanceImportedTrades: false,
    costBasisCurrencyCode: 'USD', costBasisRateUnavailable: [],
    marketValue: 120, marketValueCurrencyCode: 'USD', marketValueRateUnavailable: [],
    unrealizedGain: 20, unrealizedGainCurrencyCode: 'USD', unrealizedGainRateUnavailable: [],
});

const ROW: SecurityPriceRow = {
    id: 'price-1', asOf: '2026-10-01', price: 12, currencyCode: 'USD', high: 13, low: 11,
    volume: 1000, source: 'manual', unbacked: false,
};

let stub: FetchStub;
let queryClient: QueryClient;

/** A client holding the security the page read, as the page leaves it when an editor opens. */
function wrapper(cached: SecurityDetail | null = security()) {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    if (cached !== null) queryClient.setQueryData(SECURITY_KEY, cached);
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
    stub = stubFetch();
    stub
        .on('POST', PRICES, { priceId: 'price-new' })
        .on('PATCH', ONE_PRICE, undefined)
        .on('DELETE', ONE_PRICE, undefined);
});
afterEach(() => { vi.unstubAllGlobals(); });

function open(
    mode: PriceEditorMode,
    over: { defaultCurrencyCode?: string | null | undefined; onClose?: () => void; cached?: SecurityDetail | null } = {},
) {
    const onClose = over.onClose ?? (() => {});
    return renderHook(
        (props: { defaultCurrencyCode: string | null | undefined }) => usePriceEditor({
            ledgerId: LEDGER, securityId: SECURITY, mode, defaultCurrencyCode: props.defaultCurrencyCode, onClose,
        }),
        {
            wrapper: wrapper(over.cached),
            initialProps: { defaultCurrencyCode: 'defaultCurrencyCode' in over ? over.defaultCurrencyCode : 'USD' },
        },
    );
}

const ADD: PriceEditorMode = { kind: 'add' };
const EDIT: PriceEditorMode = { kind: 'edit', row: ROW };

/** Type every draft of an add. */
function fill(
    result: { current: ReturnType<typeof usePriceEditor> },
    v: { date: string; price: string; currency?: string; high?: string; low?: string; volume?: string },
) {
    act(() => {
        result.current.setPriceDate(v.date);
        result.current.setPriceStr(v.price);
        if (v.currency !== undefined) result.current.setCurrencyStr(v.currency);
        result.current.setHighStr(v.high ?? '');
        result.current.setLowStr(v.low ?? '');
        result.current.setVolumeStr(v.volume ?? '');
    });
}

describe('usePriceEditor: the drafts it opens on', () => {
    it('opens an add on the reader\'s own day, the security\'s default currency and nothing else', () => {
        const { result } = open(ADD);

        expect(result.current.priceDate).toBe(todayInputValue());
        expect(result.current.currencyStr).toBe('USD');
        expect(result.current.priceStr).toBe('');
        expect(result.current.highStr).toBe('');
        expect(result.current.volumeStr).toBe('');
        expect(result.current.saveDisabled).toBe(true);
        expect(result.current.currencyHint).toBe(CURRENCY_HINT);
    });

    it('opens an edit on the row, each figure as stored', () => {
        const { result } = open(EDIT);

        expect(result.current.priceDate).toBe('2026-10-01');
        expect(result.current.priceStr).toBe('12');
        expect(result.current.highStr).toBe('13');
        expect(result.current.lowStr).toBe('11');
        expect(result.current.volumeStr).toBe('1000');
        expect(result.current.currencyStr).toBe('USD');
        expect(result.current.saveDisabled).toBe(false);
    });

    it('follows a default currency that arrives after the editor opens, until one is typed', () => {
        const { result, rerender } = open(ADD, { defaultCurrencyCode: undefined });
        expect(result.current.currencyStr).toBe('');

        rerender({ defaultCurrencyCode: 'EUR' });
        expect(result.current.currencyStr).toBe('EUR');

        act(() => result.current.setCurrencyStr('jpy'));
        rerender({ defaultCurrencyCode: 'GBP' });
        expect(result.current.currencyStr).toBe('jpy');
        expect(result.current.currency).toBe('JPY');
        expect(result.current.priceCurrency).toBe('JPY');
    });

    it('names the unsettled currency, and fills nothing, when nothing settles one', () => {
        const { result } = open(ADD, { defaultCurrencyCode: null });

        expect(result.current.currencyStr).toBe('');
        expect(result.current.currencyHint).toBe(CURRENCY_HINT_UNSETTLED);
        expect(result.current.priceCurrency).toBeNull();
        // An edit has its own currency, so it never reads the unsettled sentence.
        expect(open(EDIT, { defaultCurrencyCode: null }).result.current.currencyHint).toBe(CURRENCY_HINT);
    });
});

describe('usePriceEditor: what refuses a save', () => {
    const base = { date: '2026-10-02', price: '12.5', currency: 'USD' };

    it.each([
        ['a price not typed', { ...base, price: '' }],
        ['a price of spaces', { ...base, price: '   ' }],
        ['a price that is not a number', { ...base, price: 'abc' }],
        ['a price of zero', { ...base, price: '0' }],
        ['a negative price', { ...base, price: '-1' }],
        ['no date', { ...base, date: '' }],
        ['no currency', { ...base, currency: '  ' }],
    ])('refuses %s, and a press sends nothing', (_, values) => {
        const { result } = open(ADD, { defaultCurrencyCode: null });
        fill(result, values);

        expect(result.current.saveDisabled).toBe(true);
        act(() => result.current.submit());
        expect(stub.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    });

    it('sends nothing when the security the editor opened on is not loaded', () => {
        const { result } = open(ADD, { cached: null });
        fill(result, base);

        expect(result.current.saveDisabled).toBe(false);
        act(() => result.current.submit());
        // The write throws before it is sent; the editor stays open (nothing settled).
        expect(stub.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    });
});

/** Positions and currencies the boundary matrix runs a price over. */
const MATRIX = POSITIONS.flatMap((p) =>
    (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((c) => [`${p.name} in ${c}`, p, c] as const));

describe('usePriceEditor: an add sends the figures as typed', () => {
    it.each(MATRIX)('%s', async (_, p, currency) => {
        const onClose = vi.fn();
        const { result } = open(ADD, { onClose });
        // An inexact product of the price, typed as the field would print it.
        const high = Number(p.buyPrice) * 1.1;
        const low = Number(p.buyPrice) * 0.9;
        // The share count is a volume here: a whole number, as the field takes.
        const volume = Math.trunc(Number(p.quantity));
        fill(result, {
            date: '2026-10-02', price: p.buyPrice, currency: currency.toLowerCase(),
            high: String(high), low: String(low), volume: String(volume),
        });

        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

        expect(stub.callsTo('POST', PRICES)).toHaveLength(1);
        expect(stub.callsTo('POST', PRICES)[0]!.body).toEqual({
            price: Number(p.buyPrice),
            priceDate: '2026-10-02',
            currencyCode: currency,
            high,
            low,
            volume,
            version: 3,
        });
    });

    it.each([
        ['an inexact sum', '0.30000000000000004', '0.30000000000000004'],
        ['half a cent', '12.345', '12.345'],
        ['a thousandth', '1.005', '1.005'],
        ['a whole-unit currency\'s half', '1234.5', '1234.5'],
        ['a three-place currency\'s fourth place', '1.2345', '1.2345'],
        ['a six-place price', '0.123456', '0.123456'],
    ])('does not round %s: a price is not money', async (_, typed, sent) => {
        const onClose = vi.fn();
        const { result } = open(ADD, { onClose });
        fill(result, { date: '2026-10-02', price: typed, currency: 'USD', high: typed, low: typed });

        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

        expect(stub.callsTo('POST', PRICES)[0]!.body).toMatchObject({ price: Number(sent), high: Number(sent), low: Number(sent) });
    });

    it('sends an empty high, low or volume as null, and one that is not a number as null', async () => {
        const onClose = vi.fn();
        const { result } = open(ADD, { onClose });
        fill(result, { date: '2026-10-02', price: '12', currency: 'USD', high: '', low: 'x', volume: '  ' });

        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

        expect(stub.callsTo('POST', PRICES)[0]!.body).toMatchObject({ high: null, low: null, volume: null });
    });

    it('refreshes what a price moves when the write settles', async () => {
        const onClose = vi.fn();
        const { result } = open(ADD, { onClose });
        const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
        fill(result, { date: '2026-10-02', price: '12', currency: 'USD' });

        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

        const keys = invalidated.mock.calls.map((c) => c[0]?.queryKey);
        for (const key of [
            SECURITY_KEY, ['security-prices', LEDGER, SECURITY], ['securities', LEDGER], ['accounts', LEDGER],
            ['home', LEDGER], ['overview', LEDGER], ['budget-progress', LEDGER],
        ]) expect(keys).toContainEqual(key);
    });
});

describe('usePriceEditor: an edit', () => {
    it('sends the currency only when it changed, and the version it opened on', async () => {
        const onClose = vi.fn();
        const { result } = open(EDIT, { onClose });

        act(() => result.current.setPriceStr('12.345'));
        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

        const body = stub.callsTo('PATCH', ONE_PRICE)[0]!.body as Record<string, unknown>;
        expect(body).toEqual({ price: 12.345, priceDate: '2026-10-01', high: 13, low: 11, volume: 1000, version: 3 });
        expect(body).not.toHaveProperty('currencyCode');
    });

    it('sends the new currency when it was changed', async () => {
        const onClose = vi.fn();
        const { result } = open(EDIT, { onClose });

        act(() => result.current.setCurrencyStr('eur'));
        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

        expect(stub.callsTo('PATCH', ONE_PRICE)[0]!.body).toMatchObject({ currencyCode: 'EUR' });
    });

    it('does not adopt a newer version of the security read while it was open', async () => {
        const onClose = vi.fn();
        const { result, rerender } = open(EDIT, { onClose });

        // The page's security is read again (another price written meanwhile) and the editor draws again.
        act(() => { queryClient.setQueryData(SECURITY_KEY, security(7)); });
        rerender({ defaultCurrencyCode: 'USD' });
        expect(queryClient.getQueryData<SecurityDetail>(SECURITY_KEY)?.version).toBe(7);
        act(() => result.current.submit());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

        expect(stub.callsTo('PATCH', ONE_PRICE)[0]!.body).toMatchObject({ version: 3 });
    });

    it('prints the server\'s refusal as a sentence and keeps the editor open', async () => {
        const onClose = vi.fn();
        stub.on('PATCH', ONE_PRICE, problem(422, 'High below low.', 'security-price-high-low-invalid'));
        const { result } = open(EDIT, { onClose });

        act(() => result.current.submit());

        await waitFor(() => expect(result.current.errorMessage).toBe('High must be greater than or equal to Low.'));
        expect(result.current.errorCode).toBe('security-price-high-low-invalid');
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe('usePriceEditor: a failure with no code', () => {
    it('says what the server said, never nothing', async () => {
        stub.on('PATCH', ONE_PRICE, problem(500, 'The server could not save the price.'));
        const { result } = open(EDIT);

        act(() => result.current.submit());

        await waitFor(() => expect(result.current.errorMessage).toBe('The server could not save the price.'));
        expect(result.current.errorCode).toBeUndefined();
    });

    it('says the price could not be saved when nothing more is known', async () => {
        stub.on('POST', PRICES, () => { throw new TypeError(''); });
        const { result } = open(ADD);
        fill(result, { date: '2026-10-02', price: '12', currency: 'USD' });

        act(() => result.current.submit());

        await waitFor(() => expect(result.current.errorMessage).toBe('Could not save the price.'));
    });
});

describe('usePriceEditor: delete', () => {
    it('asks first, then deletes at the opened version and closes the question when it settles', async () => {
        const onClose = vi.fn();
        const { result } = open(EDIT, { onClose });

        act(() => result.current.requestDelete());
        expect(result.current.confirmDelete).toBe(true);
        expect(stub.callsTo('DELETE', ONE_PRICE)).toEqual([]);

        act(() => result.current.cancelDelete());
        expect(result.current.confirmDelete).toBe(false);
        expect(stub.callsTo('DELETE', ONE_PRICE)).toEqual([]);

        act(() => result.current.requestDelete());
        act(() => result.current.confirmDeleteNow());
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(result.current.confirmDelete).toBe(false));

        expect(stub.callsTo('DELETE', ONE_PRICE)).toHaveLength(1);
        expect(stub.callsTo('DELETE', ONE_PRICE)[0]!.headers.get('If-Match')).toContain('3');
    });

    it('is not asked on an add', () => {
        const { result } = open(ADD);

        act(() => result.current.requestDelete());

        expect(result.current.confirmDelete).toBe(false);
    });
});

describe('errorMessageForCode', () => {
    it.each([
        ['security-price-required', 'Price must be a positive number.'],
        ['security-price-date-required', 'Date is required.'],
        ['security-price-date-conflict', 'A price for this date already exists. Edit that row instead, or pick a different date.'],
        ['security-price-high-low-invalid', 'High must be greater than or equal to Low.'],
        ['security-price-not-in-security', 'This price no longer exists. Close the dialog and reload Coffer.'],
        ['security-price-currency-required', 'Name the currency this price is quoted in: the security has no price yet, and the accounts holding it do not share a currency to take.'],
        ['security-price-currency-invalid', 'The currency must be a 3-letter code, such as USD or EUR.'],
        ['something-else', 'Could not save the price.'],
    ])('%s', (code, sentence) => {
        expect(errorMessageForCode(code)).toBe(sentence);
    });

    it('is null for no refusal', () => {
        expect(errorMessageForCode(undefined)).toBeNull();
    });
});

// ADR-0135, sheet placement: a save refused for a stale version asks in the placement the host
// names, the centred dialog by default and a sheet on the phone.

const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

function Host({ conflictPlacement }: { conflictPlacement?: ModalPlacement }) {
    const editor = usePriceEditor({
        ledgerId: LEDGER, securityId: SECURITY, mode: EDIT, defaultCurrencyCode: 'USD', onClose: () => {}, conflictPlacement,
    });
    return (
        <>
            <button type="button" onClick={editor.submit}>save</button>
            {editor.conflictDialog}
        </>
    );
}

describe('usePriceEditor: where the stale-version dialog sits', () => {
    beforeEach(() => {
        stub.on('PATCH', ONE_PRICE, problem(
            409, 'This security was changed by someone else.', 'securities-version-conflict',
            { entity: 'securities', entityId: SECURITY, currentVersion: 5, current: security(5) },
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
