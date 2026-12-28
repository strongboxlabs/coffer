import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL } from '@/lib/boundaryTestFixtures';

import {
    currentStub, installSettingsHarness, renderSection, serveSettings, writes, type Layout, type Role,
} from './settingsPhoneFixtures';

/**
 * The add-rate write's contract, mocked at `fetch` (ADR-0135 D1): a rate is typed on the desktop's dialog
 * and on the phone's sheet over the same stub, for each pair, and the request each sent (method, URL and
 * body) is held equal, and equal to the figure as typed.
 *
 * A rate is money-adjacent: it is sent as typed, `Number(rateText)`, and no currency's places round it
 * (a yen rate is not a whole number, a dinar's is not three places). So the boundary matrix (engineering
 * standards 5.2.1) runs over the pairs that carry the three scales (a zero-place, a two-place and a three-place currency) and over
 * the figures that break a rounding: the matrix's own typical and large-fractional magnitudes, texts a
 * field shows with trailing zeros kept, midpoints where half away from zero and half to even disagree, a
 * twelve-place rate, and one beyond a double's digits.
 * Every pair and figure is synthetic.
 */

installSettingsHarness();

beforeEach(() => {
    // "Today" on the server (UTC) is Nov 12, 2026.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-12T15:00:00Z') });
});
afterEach(() => {
    vi.useRealTimers();
});

type User = ReturnType<typeof userEvent.setup>;

const PAIRS = ['EUR', 'JPY', 'KWD'] as const;

/** Every text the matrix types as a rate: the exact texts, the midpoints and the matrix's two magnitudes. */
const RATE_TEXTS: Array<[label: string, text: string]> = [
    ['JPY 0.0100', '0.0100'],
    ['KWD 3.2500', '3.2500'],
    ['EUR 1.2345', '1.2345'],
    ['a half-cent midpoint', '1.005'],
    ['another midpoint', '2.675'],
    ['typical', TYPICAL.buyPrice],
    ['typical quantity', TYPICAL.quantity],
    ['large fractional', LARGE_FRACTIONAL.buyPrice],
    ['large fractional quantity, six places', LARGE_FRACTIONAL.quantity],
    ['twelve places', '0.123456789012'],
    ['past a double\'s digits', '1.00000000000000000001'],
];

/** The pair's rates sheet, and from it the add sheet (phone) or dialog (desktop). */
async function openAdd(user: User, layout: Layout, from: string) {
    if (layout === 'desktop') {
        await user.click(await screen.findByRole('button', { name: `Show ${from} to USD rates` }));
        await user.click(await screen.findByRole('button', { name: `Add a ${from} to USD rate` }));
    } else {
        await user.click(await screen.findByRole('button', { name: new RegExp(`^${from} → USD`) }));
        const sheet = await screen.findByRole('dialog', { name: `${from} → USD` });
        await user.click(await within(sheet).findByRole('button', { name: '+ Add rate' }));
    }
    return screen.findByRole('dialog', { name: 'Add rate' });
}

