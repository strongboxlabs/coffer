import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { problem } from '@/lib/annotations/fetchStub';
import { sheetEntriesOpen } from '@/components/ui/sheetHistory';
import type { LedgerConsistencyReport } from '@/lib/types';

import { REPAIR_EFFECT } from '../settingsModel';
import {
    CLEAN, DRIFT, LEDGER_ID, LEDGER_URL, SETTINGS_PATH,
    currentStub, driftEvent, here, installHarness, projection, renderSection, serve, type Role,
} from './generalMembersTestKit';

// Settings, General on a phone (ADR-0135): the desktop panel's other drawing over the same
// hooks. What each reader is offered, the report as cards, the findings sheet, the arrival check that
// keeps the reader on the section, and the typed-name delete. The request bodies are held equal to the
// desktop's in GeneralPhone.contract.test.tsx. Every name and figure is synthetic.

installHarness();

const ledgerPath = new RegExp(`^${LEDGER_URL}$`);
const checkPath = /\/balances\/consistency$/;
const repairPath = (p: string) => new RegExp(`/balances/consistency/${p}/repair$`);

async function open(role: Role = 'owner', { at = '', events = [] as Array<Record<string, unknown>> } = {}) {
    serve({ role, events });
    const view = renderSection('phone', 'general', { at });
    await screen.findByRole('heading', { name: 'General' });
    // Settled: the ledger read has landed, so the role-gated parts are drawn for this reader.
    if (role === 'owner') {
        await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue('Ledger A'));
    } else {
        await waitFor(() => expect(document.querySelector('[data-ledger-name]')).toHaveTextContent('Ledger A'));
    }
    return { user: userEvent.setup(), ...view };
}

const check = () => screen.getByRole('button', { name: 'Check consistency' });

async function runCheck(report: LedgerConsistencyReport, role: Role = 'owner') {
    const view = await open(role);
    currentStub().on('POST', checkPath, report);
    await view.user.click(check());
    await screen.findAllByText(/ — /);
    return view;
}

describe('GeneralPhone, what each reader is offered', () => {
    it('draws an owner the name field, the currency row, Maintenance and the Danger zone', async () => {
        await open('owner');

        const name = screen.getByLabelText('Name');
        expect(name).toHaveValue('Ledger A');
        expect(name.className).toContain('h-control-48px');
        expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled();
        expect(screen.getByRole('button', { name: /^Currency/ })).toHaveTextContent('USD');
        expect(screen.getByRole('button', { name: 'Change currency' })).toBeDisabled();
        expect(screen.getByText('Maintenance')).toBeInTheDocument();
        expect(screen.getByText('Danger zone')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Delete ledger' })).toBeInTheDocument();
    });

    // The card's title is the phone's 16px in the desktop's weight; its sentence is the 13px note.
    it('draws the Danger zone card\'s title at 16px medium over a 13px sentence and a 48px Delete ledger', async () => {
        await open('owner');

        const title = screen.getByText('Delete this ledger');
        expect(title).toHaveClass('text-base', 'font-medium');
        expect(title).not.toHaveClass('text-sm');
        expect(screen.getByText(/^Permanently removes the ledger and/)).toHaveClass('text-[0.8125rem]');
        expect(screen.getByRole('button', { name: 'Delete ledger' })).toHaveClass('h-control-48px', 'w-full');
    });

    it.each(['editor', 'viewer'] as const)('reads %s the name and the currency, with no write and no Danger zone', async (role) => {
        await open(role);

        // Anchored: the name and the currency are on screen, as text.
        expect(document.querySelector('[data-ledger-name]')).toHaveTextContent('Ledger A');
        expect(document.querySelector('[data-reporting-currency]')).toHaveTextContent('USD');
        expect(screen.queryByLabelText('Name')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Currency/ })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Change currency' })).toBeNull();
        expect(screen.queryByText('Danger zone')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Delete ledger' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Check consistency' })).toBeInTheDocument();
    });

    it('says what the reporting currency is in the desktop\'s words', async () => {
        await open('owner');
        const desktop = renderSection('desktop', 'general');
        await screen.findAllByText(/Totals that combine accounts are shown in this currency/);
        const paragraphs = screen.getAllByText(/Totals that combine accounts are shown in this currency|A combined total is converted at the rate/);
        const words = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        // Two paragraphs per drawing, the same in both.
        expect(paragraphs).toHaveLength(4);
        expect(words(paragraphs[0]!)).toBe(words(paragraphs[2]!));
        expect(words(paragraphs[1]!)).toBe(words(paragraphs[3]!));
        desktop.unmount();
    });
});

