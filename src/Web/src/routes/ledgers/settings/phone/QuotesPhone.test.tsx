import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import {
    bench, currentStub, installSettingsHarness, renderSection, serveSettings, type Served,
} from './settingsPhoneFixtures';

// The phone's Quotes section (ADR-0057, ADR-0114 D1, D8): what it draws and does over the desktop
// panel's hooks. The writes' bodies against the desktop's are held in QuotesPhone.contract.test.tsx.
// Every fund, symbol and ledger here is invented.

installSettingsHarness();

const THREE = [bench('b1', 'SWF', { position: 1 }), bench('b2', 'SBF', { position: 2 }), bench('b3', 'SNE', { position: 3 })];

/** The section, once the providers, the reader's switches and the benchmarks are drawn. */
async function open(served: Served = {}) {
    serveSettings(served);
    renderSection('phone', 'quotes');
    await screen.findByRole('checkbox', { name: 'Enable Yahoo Finance' });
    await screen.findByRole('group', { name: 'Benchmarks' });
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}

const symbolField = () => screen.getByLabelText('Add a benchmark');

describe('QuotesPhone: the providers', () => {
    it('draws each as a card with what it fetches and sends, the On or Off word, and a 44px checkbox', async () => {
        await open({ enabled: ['yahoo'] });

        expect(screen.getByRole('heading', { level: 2, name: 'Quotes' })).toBeInTheDocument();
        const yahoo = screen.getByRole('checkbox', { name: 'Enable Yahoo Finance' });
        const frankfurter = screen.getByRole('checkbox', { name: 'Enable Frankfurter exchange rates' });
        expect(yahoo).toBeChecked();
        expect(frankfurter).not.toBeChecked();
        for (const box of [yahoo, frankfurter]) {
            expect(box).toHaveClass('size-icon-lg');
            expect(box.closest('label')).toHaveClass('min-h-control-44px');
        }
        expect(yahoo.closest('label')).toHaveTextContent('On');
        expect(frankfurter.closest('label')).toHaveTextContent('Off');
        expect(screen.getByText(/End-of-day prices from Yahoo Finance \(query1\.finance\.yahoo\.com\)/)).toBeInTheDocument();
        expect(screen.getByText('Sent: currency codes and dates only. No amounts and no account data.')).toBeInTheDocument();
    });

    it('has no Save button: a switch applies at once, with the whole list', async () => {
        const user = userEvent.setup();
        await open({ enabled: ['yahoo'] });

        await user.click(screen.getByRole('checkbox', { name: 'Enable Frankfurter exchange rates' }));

        await waitFor(() => expect(currentStub().callsTo('PUT', /\/preferences\/quotes$/)).toHaveLength(1));
        expect(currentStub().callsTo('PUT', /\/preferences\/quotes$/)[0]!.body)
            .toEqual({ enabledProviders: ['yahoo', 'frankfurter'] });
        // Anchored on the switch that landed.
        await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Enable Frankfurter exchange rates' })).toBeChecked());
        expect(screen.queryByRole('button', { name: /^save/i })).toBeNull();
    });

    it('sends one save for two switches pressed back to back, and keeps the first', async () => {
        const user = userEvent.setup();
        await open({ enabled: [] });
        let release!: () => void;
        const held = new Promise<unknown>((resolve) => { release = () => resolve({ enabledProviders: ['yahoo'] }); });
        currentStub().on('PUT', /\/preferences\/quotes$/, () => held);

        await user.click(screen.getByRole('checkbox', { name: 'Enable Yahoo Finance' }));
        await user.click(screen.getByRole('checkbox', { name: 'Enable Frankfurter exchange rates' }));

        expect(currentStub().callsTo('PUT', /\/preferences\/quotes$/)).toHaveLength(1);
        expect(currentStub().callsTo('PUT', /\/preferences\/quotes$/)[0]!.body).toEqual({ enabledProviders: ['yahoo'] });
        await act(async () => { release(); });
    });

    it('is open to a viewer, who makes the choice too and has no schedule', async () => {
        const user = userEvent.setup();
        await open({ role: 'viewer', enabled: [] });

        await user.click(screen.getByRole('checkbox', { name: 'Enable Yahoo Finance' }));
        await waitFor(() => expect(currentStub().callsTo('PUT', /\/preferences\/quotes$/)).toHaveLength(1));
        // Anchored on the switch the viewer made, then the absence.
        await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Enable Yahoo Finance' })).toBeChecked());
        expect(screen.queryByLabelText('Daily run time')).toBeNull();
    });

    it('says a refused save', async () => {
        const user = userEvent.setup();
        await open({ enabled: [] });
        currentStub().on('PUT', /\/preferences\/quotes$/, problem(500, 'Could not save.'));
        await user.click(screen.getByRole('checkbox', { name: 'Enable Yahoo Finance' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not save.');
    });

    it('says no provider is available when the install offers none', async () => {
        serveSettings({ providers: [] });
        renderSection('phone', 'quotes');
        expect(await screen.findByText('No external market-data providers are available.')).toBeInTheDocument();
    });
});

describe('QuotesPhone: the daily refresh', () => {
    it('is an editor\'s: the touch form with the desktop\'s label and note', async () => {
        await open({ role: 'editor' });
        const time = await screen.findByLabelText('Daily run time');
        expect(time.className).toContain('h-control-48px');
        expect(screen.getByRole('checkbox', { name: 'Refresh prices and exchange rates automatically each day' })).toBeInTheDocument();
        expect(screen.getByText(/uses the providers enabled above/)).toBeInTheDocument();
    });
});

describe('QuotesPhone: benchmarks', () => {
    it('lists each with its name, symbol and currency, and a 48px Remove for a reader who can write', async () => {
        await open({ benchmarks: [THREE[0]!, bench('b9', 'SNE', { name: 'SNE', currencyCode: 'CAD' })] });

        const rows = within(screen.getByRole('list', { name: 'Benchmarks' })).getAllByRole('listitem');
        expect(rows).toHaveLength(2);
        expect(rows[0]).toHaveTextContent('Fund SWF SWF');
        expect(rows[0]).toHaveTextContent('USD');
        // A name that is the symbol is not said twice.
        expect(rows[1]).toHaveTextContent(/^SNE\s*CAD/);
        const remove = within(rows[0]!).getByRole('button', { name: 'Remove SWF' });
        expect(remove).toHaveClass('h-control-48px');
        expect(screen.getByText('Funds and ETFs only · 2 of 3 used.')).toBeInTheDocument();
    });

    it('says "No benchmarks yet." with the way to add one', async () => {
        await open({ benchmarks: [] });
        expect(screen.getByText(/No benchmarks yet\. Add a fund or ETF below/)).toBeInTheDocument();
    });

    it('a viewer reads the list: no Remove, no add form', async () => {
        await open({ role: 'viewer', benchmarks: [THREE[0]!] });
        const rows = within(screen.getByRole('list', { name: 'Benchmarks' })).getAllByRole('listitem');
        expect(rows).toHaveLength(1);
        expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
        expect(screen.queryByLabelText('Add a benchmark')).toBeNull();
    });

    it('the symbol field asks the keyboard for capitals, and Add stays off until a symbol is typed', async () => {
        const user = userEvent.setup();
        await open({ benchmarks: [] });

        const field = symbolField();
        expect(field).toHaveAttribute('autocapitalize', 'characters');
        expect(field).toHaveAttribute('autocomplete', 'off');
        expect(field).toHaveAttribute('spellcheck', 'false');
        expect(field).toHaveAttribute('placeholder', 'Fund or ETF symbol, e.g. VT');
        const add = screen.getByRole('button', { name: 'Add' });
        expect(add).toBeDisabled();
        expect(add).toHaveClass('h-control-48px');

        await user.type(field, '  ');
        expect(add).toBeDisabled();
        await user.type(field, 'vt');
        expect(add).toBeEnabled();
    });

    it('adds the symbol trimmed and upper-cased, and clears the field once it lands', async () => {
        const user = userEvent.setup();
        await open({ benchmarks: [] });

        await user.type(symbolField(), ' vt ');
        await user.click(screen.getByRole('button', { name: 'Add' }));

        await waitFor(() => expect(currentStub().callsTo('POST', /\/benchmarks$/)).toHaveLength(1));
        expect(currentStub().callsTo('POST', /\/benchmarks$/)[0]!.body).toEqual({ symbol: 'VT' });
        await waitFor(() => expect(symbolField()).toHaveValue(''));
    });

    it('says why a symbol was refused, in the desktop\'s words, naming it, and marks the field invalid', async () => {
        const user = userEvent.setup();
        await open({ benchmarks: [] });
        currentStub().on('POST', /\/benchmarks$/, problem(422, 'An index.', 'benchmark-is-index'));

        await user.type(symbolField(), 'spx');
        await user.click(screen.getByRole('button', { name: 'Add' }));

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'SPX is an index, not a fund. An index has no dividend-adjusted close, so it cannot show total return. Add a fund or ETF that tracks it.',
        );
        expect(symbolField()).toHaveAttribute('aria-invalid', 'true');
    });

    it('at three, adding is unavailable before anything is typed, with the reason as a hint line', async () => {
        await open({ benchmarks: THREE });

        expect(screen.getByText('3 of 3 used. Remove one to add another.')).toBeInTheDocument();
        expect(symbolField()).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    });

    it('with Yahoo Finance off, says so with a 44px way to the switch, which takes focus', async () => {
        const user = userEvent.setup();
        await open({ enabled: [], benchmarks: [] });

        expect(screen.getByText(/Adding a benchmark checks the symbol with Yahoo Finance, which is off for this ledger\./)).toBeInTheDocument();
        expect(symbolField()).toBeDisabled();
        const way = screen.getByRole('button', { name: 'Turn on Yahoo Finance above' });
        expect(way).toHaveClass('min-h-control-44px');
        await user.click(way);
        expect(screen.getByRole('checkbox', { name: 'Enable Yahoo Finance' })).toHaveFocus();
    });

    it('Remove asks first in a confirm sheet naming the fund, and sends nothing until confirmed', async () => {
        const user = userEvent.setup();
        await open({ benchmarks: [THREE[0]!] });

        await user.click(screen.getByRole('button', { name: 'Remove SWF' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove “Fund SWF (SWF)”?' });
        expect(confirm).toHaveTextContent('Saved Returns reports that compare with SWF will show no benchmark until SWF is added again.');
        expect(currentStub().callsTo('DELETE', /\/benchmarks\//)).toHaveLength(0);

        await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(currentStub().callsTo('DELETE', /\/benchmarks\/b1$/)).toHaveLength(1));
    });

    it('Cancel sends nothing', async () => {
        const user = userEvent.setup();
        await open({ benchmarks: [THREE[0]!] });

        await user.click(screen.getByRole('button', { name: 'Remove SWF' }));
        await user.click(within(await screen.findByRole('dialog', { name: /^Remove “/ })).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(currentStub().callsTo('DELETE', /\/benchmarks\//)).toHaveLength(0);
    });

    it('a removed row hands focus to the next row\'s Remove', async () => {
        const user = userEvent.setup();
        await open({ benchmarks: [THREE[0]!, THREE[1]!] });
        // The list is read again after the delete: serve it without the removed row.
        currentStub().on('DELETE', /\/benchmarks\/b1$/, () => {
            currentStub().on('GET', /\/benchmarks$/, [THREE[1]!]);
            return undefined;
        });

        await user.click(screen.getByRole('button', { name: 'Remove SWF' }));
        await user.click(within(await screen.findByRole('dialog', { name: /^Remove “/ })).getByRole('button', { name: 'Remove' }));

        await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove SWF' })).toBeNull());
        await waitFor(() => expect(screen.getByRole('button', { name: 'Remove SBF' })).toHaveFocus());
    });
});
