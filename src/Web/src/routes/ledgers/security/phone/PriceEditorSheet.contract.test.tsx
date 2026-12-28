import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';

import {
    ONE_PRICE, PRICE_ROW, PRICES, renderDesktopPage, renderPriceSheet, serve,
} from './securitySheetsFixtures';

/**
 * The price sheet's write contract, mocked at `fetch`, held equal to the desktop dialog's: each case
 * renders the dialog (on the security page's Prices tab) and the sheet over the same routes, types the
 * same figures, and holds the one request each sends equal (method, URL, the headers that matter and
 * the body), over the boundary positions in each currency's places and the production shapes. A price
 * is not money (nothing is rounded, as typed), so each figure is also held to what was typed. Every
 * name and figure is synthetic.
 */

type Draw = 'desktop' | 'phone';
type User = ReturnType<typeof userEvent.setup>;

let stub: FetchStub;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    localStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); });

/** Types into a field, replacing what it held. */
async function fill(user: User, label: string, text: string) {
    const field = screen.getByLabelText(label);
    await user.clear(field);
    if (text !== '') await user.type(field, text);
}

interface Typed {
    date?: string;
    price?: string;
    currency?: string;
    high?: string;
    low?: string;
    volume?: string;
}

/** The dialog or the sheet, open, as an add or an edit of the one row. */
async function open(draw: Draw, mode: 'add' | 'edit') {
    serve(stub);
    const user = userEvent.setup({ delay: null });
    if (draw === 'desktop') {
        renderDesktopPage('prices');
        await user.click(mode === 'add'
            ? await screen.findByRole('button', { name: '+ Add price' })
            : await screen.findByRole('button', { name: /^Edit price for / }));
    } else {
        renderPriceSheet(mode === 'add' ? null : PRICE_ROW, { defaultCurrencyCode: 'USD' });
    }
    await screen.findByRole('dialog', { name: mode === 'add' ? 'Add price' : 'Edit price' });
    return user;
}

/** Fills the fields as `typed` says, saves, and returns the one request the save sent. */
async function saved(draw: Draw, mode: 'add' | 'edit', typed: Typed): Promise<StubbedCall> {
    const user = await open(draw, mode);
    if (typed.price !== undefined) await fill(user, 'Price *', typed.price);
    if (typed.currency !== undefined) await fill(user, 'Currency *', typed.currency);
    if (typed.high !== undefined) await fill(user, 'High', typed.high);
    if (typed.low !== undefined) await fill(user, 'Low', typed.low);
    if (typed.volume !== undefined) await fill(user, 'Volume', typed.volume);
    if (typed.date !== undefined) fireEvent.change(screen.getByLabelText('Date *'), { target: { value: typed.date } });
    await user.click(within(screen.getByRole('dialog', { name: mode === 'add' ? 'Add price' : 'Edit price' }))
        .getByRole('button', { name: 'Save' }));
    const sent = () => (mode === 'add' ? stub.callsTo('POST', PRICES) : stub.callsTo('PATCH', ONE_PRICE));
    await waitFor(() => expect(sent()).toHaveLength(1));
    return sent()[0]!;
}

/** Both drawings send the one request, equal; returns it. */
async function bothSend(mode: 'add' | 'edit', typed: Typed): Promise<StubbedCall> {
    const desktop = await saved('desktop', mode, typed);
    const desktopWrites = stub.calls.filter((c) => c.method !== 'GET');
    cleanup();
    stub.calls.length = 0;
    const phone = await saved('phone', mode, typed);
    const phoneWrites = stub.calls.filter((c) => c.method !== 'GET');

    expect(phoneWrites).toHaveLength(1);
    expect(desktopWrites).toHaveLength(1);
    expect(phone.method).toBe(desktop.method);
    expect(phone.path).toBe(desktop.path);
    expect(phone.body).toEqual(desktop.body);
    expect(stub.unrouted).toEqual([]);
    return phone;
}