describe('GeneralPhone, the report', () => {
    it('draws one card per projection in the report\'s order, each healthy or out of step', async () => {
        await runCheck(DRIFT);

        expect(screen.getByText(/Running balances —/)).toHaveTextContent('Running balances — healthy, 12 checked');
        expect(screen.getByText(/Realized gains —/)).toHaveTextContent('Realized gains — 3 of 12');
        const labels = screen.getAllByText(/^(Running balances|Realized gains) —/).map((p) => p.textContent?.split(' —')[0]);
        expect(labels).toEqual(['Running balances', 'Realized gains']);
    });

    it.each(['owner', 'editor'] as const)('gives %s one Repair for an out-of-step projection, with what it will do', async (role) => {
        await runCheck(DRIFT, role);

        expect(screen.getAllByRole('button', { name: /^Repair / })).toHaveLength(1);
        expect(screen.getByRole('button', { name: 'Repair realized gains' })).toBeInTheDocument();
        const effect = screen.getByText(REPAIR_EFFECT.realized_gains!);
        expect(effect.className).toContain(PHONE_FIELD_TEXT.note);
    });

    it('gives a viewer the report with no Repair and no line about what Repair does', async () => {
        await runCheck(DRIFT, 'viewer');

        // Anchored: the out-of-step card and its findings row are on screen.
        expect(screen.getByText(/Realized gains —/)).toHaveTextContent('3 of 12');
        expect(screen.getByRole('button', { name: /Show 3 mismatches/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Repair / })).toBeNull();
        expect(screen.queryByText(REPAIR_EFFECT.realized_gains!)).toBeNull();
    });

    it('says a clean ledger is healthy, with no Repair and no findings row', async () => {
        await runCheck(CLEAN);

        expect(screen.getByText(/Running balances —/)).toHaveTextContent('healthy, 12 checked');
        expect(screen.queryByRole('button', { name: /^Repair / })).toBeNull();
        expect(screen.queryByRole('button', { name: /Show \d+ mismatch/ })).toBeNull();
    });

    it('lists the positions sold beyond what they held, with a link to the register and no repair', async () => {
        await runCheck(DRIFT);

        expect(screen.getByText(/Positions sold beyond what they held/)).toBeInTheDocument();
        const link = screen.getByRole('link', { name: 'Brokerage A · Fund A' });
        expect(link).toHaveAttribute('href', expect.stringContaining('/accounts/a1'));
        expect(screen.getByText(/sold 12\.3456 more shares than were held/)).toBeInTheDocument();
    });

    it('lists the prices worth a look and the amounts with too many decimals as advisories, in the desktop\'s words', async () => {
        const advisory = {
            ...CLEAN,
            unbackedPrices: [{
                securityId: 's1', security: 'Fund A', count: 2, earliest: '2026-01-02', latest: '2026-02-03',
                holdingValue: null, rateUnavailable: [], currencyCode: 'USD',
            }],
            unfitAmounts: [{
                kind: 'transaction', accountId: 'a1', account: 'Checking A', headerId: 'h1',
                currencyCode: 'USD', date: '2026-03-04', amount: 12.345,
            }],
        } as unknown as LedgerConsistencyReport;
        await runCheck(advisory);

        expect(screen.getByText('Prices worth a look')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Fund A' })).toHaveAttribute('href', expect.stringContaining('/securities/s1'));
        expect(screen.getByText('Amounts with more decimals than their currency')).toBeInTheDocument();
        // No Repair on an advisory.
        expect(screen.queryByRole('button', { name: /^Repair / })).toBeNull();
    });

    it('says what a repair could not rewrite, each with why', async () => {
        const view = await runCheck({
            ...DRIFT,
            projections: [projection('quote_currency', { healthy: false, mismatchedCount: 1, mismatches: [
                { scope: 'Fund A', field: 'currency', stored: 'USD', expected: 'GBP', diff: 0, securityId: 's1', reason: 'unconfirmed' },
            ] })],
            oversold: [],
        } as unknown as LedgerConsistencyReport);
        currentStub().on('POST', repairPath('quote_currency'), {
            projection: 'quote_currency',
            repaired: projection('quote_currency'),
            after: DRIFT,
            notRepaired: [{ scope: 'Fund A', field: 'currency', stored: 'USD', expected: 'GBP', diff: 0, securityId: 's1', reason: 'unconfirmed' }],
        });

        await view.user.click(screen.getByRole('button', { name: /^Repair / }));

        expect(await screen.findByText(/not repaired/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Fund A' })).toHaveAttribute('href', expect.stringContaining('/securities/s1'));
    });
});

describe('GeneralPhone, the findings sheet', () => {
    const MANY = {
        ...DRIFT,
        projections: [
            projection('realized_gains', {
                healthy: false,
                mismatchedCount: 40,
                mismatches: (DRIFT.projections[1] as unknown as { mismatches: unknown[] }).mismatches,
            }),
        ],
    } as unknown as LedgerConsistencyReport;

    it('opens from "Show N mismatches" with "Showing X of Y" and each finding linked to its register or security', async () => {
        const view = await runCheck(DRIFT);

        await view.user.click(screen.getByRole('button', { name: 'Show 3 mismatches' }));

        const sheet = await screen.findByRole('dialog', { name: 'Realized gains' });
        expect(within(sheet).getByText('Showing 3 of 3.')).toBeInTheDocument();
        expect(within(sheet).getByRole('link', { name: 'Brokerage A / Fund A' }))
            .toHaveAttribute('href', expect.stringContaining('/accounts/a1'));
        expect(within(sheet).getByRole('link', { name: 'Brokerage A / Fund B' }))
            .toHaveAttribute('href', expect.stringContaining('/securities/s2'));
        expect(within(sheet).getAllByText(/stored \d+, expected \d+/)).toHaveLength(3);
    });

    it('says Repair fixes all of them when the list is shorter than the count, for a reader who can repair', async () => {
        const view = await runCheck(MANY);
        await view.user.click(screen.getByRole('button', { name: 'Show 3 mismatches' }));

        const sheet = await screen.findByRole('dialog', { name: 'Realized gains' });
        expect(within(sheet).getByText(/Showing 3 of 40\./)).toHaveTextContent('Repair fixes all of them, not only the ones listed.');
    });

    it('does not offer a viewer the Repair line', async () => {
        const view = await runCheck(MANY, 'viewer');
        await view.user.click(screen.getByRole('button', { name: 'Show 3 mismatches' }));

        const sheet = await screen.findByRole('dialog', { name: 'Realized gains' });
        // Anchored: the count line is drawn.
        expect(within(sheet).getByText(/Showing 3 of 40\./)).toBeInTheDocument();
        expect(within(sheet).queryByText(/Repair fixes all of them/)).toBeNull();
    });

    it('gives the sheet\'s history entry back before a finding\'s link navigates', async () => {
        const view = await runCheck(DRIFT);
        await view.user.click(screen.getByRole('button', { name: 'Show 3 mismatches' }));
        const sheet = await screen.findByRole('dialog', { name: 'Realized gains' });
        expect(sheetEntriesOpen()).toBe(1);

        await view.user.click(within(sheet).getByRole('link', { name: 'Brokerage A / Fund A' }));

        await screen.findByText('register page');
        expect(here(view.router)).toBe(`/ledgers/${LEDGER_ID}/accounts/a1?focus=h1`);
        expect(sheetEntriesOpen()).toBe(0);
    });
});

describe('GeneralPhone, the arrival check', () => {
    it('keeps the reader on General after the check runs: the address strips to tab=general, not to nothing', async () => {
        serve({ role: 'owner' });
        currentStub().on('POST', checkPath, DRIFT);
        const view = renderSection('phone', 'general', { at: '?check=true' });

        await screen.findByText(/Realized gains —/);
        expect(currentStub().callsTo('POST', checkPath)).toHaveLength(1);
        await waitFor(() => expect(here(view.router)).toBe(`${SETTINGS_PATH}?tab=general`), { timeout: 1500 });
        // The report the check drew is still on screen.
        expect(screen.getByRole('button', { name: 'Show 3 mismatches' })).toBeInTheDocument();
    });

    it('leaves the desktop twin stripping to nothing, as its General is the default tab', async () => {
        serve({ role: 'owner' });
        currentStub().on('POST', checkPath, DRIFT);
        const view = renderSection('desktop', 'general', { at: '?check=true' });

        await screen.findByText(/Realized gains —/);
        await waitFor(() => expect(here(view.router)).toBe(SETTINGS_PATH));
    });

    it('runs the check once however often the address is read', async () => {
        serve({ role: 'owner' });
        currentStub().on('POST', checkPath, CLEAN);
        const view = renderSection('phone', 'general', { at: '?check=true' });

        await screen.findByText(/Running balances —/);
        await waitFor(() => expect(here(view.router)).toBe(`${SETTINGS_PATH}?tab=general`), { timeout: 1500 });
        expect(currentStub().callsTo('POST', checkPath)).toHaveLength(1);
    });
});

describe('GeneralPhone, the drift banner', () => {
    it('says drift is unresolved, in the desktop\'s words, and that each finding can be repaired for a reader who can repair', async () => {
        await open('owner', { events: [driftEvent()] });

        const banner = await screen.findByRole('status');
        expect(banner).toHaveTextContent('A consistency check reported drift on');
        expect(banner).toHaveTextContent('and nothing has reported it healthy since.');
        expect(banner).toHaveTextContent('each one it names can be repaired from here');
    });

    it('does not promise a viewer a repair', async () => {
        await open('viewer', { events: [driftEvent()] });

        const banner = await screen.findByRole('status');
        expect(banner).toHaveTextContent('Run the check to see which figures disagree.');
        expect(banner).not.toHaveTextContent('repaired from here');
    });

    it('says nothing once the log calls the drift healthy since', async () => {
        await open('owner', { events: [driftEvent('2026-09-27T04:00:00Z')] });
        await waitFor(() => expect(currentStub().callsTo('GET', /notifications\/events$/)).toHaveLength(1));

        expect(screen.queryByText(/A consistency check reported drift on/)).toBeNull();
    });
});

describe('GeneralPhone, the reporting currency', () => {
    it('opens a searchable sheet from the picker row, and a pick enables Change currency', async () => {
        const { user } = await open('owner');

        await user.click(screen.getByRole('button', { name: /^Currency/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Currency' });
        await user.click(within(sheet).getByRole('button', { name: /^EUR/ }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('button', { name: /^Currency/ })).toHaveTextContent('EUR');
        expect(screen.getByRole('button', { name: 'Change currency' })).toBeEnabled();
    });

    it('gives focus to the picker row when a change lands and leaves Change currency with nothing to send', async () => {
        const { user } = await open('owner');
        let stored = 'USD';
        currentStub()
            .on('GET', /^\/api\/ledgers$/, () => [{ id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: stored }])
            .on('PATCH', ledgerPath, () => { stored = 'EUR'; return undefined; });
        await user.click(screen.getByRole('button', { name: /^Currency/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Currency' });
        await user.click(within(sheet).getByRole('button', { name: /^EUR/ }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await user.click(screen.getByRole('button', { name: 'Change currency' }));

        await waitFor(() => expect(screen.getByRole('button', { name: 'Change currency' })).toBeDisabled());
        expect(currentStub().callsTo('PATCH', ledgerPath)[0]!.body).toEqual({ currencyCode: 'EUR' });
        expect(screen.getByRole('button', { name: /^Currency/ })).toHaveFocus();
    });
});

describe('GeneralPhone, delete', () => {
    it('asks for the ledger\'s name in a sheet with a 48px field, and Delete ledger waits for it', async () => {
        const { user } = await open('owner');

        await user.click(screen.getByRole('button', { name: 'Delete ledger' }));

        const sheet = await screen.findByRole('dialog');
        const field = within(sheet).getByLabelText(/Type/);
        expect(field.className).toContain('h-control-48px');
        const confirm = within(sheet).getByRole('button', { name: 'Delete ledger' });
        expect(confirm).toBeDisabled();
        await user.type(field, 'Ledger');
        expect(confirm).toBeDisabled();
        await user.type(field, ' A');
        expect(confirm).toBeEnabled();
        expect(currentStub().callsTo('DELETE', ledgerPath)).toHaveLength(0);
    });

    it('sends nothing for a cancel, and a reopened sheet starts with an empty field', async () => {
        const { user } = await open('owner');
        await user.click(screen.getByRole('button', { name: 'Delete ledger' }));
        const first = await screen.findByRole('dialog');
        await user.type(within(first).getByLabelText(/Type/), 'Ledger A');

        await user.click(within(first).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await user.click(screen.getByRole('button', { name: 'Delete ledger' }));

        const again = await screen.findByRole('dialog');
        expect(within(again).getByLabelText(/Type/)).toHaveValue('');
        expect(currentStub().callsTo('DELETE', ledgerPath)).toHaveLength(0);
    });

    it('deletes the ledger and lands on the ledger list', async () => {
        const { user, router } = await open('owner');
        currentStub().on('DELETE', ledgerPath, undefined);
        await user.click(screen.getByRole('button', { name: 'Delete ledger' }));
        const sheet = await screen.findByRole('dialog');
        await user.type(within(sheet).getByLabelText(/Type/), 'ledger a');

        await user.click(within(sheet).getByRole('button', { name: 'Delete ledger' }));

        await screen.findByText('ledger list');
        expect(here(router)).toBe('/');
        expect(currentStub().callsTo('DELETE', ledgerPath)).toHaveLength(1);
    });

    it('says the refusal inside the sheet, where the reader is looking', async () => {
        const { user } = await open('owner');
        currentStub().on('DELETE', ledgerPath, problem(422, 'Another change is running.', 'ledger-write-busy'));
        await user.click(screen.getByRole('button', { name: 'Delete ledger' }));
        const sheet = await screen.findByRole('dialog');
        await user.type(within(sheet).getByLabelText(/Type/), 'Ledger A');

        await user.click(within(sheet).getByRole('button', { name: 'Delete ledger' }));

        expect(await within(sheet).findByRole('alert')).toHaveTextContent('Another change is running.');
    });
});

describe('GeneralPhone, rename', () => {
    it('enables Rename for a changed name, sends it, and leaves Rename waiting on nothing once it lands', async () => {
        const { user } = await open('owner');
        currentStub().on('PATCH', ledgerPath, undefined);
        const rename = screen.getByRole('button', { name: 'Rename' });
        expect(rename).toBeDisabled();

        await user.clear(screen.getByLabelText('Name'));
        expect(rename).toBeDisabled();
        await user.type(screen.getByLabelText('Name'), 'Ledger B');
        expect(rename).toBeEnabled();
        await user.click(rename);

        await waitFor(() => expect(currentStub().callsTo('PATCH', ledgerPath)).toHaveLength(1));
        expect(currentStub().callsTo('PATCH', ledgerPath)[0]!.body).toEqual({ name: 'Ledger B' });
    });

    it('says the refusal under the field', async () => {
        const { user } = await open('owner');
        currentStub().on('PATCH', ledgerPath, problem(422, 'A ledger needs a name.', 'ledger-name-required'));

        await user.type(screen.getByLabelText('Name'), '2');
        await user.click(screen.getByRole('button', { name: 'Rename' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('A ledger needs a name.');
    });
});