/** Types a rate for `date` on one pair and saves; the writes the layout sent. */
async function typed(layout: Layout, from: string, date: string, rateText: string, role: Role = 'owner') {
    serveSettings({ role });
    renderSection(layout, 'rates');
    const user = userEvent.setup();
    const dialog = await openAdd(user, layout, from);
    fireEvent.change(within(dialog).getByLabelText('Date *'), { target: { value: date } });
    await within(dialog).findByText(/^No rate is stored for/);
    await user.type(within(dialog).getByLabelText('Rate *'), rateText);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(currentStub().callsTo('POST', /\/fx-rates$/)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add rate' })).toBeNull());
    // Let a request the last press started reach the stub before it is read.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const out = writes(currentStub());
    cleanup();
    currentStub().calls.splice(0);
    return out;
}

describe('a rate typed on the phone is sent as the desktop sends it, over the boundary matrix', () => {
    it.each(RATE_TEXTS)('%s', async (_label, text) => {
        for (const from of PAIRS) {
            const desktop = await typed('desktop', from, '2026-11-08', text);
            const phone = await typed('phone', from, '2026-11-08', text);

            expect(desktop).toEqual([{
                method: 'POST', path: '/api/ledgers/:ledger/fx-rates',
                body: { fromCurrency: from, toCurrency: 'USD', date: '2026-11-08', rate: Number(text) },
            }]);
            expect(phone).toEqual(desktop);
        }
    });

    it('sends the rate as typed, with no rounding at the currency\'s places', async () => {
        const jpy = await typed('phone', 'JPY', '2026-11-08', '0.0100');
        expect((jpy[0]!.body as { rate: number }).rate).toBe(0.01);
        const kwd = await typed('phone', 'KWD', '2026-11-08', '3.2500');
        expect((kwd[0]!.body as { rate: number }).rate).toBe(3.25);
        const midpoint = await typed('phone', 'EUR', '2026-11-08', '1.005');
        expect((midpoint[0]!.body as { rate: number }).rate).toBe(1.005);
        const fractional = await typed('phone', 'EUR', '2026-11-08', LARGE_FRACTIONAL.quantity);
        expect((fractional[0]!.body as { rate: number }).rate).toBe(123456.789012);
    });

    it('an editor\'s rate is the same request', async () => {
        const owner = await typed('phone', 'EUR', '2026-11-08', '1.2345');
        const editor = await typed('phone', 'EUR', '2026-11-08', '1.2345', 'editor');
        expect(editor).toEqual(owner);
    });
});

describe('what each layout refuses before sending, and after', () => {
    /** Types the figure on a day the stub holds a rate for, or one that has not begun; the writes sent. */
    async function refusedBeforeSending(layout: Layout, date: string) {
        serveSettings();
        renderSection(layout, 'rates');
        const user = userEvent.setup();
        const dialog = await openAdd(user, layout, 'EUR');
        fireEvent.change(within(dialog).getByLabelText('Date *'), { target: { value: date } });
        await user.type(within(dialog).getByLabelText('Rate *'), '1.2345');
        await within(dialog).findByRole('alert');
        const save = within(dialog).getByRole('button', { name: 'Save' });
        // The desktop's Save submits its form, and a form with a disabled submit sends nothing.
        await user.click(save);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const out = writes(currentStub());
        const disabled = (save as HTMLButtonElement).disabled || save.getAttribute('aria-disabled') === 'true';
        cleanup();
        currentStub().calls.splice(0);
        return { out, disabled };
    }

    it.each([
        ['a day that has a rate', '2026-11-07'],
        ['a day that has not begun', '2026-11-13'],
    ])('%s sends nothing on either layout', async (_label, date) => {
        const desktop = await refusedBeforeSending('desktop', date);
        const phone = await refusedBeforeSending('phone', date);
        expect(desktop.out).toEqual([]);
        expect(phone.out).toEqual([]);
        expect(phone.disabled).toBe(true);
    });

    it('a server refusal after sending is one request and the same words on both layouts', async () => {
        const words: string[] = [];
        for (const layout of ['desktop', 'phone'] as const) {
            serveSettings();
            currentStub().on('POST', /\/fx-rates$/, problem(422, 'Taken.', 'fx-rate-day-taken'));
            renderSection(layout, 'rates');
            const user = userEvent.setup();
            const dialog = await openAdd(user, layout, 'EUR');
            fireEvent.change(within(dialog).getByLabelText('Date *'), { target: { value: '2026-11-08' } });
            await within(dialog).findByText(/^No rate is stored for/);
            await user.type(within(dialog).getByLabelText('Rate *'), '1.2345');
            await user.click(within(dialog).getByRole('button', { name: 'Save' }));
            words.push((await within(dialog).findByRole('alert')).textContent ?? '');
            expect(writes(currentStub())).toHaveLength(1);
            cleanup();
            currentStub().calls.splice(0);
        }
        expect(words[1]).toBe(words[0]);
        expect(words[0]).toContain('already has a EUR to USD rate.');
    });
});