/** Positions and currencies the boundary matrix runs a price over. */
const MATRIX = POSITIONS.flatMap((p) =>
    (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((c) => [`${p.name} in ${c}`, p, c] as const));

describe('PriceEditorSheet: an add sends what the dialog sends, over the boundary matrix', () => {
    it.each(MATRIX)('%s', async (_, p, currency) => {
        // An inexact product of the price, typed as a field would print it; the share count's whole
        // part as the volume.
        const high = Number(p.buyPrice) * 1.1;
        const low = Number(p.buyPrice) * 0.9;
        const volume = Math.trunc(Number(p.quantity));

        const sent = await bothSend('add', {
            date: '2026-10-02', price: p.buyPrice, currency: currency.toLowerCase(),
            high: String(high), low: String(low), volume: String(volume),
        });

        expect(sent.body).toEqual({
            price: Number(p.buyPrice), priceDate: '2026-10-02', currencyCode: currency, high, low, volume, version: 3,
        });
    });

    it.each([
        ['an inexact sum', '0.30000000000000004'],
        ['half a cent', '12.345'],
        ['a thousandth', '1.005'],
        ['a whole-unit currency\'s half', '1234.5'],
        ['a three-place currency\'s fourth place', '1.2345'],
        ['a six-place price', '0.123456'],
    ])('does not round %s: a price is not money', async (_, typed) => {
        const sent = await bothSend('add', { date: '2026-10-02', price: typed, currency: 'USD', high: typed, low: typed });

        expect(sent.body).toMatchObject({ price: Number(typed), high: Number(typed), low: Number(typed) });
    });

    it.each([
        ['a hundred-lot position\'s share count', '12345600'],
        ['a fractional count', '12.3456'],
        ['an inexact sum of shares', '0.30000000000000004'],
    ])('sends a volume as typed: %s', async (_, typed) => {
        const sent = await bothSend('add', { date: '2026-10-02', price: '12', currency: 'USD', volume: typed });

        expect(sent.body).toMatchObject({ volume: Number(typed) });
    });

    it('sends an empty high, low and volume as null', async () => {
        const sent = await bothSend('add', { date: '2026-10-02', price: '12', currency: 'USD', high: '', low: '', volume: '' });

        expect(sent.body).toMatchObject({ high: null, low: null, volume: null });
    });
});

describe('PriceEditorSheet: an edit sends what the dialog sends', () => {
    it.each(MATRIX)('%s', async (_, p, currency) => {
        const high = Number(p.buyPrice) * 1.1;
        const low = Number(p.buyPrice) * 0.9;
        const sent = await bothSend('edit', {
            price: p.buyPrice, currency: currency.toLowerCase(), high: String(high), low: String(low),
            volume: String(Math.trunc(Number(p.quantity))),
        });

        const body = sent.body as Record<string, unknown>;
        expect(body).toMatchObject({ price: Number(p.buyPrice), high, low, version: 3, priceDate: '2026-10-01' });
        // The currency goes only when it changed: the row's own is USD.
        if (currency === 'USD') expect(body).not.toHaveProperty('currencyCode');
        else expect(body.currencyCode).toBe(currency);
    });

    it('sends the day and the price as stored when nothing is typed, and no currency', async () => {
        const sent = await bothSend('edit', {});

        expect(sent.body).toEqual({ price: 12, priceDate: '2026-10-01', high: 13, low: 11, volume: 1000, version: 3 });
    });

    it('clears a high, a low and a volume that were stored', async () => {
        const sent = await bothSend('edit', { high: '', low: '', volume: '' });

        expect(sent.body).toMatchObject({ high: null, low: null, volume: null });
    });
});

describe('PriceEditorSheet: a delete sends what the dialog sends', () => {
    async function deleted(draw: Draw): Promise<StubbedCall> {
        const user = await open(draw, 'edit');
        await user.click(within(screen.getByRole('dialog', { name: 'Edit price' })).getByRole('button', { name: 'Delete price' }));
        const confirm = await screen.findByRole('dialog', { name: 'Delete price?' });
        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(stub.callsTo('DELETE', ONE_PRICE)).toHaveLength(1));
        return stub.callsTo('DELETE', ONE_PRICE)[0]!;
    }

    it('one DELETE of the row at the security\'s version in If-Match, with no body', async () => {
        const desktop = await deleted('desktop');
        cleanup();
        stub.calls.length = 0;
        const phone = await deleted('phone');

        expect(phone.path).toBe(desktop.path);
        expect(phone.headers.get('If-Match')).toBe(desktop.headers.get('If-Match'));
        expect(phone.headers.get('If-Match')).toBe('"3"');
        expect(phone.body).toEqual(desktop.body);
        expect(stub.calls.filter((c) => c.method !== 'GET')).toHaveLength(1);
    });
});
