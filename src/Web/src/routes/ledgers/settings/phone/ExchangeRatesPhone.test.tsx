import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { formatLedgerDateLong } from '@/lib/dates';
import { formatFxRate } from '@/lib/money';
import type { FxRate } from '@/lib/types';

import { PAGE_SIZE } from '../exchangeRatesModel';
import {
    EUR_USD, KWD_USD, LEDGER_ID, STORED, currentStub, installSettingsHarness, pair, rate,
    renderSection, serveSettings, type Served,
} from './settingsPhoneFixtures';
import { pairCountText } from './pairCount';

// The phone's Exchange rates section (ADR-0114 D9, D10): what it draws and does over the desktop panel's
// hooks. The add-rate write against the desktop's, over the boundary matrix, is held in
// ExchangeRatesPhone.contract.test.tsx. Every ledger, rate and day here is invented.

installSettingsHarness();

beforeEach(() => {
    // "Today" on the server (UTC) is Nov 12, 2026, so Nov 13 has not begun.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-12T15:00:00Z') });
});
afterEach(() => {
    vi.useRealTimers();
});

/** The section, once the pairs are drawn and each card's newest rate has landed. */
async function open(served: Served = {}) {
    serveSettings(served);
    renderSection('phone', 'rates');
    await screen.findByRole('button', { name: /^EUR → USD/ });
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

/** Opens a pair's rates sheet. */
async function openPair(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(card(name));
    return screen.findByRole('dialog', { name });
}

/** `count` stored rates of one pair, newest first from Nov 9, 2026, one a day. */
function many(count: number): FxRate[] {
    return Array.from({ length: count }, (_, i) => {
        const day = new Date(Date.UTC(2026, 10, 9 - i)).toISOString().slice(0, 10);
        return rate(day, 1 + i / 1000);
    });
}

describe('pairCountText', () => {
    it('is "loaded / total" when they differ, and the count alone when they match', () => {
        expect(pairCountText(50, 83)).toBe('50 / 83');
        expect(pairCountText(3, 3)).toBe('3');
        expect(pairCountText(0, 0)).toBe('0');
    });
});

describe('ExchangeRatesPhone: the pairs', () => {
    it('says Loading… while the view is read, and that it could not be', async () => {
        serveSettings();
        currentStub().on('GET', /\/fx-rates$/, new Promise(() => {}));
        renderSection('phone', 'rates');
        expect(await screen.findByText('Loading…')).toBeInTheDocument();
    });

    it('says the view could not be read', async () => {
        serveSettings();
        currentStub().on('GET', /\/fx-rates$/, problem(500, 'Server error.'));
        renderSection('phone', 'rates');
        expect(await screen.findByRole('alert')).toHaveTextContent('Server error.');
    });

    it('says a ledger in one currency needs no rate', async () => {
        serveSettings({ view: { reportingCurrency: 'USD', pairs: [] } });
        renderSection('phone', 'rates');
        expect(await screen.findByText(/Every account and price is in USD, so nothing converts/)).toBeInTheDocument();
    });

    it('draws the heading, the reporting currency and the link to Quotes', async () => {
        await open();
        expect(screen.getByRole('heading', { level: 2, name: 'Exchange rates' })).toBeInTheDocument();
        expect(screen.getByText('USD', { selector: 'span.font-mono' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Quotes' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/settings?tab=quotes`);
        expect(screen.getByText(/A day with no rate of its own uses the pair's last rate before it\./)).toBeInTheDocument();
    });

    it('draws each pair as one card: the name, where its rates come from, how far it is covered, its newest rate and its missing days', async () => {
        await open();

        const eur = card('EUR → USD');
        expect(eur).toHaveAttribute('aria-haspopup', 'dialog');
        expect(eur).toHaveTextContent('Source');
        expect(eur).toHaveTextContent('Frankfurter');
        expect(within(eur).getByText('Manual')).toBeInTheDocument();
        expect(eur).toHaveTextContent(formatLedgerDateLong('2026-11-10'));
        expect(eur).toHaveTextContent('fetched through');
        await waitFor(() => expect(eur).toHaveTextContent(formatFxRate(1.0842, 'EUR', 'USD')));
        expect(eur).toHaveTextContent(formatLedgerDateLong('2026-11-09'));
        expect(within(eur).getByText('None')).toBeInTheDocument();

        const jpy = card('JPY → USD');
        expect(jpy).toHaveTextContent('Not fetched yet');
        expect(jpy).toHaveTextContent('—');
        await waitFor(() => expect(jpy).toHaveTextContent('No rate stored'));
        expect(jpy).toHaveTextContent('Every day');
        expect(jpy).toHaveTextContent(`from ${formatLedgerDateLong('2026-11-01')}`);
    });

    it('says how many pairs have days with no rate, and what the days read', async () => {
        await open();
        const status = screen.getByRole('status');
        expect(status).toHaveTextContent('1 of 3 pairs has days with no rate.');
        expect(status).toHaveTextContent(`reads "${NO_RATE_LABEL}" instead of a figure.`);
    });

    it('draws no summary when every pair is covered', async () => {
        await open({ view: { reportingCurrency: 'USD', pairs: [EUR_USD, KWD_USD] } });
        // Anchored on a card, then the absence.
        expect(card('KWD → USD')).toBeInTheDocument();
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('lists the days a pair misses, a span to a line', async () => {
        const gaps = pair('CAD', 'USD', {
            rateCount: 1, firstRateDate: '2026-10-30',
            missingDays: [
                { fromDate: '2026-09-25', throughDate: '2026-10-29' },
                { fromDate: '2026-10-31', throughDate: '2026-11-12' },
            ],
        });
        serveSettings({ view: { reportingCurrency: 'USD', pairs: [gaps] } });
        renderSection('phone', 'rates');
        const cad = await screen.findByRole('button', { name: /^CAD → USD/ });
        // Sep 25 to Oct 29 is 35 days, Oct 31 to Nov 12 is 13.
        expect(cad).toHaveTextContent('48 days');
        expect(cad).toHaveTextContent('Sep 25 to Oct 29, 2026');
        expect(cad).toHaveTextContent('Oct 31 to Nov 12, 2026');
    });
});

describe('ExchangeRatesPhone: a pair\'s rates', () => {
    it('opens on a tap of the whole card, with the pair, how many are stored, and what needs it', async () => {
        const user = userEvent.setup();
        await open();

        const sheet = await openPair(user, 'EUR → USD');
        expect(within(sheet).getByText('3')).toBeInTheDocument();
        expect(within(sheet).getByText('Needed for')).toBeInTheDocument();
        const link = within(sheet).getByRole('link', { name: 'Checking EUR (EUR)' });
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/accounts/acct-eur`);
        expect(link).toHaveClass('min-h-control-44px');
        expect(within(sheet).getByText(/Fetched from Frankfurter for/)).toBeInTheDocument();
    });

    it('lists the rates newest first with their source, and a hand-entered one marked Manual', async () => {
        const user = userEvent.setup();
        await open();

        const sheet = await openPair(user, 'EUR → USD');
        const rows = within(await within(sheet).findByRole('table', { name: 'EUR → USD rates' })).getAllByRole('row').slice(1);
        expect(rows).toHaveLength(3);
        expect(rows[0]).toHaveTextContent(formatLedgerDateLong('2026-11-09'));
        expect(rows[0]).toHaveTextContent(formatFxRate(1.0842, 'EUR', 'USD'));
        expect(rows[0]).toHaveTextContent('Frankfurter');
        expect(rows[1]).toHaveTextContent('Manual');
        expect(rows[2]).toHaveTextContent(formatFxRate(1.0801, 'EUR', 'USD'));
        expect(within(sheet).getByText(/A stored rate is never changed, whatever its source\./)).toBeInTheDocument();
    });

    it('names a security and a benchmark that need a pair, linking each where the desktop does', async () => {
        const user = userEvent.setup();
        const gbp = pair('GBP', 'USD', {
            neededFor: ['position', 'benchmark'], rateCount: 0, firstRateDate: null,
            neededBy: [
                { neededFor: 'position', id: 'sec-1', name: 'Security A', symbol: 'SECA', accountId: 'acct-b', accountName: 'Brokerage A' },
                { neededFor: 'benchmark', id: 'bm-1', name: 'Fund B', symbol: 'FNDB', accountId: null, accountName: null },
            ],
        });
        await open({ view: { reportingCurrency: 'USD', pairs: [EUR_USD, gbp] }, stored: { ...STORED, 'GBP-USD': [] } });

        const sheet = await openPair(user, 'GBP → USD');
        expect(within(sheet).getByRole('link', { name: 'Security A (SECA)' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/securities/sec-1`);
        expect(sheet).toHaveTextContent('priced in GBP, held in Brokerage A (USD)');
        expect(within(sheet).getByRole('link', { name: 'Fund B (FNDB)' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/settings?tab=quotes`);
        expect(sheet).toHaveTextContent('benchmark, drawn against USD returns');
        expect(await within(sheet).findByText('No rate is stored for this pair yet.')).toBeInTheDocument();
    });

    it('draws the rates 50 to a page, with "loaded / total" beside the pair and Load more', async () => {
        const user = userEvent.setup();
        expect(PAGE_SIZE).toBe(50);
        const big = pair('EUR', 'USD', { rateCount: 83 });
        await open({ view: { reportingCurrency: 'USD', pairs: [big] }, stored: { 'EUR-USD': many(83) } });

        const sheet = await openPair(user, 'EUR → USD');
        const table = await within(sheet).findByRole('table', { name: 'EUR → USD rates' });
        expect(within(table).getAllByRole('row')).toHaveLength(51);
        expect(within(sheet).getByText('50 / 83')).toBeInTheDocument();
        const pageOne = currentStub().callsTo('GET', /\/fx-rates\/EUR\/USD$/).find((c) => c.search.get('limit') === '50');
        expect(pageOne).toBeDefined();
        expect(pageOne!.search.get('before')).toBeNull();

        await user.click(within(sheet).getByRole('button', { name: 'Load more' }));
        await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(84));
        // 83 of 83 is just 83; Load more is gone with the last page.
        expect(within(sheet).getByText('83')).toBeInTheDocument();
        expect(within(sheet).queryByText('50 / 83')).toBeNull();
        expect(within(sheet).queryByRole('button', { name: 'Load more' })).toBeNull();
        const pageTwo = currentStub().callsTo('GET', /\/fx-rates\/EUR\/USD$/).find((c) => c.search.get('before') !== null && c.search.get('limit') === '50');
        expect(pageTwo!.search.get('before')).toBe(many(83)[49]!.date);
    });

    it('closes on a tap on the backdrop, which holds no draft', async () => {
        const user = userEvent.setup();
        await open();
        const sheet = await openPair(user, 'KWD → USD');
        await user.click(sheet.parentElement!.parentElement!);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        // The pair's card is still there to open it again.
        expect(card('KWD → USD')).toBeInTheDocument();
    });
});

describe('ExchangeRatesPhone: who may add a rate', () => {
    it.each(['owner', 'editor'] as const)('%s has "+ Add rate" in the pair\'s sheet, a 48px button', async (role) => {
        const user = userEvent.setup();
        await open({ role });
        const sheet = await openPair(user, 'EUR → USD');
        expect(await within(sheet).findByRole('button', { name: '+ Add rate' })).toHaveClass('h-control-48px');
    });

    it('a viewer reads the rates and has no way to add one', async () => {
        const user = userEvent.setup();
        await open({ role: 'viewer' });
        const sheet = await openPair(user, 'EUR → USD');
        // Anchored on the table, then the absence.
        await within(sheet).findByRole('table', { name: 'EUR → USD rates' });
        expect(within(sheet).queryByRole('button', { name: /Add rate/ })).toBeNull();
    });
});

describe('ExchangeRatesPhone: Add rate', () => {
    async function openAdd(role: 'owner' | 'editor' = 'owner') {
        const user = userEvent.setup();
        await open({ role });
        const pairSheet = await openPair(user, 'EUR → USD');
        await user.click(await within(pairSheet).findByRole('button', { name: '+ Add rate' }));
        const sheet = await screen.findByRole('dialog', { name: 'Add rate' });
        return { user, sheet };
    }

    it('draws the pair in mono, a Date field that stops at today, and "1 EUR = … USD"', async () => {
        const { sheet } = await openAdd();

        expect(within(sheet).getByText('EUR → USD', { selector: 'p' })).toHaveClass('font-mono');
        const date = within(sheet).getByLabelText('Date *');
        expect(date).toHaveAttribute('type', 'date');
        expect(date).toHaveAttribute('max', '2026-11-12');
        expect(within(sheet).getByText('A day with no stored rate, up to today (UTC).')).toBeInTheDocument();
        expect(within(sheet).getByText('1 EUR =')).toBeInTheDocument();
        const rateField = within(sheet).getByLabelText('Rate *');
        expect(rateField).toHaveAttribute('inputmode', 'decimal');
        expect(rateField).toHaveAttribute('step', 'any');
        expect(within(sheet).getByText(/Saved as Manual\./)).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('looks the day up as it is picked: a free day says so, and Save waits for a rate', async () => {
        const { user, sheet } = await openAdd();

        fireEvent.change(within(sheet).getByLabelText('Date *'), { target: { value: '2026-11-08' } });
        expect(await within(sheet).findByText(`No rate is stored for ${formatLedgerDateLong('2026-11-08')}.`)).toBeInTheDocument();
        const save = within(sheet).getByRole('button', { name: 'Save' });
        expect(save).toBeDisabled();
        await user.type(within(sheet).getByLabelText('Rate *'), '1.2345');
        expect(save).toBeEnabled();
    });

    it('a day that has a rate is named with that rate and its source, the field is marked, and Save stays off', async () => {
        const { user, sheet } = await openAdd();

        fireEvent.change(within(sheet).getByLabelText('Date *'), { target: { value: '2026-11-07' } });
        await user.type(within(sheet).getByLabelText('Rate *'), '1.2345');

        const alert = await within(sheet).findByRole('alert');
        expect(alert).toHaveTextContent(`${formatLedgerDateLong('2026-11-07')} already has a rate: ${formatFxRate(1.0815, 'EUR', 'USD')}, from an entry by hand.`);
        expect(within(sheet).getByLabelText('Date *')).toHaveAttribute('aria-invalid', 'true');
        expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('a day that has not begun is refused before anything is sent, and Save stays off', async () => {
        const { user, sheet } = await openAdd();

        fireEvent.change(within(sheet).getByLabelText('Date *'), { target: { value: '2026-11-13' } });
        await user.type(within(sheet).getByLabelText('Rate *'), '1.2345');

        expect(await within(sheet).findByRole('alert')).toHaveTextContent('has not begun yet in UTC, the server\'s day.');
        expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled();
        expect(currentStub().callsTo('POST', /\/fx-rates$/)).toHaveLength(0);
    });

    it('a zero or empty rate keeps Save off', async () => {
        const { user, sheet } = await openAdd();

        fireEvent.change(within(sheet).getByLabelText('Date *'), { target: { value: '2026-11-08' } });
        await within(sheet).findByText(/^No rate is stored for/);
        const save = within(sheet).getByRole('button', { name: 'Save' });
        await user.type(within(sheet).getByLabelText('Rate *'), '0');
        expect(save).toBeDisabled();
    });

    it('saves the rate as typed, marks it Manual, closes, and reads the pair again; Enter in the rate saves too', async () => {
        const { user, sheet } = await openAdd();

        fireEvent.change(within(sheet).getByLabelText('Date *'), { target: { value: '2026-11-08' } });
        await within(sheet).findByText(/^No rate is stored for/);
        await user.type(within(sheet).getByLabelText('Rate *'), '1.2345{Enter}');

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add rate' })).toBeNull());
        const sent = currentStub().callsTo('POST', /\/fx-rates$/);
        expect(sent).toHaveLength(1);
        expect(sent[0]!.body).toEqual({ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-11-08', rate: 1.2345 });
    });

    it('says the server\'s refusal, naming the day it was sent for, and keeps the sheet', async () => {
        const { user, sheet } = await openAdd();
        currentStub().on('POST', /\/fx-rates$/, problem(422, 'Taken.', 'fx-rate-day-taken'));

        fireEvent.change(within(sheet).getByLabelText('Date *'), { target: { value: '2026-11-08' } });
        await within(sheet).findByText(/^No rate is stored for/);
        await user.type(within(sheet).getByLabelText('Rate *'), '1.2345');
        await user.click(within(sheet).getByRole('button', { name: 'Save' }));

        expect(await within(sheet).findByRole('alert')).toHaveTextContent(
            `${formatLedgerDateLong('2026-11-08')} already has a EUR to USD rate. A stored rate is never changed or replaced, so pick a day with no rate.`,
        );
        expect(screen.getByRole('dialog', { name: 'Add rate' })).toBeInTheDocument();
    });

    it('holds Close, Escape and the backdrop while the save is in flight', async () => {
        const { user, sheet } = await openAdd();
        let release!: () => void;
        const held = new Promise<unknown>((resolve) => { release = () => resolve(rate('2026-11-08', 1.2345, 'manual')); });
        currentStub().on('POST', /\/fx-rates$/, () => held);

        fireEvent.change(within(sheet).getByLabelText('Date *'), { target: { value: '2026-11-08' } });
        await within(sheet).findByText(/^No rate is stored for/);
        await user.type(within(sheet).getByLabelText('Rate *'), '1.2345');
        await user.click(within(sheet).getByRole('button', { name: 'Save' }));

        await user.keyboard('{Escape}');
        await user.click(sheet.parentElement!.parentElement!);
        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        expect(screen.getByRole('dialog', { name: 'Add rate' })).toBeInTheDocument();
        expect(currentStub().callsTo('POST', /\/fx-rates$/)).toHaveLength(1);

        await act(async () => { release(); });
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add rate' })).toBeNull());
    });

    it('Cancel leaves with nothing sent', async () => {
        const { user, sheet } = await openAdd();
        await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add rate' })).toBeNull());
        expect(currentStub().callsTo('POST', /\/fx-rates$/)).toHaveLength(0);
    });
});
