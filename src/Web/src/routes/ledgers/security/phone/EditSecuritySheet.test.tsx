import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { SecurityComponent } from '@/lib/types';

import { VEHICLE_TYPES } from '../securityClassification';
import { MULTI_ASSET_SWITCH_REASON } from './EditSecuritySheet';
import { SLEEVES_DESKTOP_NOTE } from './SleevesBox';
import {
    COMPONENTS, LEDGER, MULTI, ONE_SECURITY, SECURITY, SLEEVES, conflictOf, detail, renderEditSheet, serve,
    type Served,
} from './securitySheetsFixtures';

/**
 * Edit security on a phone, mocked at `fetch`: what it draws (the form at the phone's size, the
 * classification as picker rows, the sleeves read-only, no "Back to catalog"), the defect where a save
 * before a multi-asset security's sleeves were read would replace them with nothing (Save waits for the
 * read, on this drawing too), the refusal of a switch onto multi-asset, a stale version answered by a
 * sheet, and how Close, Escape and Back leave it. The write contract, held equal to the desktop dialog's,
 * is EditSecuritySheet.contract.test.tsx. No money is written: the PATCH body is the security's fields,
 * the PUT its sleeves. Every name and figure is synthetic.
 */

let stub: FetchStub;
let served: Served;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    localStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); });

const grabBarOf = (dialog: HTMLElement) => dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');
const reasons = () => screen.queryByRole('list', { name: 'Why this cannot be saved' });
const patches = () => stub.callsTo('PATCH', ONE_SECURITY);
const puts = () => stub.callsTo('PUT', COMPONENTS);
const writes = () => stub.calls.filter((c) => c.method === 'PATCH' || c.method === 'PUT');
const versionOf = (call: StubbedCall) => (call.body as { version: number }).version;
const saveButton = () => screen.getByRole('button', { name: 'Save' });

/** Serves the security and its sleeves, draws the sheet over a client already holding it. */
async function open(opts: { security?: ReturnType<typeof detail>; components?: unknown } = {}) {
    const security = opts.security ?? detail();
    served = serve(stub, { security, components: opts.components ?? [] });
    const view = renderEditSheet({ security });
    await screen.findByRole('dialog', { name: 'Edit security' });
    return { ...view, user: userEvent.setup({ delay: null }) };
}

/** Takes the option `option` of the picker row `row`, in the sheet it opens. */
async function pick(user: ReturnType<typeof userEvent.setup>, row: RegExp, sheetTitle: string, option: string) {
    await user.click(screen.getByRole('button', { name: row }));
    const sheet = await screen.findByRole('dialog', { name: sheetTitle });
    await user.click(within(sheet).getByRole('button', { name: option }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: sheetTitle })).toBeNull());
}

/** Lets what a Back gave back arrive, as the browser's history delivers it a task later. */
const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 150)); });
async function pressBack() {
    await act(async () => {
        window.history.back();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await settle();
}

describe('EditSecuritySheet: what it draws', () => {
    it('is one full-height editor sheet: the form at the phone size, Cancel and Save, no Back to catalog', async () => {
        await open();

        const sheet = screen.getByRole('dialog', { name: 'Edit security' });
        expect(within(sheet).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(saveButton()).toBeInTheDocument();
        for (const label of [/^Ticker/, /^Quote symbol/, /^CUSIP/, /^Name/, /^Share decimals/]) {
            expect(within(sheet).getByLabelText(label)).toHaveClass('h-control-48px');
        }
        expect(grabBarOf(sheet)).toBeNull();
        expect(screen.queryByRole('button', { name: /Back to catalog/ })).toBeNull();
    });

    it('keeps the native Asset class select, with the desktop\'s options', async () => {
        await open();

        const select = screen.getByLabelText('Asset class') as HTMLSelectElement;
        expect(select.tagName).toBe('SELECT');
        expect(select).toHaveClass('h-control-48px');
        expect(within(select).getAllByRole('option').map((o) => o.textContent)).toContain('multi asset');
    });

    it('seeds every field from the security as the page holds it', async () => {
        await open({ security: detail({ ticker: 'SECA', cusip: '000AAA001', quoteSymbol: 'QSA', shareDecimals: 6 }) });

        expect(screen.getByLabelText(/^Ticker/)).toHaveValue('SECA');
        expect(screen.getByLabelText(/^CUSIP/)).toHaveValue('000AAA001');
        expect(screen.getByLabelText(/^Quote symbol/)).toHaveValue('QSA');
        expect(screen.getByLabelText(/^Name/)).toHaveValue('Security A');
        expect(screen.getByLabelText(/^Share decimals/)).toHaveValue('6');
        expect(screen.getByLabelText('Asset class')).toHaveValue('equity');
    });

    it('draws Active as a teal box on a 44 px row, and sends it changed', async () => {
        const { user } = await open();

        const active = screen.getByLabelText('Active');
        expect(active).toBeChecked();
        expect(active).toHaveClass('size-icon-lg');
        expect(active.closest('label')).toHaveClass('min-h-control-44px');
        await user.click(active);
        await user.click(saveButton());

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ isActive: false, version: 3 });
    });

    it('draws Public quote symbol and Auto-update prices as teal boxes on 44 px rows, hints at the 13 px note size', async () => {
        await open({ security: detail({ quoteSymbol: 'QSA' }) });

        for (const name of [/^Public quote symbol/, 'Auto-update prices']) {
            const box = screen.getByLabelText(name);
            expect(box).toHaveClass('size-icon-lg');
            expect(box.closest('label')).toHaveClass('min-h-control-44px');
        }
        const hint = screen.getByText(/Uncheck for a private/);
        expect(hint).toHaveClass('text-[0.8125rem]');
        expect(hint).not.toHaveClass('text-xs');
    });

    it('prints the Auto-update prices hint at the 13 px note size when there is no symbol', async () => {
        await open({ security: detail({ ticker: null, quoteSymbol: null }) });

        const hint = screen.getByText('Add a ticker or quote symbol to enable.');
        expect(hint).toHaveClass('text-[0.8125rem]');
        expect(hint).not.toHaveClass('text-xs');
        expect(screen.getByLabelText(/^Auto-update prices/)).toBeDisabled();
    });

    it('keeps Save off for an empty name and for share decimals out of range, and says nothing under the footer', async () => {
        const { user } = await open();
        expect(saveButton()).toBeEnabled();

        await user.clear(screen.getByLabelText(/^Name/));
        expect(saveButton()).toBeDisabled();
        await user.type(screen.getByLabelText(/^Name/), 'Security B');
        expect(saveButton()).toBeEnabled();
        await user.clear(screen.getByLabelText(/^Share decimals/));
        await user.type(screen.getByLabelText(/^Share decimals/), '13');
        expect(saveButton()).toBeDisabled();
        expect(screen.getByText('Enter a whole number from 0 to 12.')).toBeInTheDocument();
        // The footer prints no pre-save reason for the form's own refusals: the field says it.
        expect(reasons()).toBeNull();
    });
});

describe('EditSecuritySheet: the classification as picker rows', () => {
    it('shows Size and Style for an equity security and no Duration or Credit', async () => {
        await open({ security: detail({ assetClass: 'equity' }) });

        expect(screen.getByRole('button', { name: /^Size/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Style/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Duration/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Credit/ })).toBeNull();
    });

    it('shows Duration and Credit for a fixed-income security and no Size or Style', async () => {
        await open({ security: detail({ assetClass: 'fixed_income' }) });

        expect(screen.getByRole('button', { name: /^Duration/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Credit/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Size/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Style/ })).toBeNull();
    });

    it('follows the asset class as it is changed, and sends the other pair cleared', async () => {
        const { user } = await open({ security: detail({ assetClass: 'equity', equitySize: 'large', equityStyle: 'value' }) });

        await user.selectOptions(screen.getByLabelText('Asset class'), 'fixed_income');
        expect(screen.queryByRole('button', { name: /^Size/ })).toBeNull();
        await pick(user, /^Duration/, 'Duration', 'short');
        await user.click(saveButton());

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({
            assetClass: 'fixed_income', fiDuration: 'short', fiCredit: '', equitySize: '', equityStyle: '',
        });
    });

    it('lists the desktop\'s values in the desktop\'s order, "none" first, and marks the stored one', async () => {
        const { user } = await open({ security: detail({ vehicleType: 'etf' }) });

        await user.click(screen.getByRole('button', { name: /^Vehicle/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Vehicle' });
        const labels = within(sheet).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') !== null).map((b) => b.textContent!.replace('\u2713', ''));
        expect(labels).toEqual(['\u2014 None \u2014', ...VEHICLE_TYPES.map((v) => v.label)]);
        expect(within(sheet).getByRole('button', { name: 'etf' })).toHaveAttribute('aria-pressed', 'true');
    });

    it.each([
        ['Vehicle', /^Vehicle/, 'mutual fund', { vehicleType: 'mutual_fund' }],
        ['Region', /^Region/, 'developed ex us', { region: 'developed_ex_us' }],
        ['Size', /^Size/, 'small', { equitySize: 'small' }],
        ['Style', /^Style/, 'growth', { equityStyle: 'growth' }],
        ['Tax character', /^Tax character/, 'tax-managed', { taxCharacter: 'tax_managed' }],
    ])('%s: a pick sets the row and the save sends its code', async (title, row, option, expected) => {
        const { user } = await open({ security: detail({ assetClass: 'equity' }) });

        await pick(user, row, title, option);
        expect(screen.getByRole('button', { name: row })).toHaveTextContent(option);
        await user.click(saveButton());

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject(expected);
    });

    it.each([
        ['Duration', /^Duration/, 'long', { fiDuration: 'long' }],
        ['Credit', /^Credit/, 'high yield', { fiCredit: 'high_yield' }],
    ])('%s: a pick sets the row and the save sends its code', async (title, row, option, expected) => {
        const { user } = await open({ security: detail({ assetClass: 'fixed_income' }) });

        await pick(user, row, title, option);
        await user.click(saveButton());

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject(expected);
    });

    it('"None" clears a stored value, and the row says so', async () => {
        const { user } = await open({ security: detail({ vehicleType: 'etf', taxCharacter: 'taxable' }) });

        await pick(user, /^Vehicle/, 'Vehicle', '\u2014 None \u2014');
        expect(screen.getByRole('button', { name: /^Vehicle/ })).toHaveTextContent('\u2014 None \u2014');
        await user.click(saveButton());

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ vehicleType: '', taxCharacter: 'taxable' });
    });
});

describe('EditSecuritySheet: the look-through sleeves of a multi-asset security, read-only', () => {
    it('draws the caption, the total, the explanatory line, one row per sleeve and the desk-only note', async () => {
        await open({ security: MULTI(), components: SLEEVES });

        await screen.findByText('equity \u00b7 us');
        expect(screen.getByText('Look-through sleeves')).toBeInTheDocument();
        expect(screen.getByText('100.0%')).toHaveClass('text-text');
        expect(screen.getByText('Weights (should total 100%) used to decompose this multi-asset fund in allocation reports.')).toBeInTheDocument();
        const rows = screen.getAllByRole('listitem').map((r) => r.textContent);
        expect(rows).toEqual(['equity \u00b7 us60.0%', 'fixed income \u00b7 (any region)30.0%', 'cash \u00b7 (any region)10.0%']);
        expect(screen.getByText(SLEEVES_DESKTOP_NOTE)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Change the layout in System, Appearance/ })).toHaveAttribute('href', '/system?tab=appearance');
    });

    it('draws the sleeve rows at 30px, not as 44px targets, and the total at 13px mono', async () => {
        await open({ security: MULTI(), components: SLEEVES });

        await screen.findByText('equity \u00b7 us');
        for (const row of screen.getAllByRole('listitem')) {
            expect(row).toHaveClass('min-h-control-30px');
            expect(row).not.toHaveClass('min-h-control-44px');
        }
        const total = screen.getByText('100.0%');
        expect(total).toHaveClass('font-mono', 'text-[0.8125rem]');
        expect(total).not.toHaveClass('text-base');
    });

    it('sets Active one 44px row above Auto-update prices, with no field gap between them', async () => {
        await open({ security: MULTI(), components: SLEEVES });

        await screen.findByText('equity \u00b7 us');
        const active = screen.getByLabelText('Active').closest('label')!;
        expect(active).toHaveClass('min-h-control-44px', '-mb-4');
        // The row that follows it is the Auto-update one, directly.
        const next = active.nextElementSibling!;
        expect(next).toHaveTextContent('Auto-update prices');
        expect(next).toHaveClass('min-h-control-44px');
    });

    it('has no Remove, no Add sleeve and no field for a weight: the sleeves are not edited here', async () => {
        await open({ security: MULTI(), components: SLEEVES });

        await screen.findByText('equity \u00b7 us');
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Add sleeve' })).toBeNull();
        expect(screen.queryByRole('spinbutton')).toBeNull();
    });

    it('prints a total that is not whole in the warning colour', async () => {
        const short: SecurityComponent[] = [{ assetClass: 'equity', region: 'us', weight: 60 }];
        await open({ security: MULTI(), components: short });

        expect(await screen.findByText('60.0%', { selector: 'span.font-mono.text-state-warning' })).toBeInTheDocument();
    });

    it('is not drawn for a security that is not multi-asset', async () => {
        await open({ security: detail({ assetClass: 'equity' }) });

        // Anchored on a row the equity sheet draws beside where the box would stand.
        expect(screen.getByLabelText('Active')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Size/ })).toBeInTheDocument();
        expect(screen.queryByText('Look-through sleeves')).toBeNull();
        expect(screen.queryByText(SLEEVES_DESKTOP_NOTE)).toBeNull();
    });

    it('sends the stored sleeves unchanged, after the fields, each at the version the one before answered', async () => {
        const { user } = await open({ security: MULTI(), components: SLEEVES });
        await screen.findByText('equity \u00b7 us');
        await waitFor(() => expect(saveButton()).toBeEnabled());

        await user.click(saveButton());

        await waitFor(() => expect(puts()).toHaveLength(1));
        expect(writes().map((c) => c.method)).toEqual(['PATCH', 'PUT']);
        expect(patches().map(versionOf)).toEqual([3]);
        expect(puts()[0]!.body).toEqual({ components: SLEEVES, version: 4 });
        expect(stub.unrouted).toEqual([]);
    });
});

describe('EditSecuritySheet: Save waits for the sleeves read', () => {
    it('refuses Save, by button and by Return, until the read lands, then saves the sleeves it read', async () => {
        let release!: (rows: SecurityComponent[]) => void;
        const { user } = await open({
            security: MULTI(),
            components: new Promise<SecurityComponent[]>((resolve) => { release = resolve; }),
        });

        // The read is in flight: nothing can send the save, so nothing sends an empty sleeves list.
        expect(saveButton()).toBeDisabled();
        await user.click(saveButton());
        await user.type(screen.getByLabelText(/^Name/), '{Enter}');
        expect(writes()).toEqual([]);

        release(SLEEVES);
        await waitFor(() => expect(saveButton()).toBeEnabled());
        await screen.findByText('equity \u00b7 us');
        await user.click(saveButton());

        await waitFor(() => expect(puts()).toHaveLength(1));
        expect(puts()[0]!.body).toEqual({ components: SLEEVES, version: 4 });
        expect(puts()[0]!.body).not.toMatchObject({ components: [] });
    });

    it('keeps Save refused when the read fails, prints why in the box, and sends nothing', async () => {
        const { user } = await open({ security: MULTI(), components: problem(500, 'The sleeves could not be read.') });

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('The sleeves could not be read.');
        expect(screen.getByText('Look-through sleeves').parentElement!.parentElement).toContainElement(alert);
        expect(saveButton()).toBeDisabled();
        expect(screen.queryByText('No sleeves yet.')).toBeNull();
        await user.click(saveButton());
        await user.type(screen.getByLabelText(/^Name/), '{Enter}');
        expect(writes()).toEqual([]);
    });

    it('asks for no sleeves and refuses nothing on a security that is not multi-asset', async () => {
        const { user } = await open({ security: detail({ assetClass: 'equity' }) });

        expect(saveButton()).toBeEnabled();
        expect(screen.queryByRole('alert')).toBeNull();
        await user.click(saveButton());

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(stub.callsTo('GET', COMPONENTS)).toEqual([]);
        expect(puts()).toEqual([]);
    });

    it('still clears the sleeves, once read, when the asset class is moved off multi-asset', async () => {
        const { user } = await open({ security: MULTI(), components: SLEEVES });
        await screen.findByText('equity \u00b7 us');
        await waitFor(() => expect(saveButton()).toBeEnabled());

        await user.selectOptions(screen.getByLabelText('Asset class'), 'equity');
        expect(screen.queryByText('Look-through sleeves')).toBeNull();
        await user.click(saveButton());

        await waitFor(() => expect(puts()).toHaveLength(1));
        expect(puts()[0]!.body).toEqual({ components: [], version: 4 });
    });
});

describe('EditSecuritySheet: moving the class onto multi-asset is refused', () => {
    it('refuses Save with its reason and the desk-only note, and allows it again once the class is moved back', async () => {
        const { user } = await open({ security: detail({ assetClass: 'equity' }) });
        expect(saveButton()).toBeEnabled();

        await user.selectOptions(screen.getByLabelText('Asset class'), 'multi_asset');

        expect(saveButton()).toBeDisabled();
        expect(within(reasons()!).getByText(MULTI_ASSET_SWITCH_REASON)).toBeInTheDocument();
        expect(screen.getByText(SLEEVES_DESKTOP_NOTE)).toBeInTheDocument();
        expect(screen.getByText('No sleeves yet.')).toBeInTheDocument();
        await user.type(screen.getByLabelText(/^Name/), '{Enter}');
        expect(writes()).toEqual([]);

        await user.selectOptions(screen.getByLabelText('Asset class'), 'equity');
        expect(saveButton()).toBeEnabled();
        expect(reasons()).toBeNull();
    });

    it('does not refuse a security that already is multi-asset and stays so', async () => {
        await open({ security: MULTI(), components: SLEEVES });

        await waitFor(() => expect(saveButton()).toBeEnabled());
        expect(reasons()).toBeNull();
    });
});

describe('EditSecuritySheet: a refusal is printed in the footer', () => {
    it('prints a failed PATCH in a sentence of its own and keeps the sheet open', async () => {
        const { user, onClose } = await open();
        stub.on('PATCH', ONE_SECURITY, problem(500, 'The security could not be written.'));

        await user.click(saveButton());

        expect(await screen.findByRole('alert')).toHaveTextContent('The security could not be written.');
        expect(onClose).not.toHaveBeenCalled();
    });

    it('prints a failed second request, after the first committed, and refreshes the page behind', async () => {
        const { user, queryClient } = await open({ security: MULTI(), components: SLEEVES });
        await screen.findByText('equity \u00b7 us');
        await waitFor(() => expect(saveButton()).toBeEnabled());
        stub.on('PUT', COMPONENTS, problem(500, 'The sleeves could not be written.'));
        const invalidated = vi.spyOn(queryClient, 'invalidateQueries');

        await user.click(saveButton());

        expect(await screen.findByRole('alert')).toHaveTextContent('The sleeves could not be written.');
        expect(invalidated.mock.calls.map((c) => c[0]?.queryKey)).toContainEqual(['security', LEDGER, SECURITY]);
    });

    it('tells a duplicate ticker by the Ticker field, not twice', async () => {
        const { user } = await open();
        stub.on('PATCH', ONE_SECURITY, problem(422, 'Taken.', 'security-duplicate-ticker'));

        await user.click(saveButton());

        expect(await screen.findByText('A security with this ticker already exists in this ledger.')).toBeInTheDocument();
        expect(screen.getAllByRole('alert')).toHaveLength(1);
    });
});

describe('EditSecuritySheet: a stale version is answered by a sheet', () => {
    const asked = () => screen.findByRole('dialog', { name: /changed while you were editing/ });

    it('asks as a sheet with its grab bar, shows the fields that differ, and Cancel keeps the edit', async () => {
        const { user } = await open();
        stub.on('PATCH', ONE_SECURITY, conflictOf(detail({ version: 9, ticker: 'SECC' })));
        const ticker = screen.getByLabelText(/^Ticker/);
        await user.clear(ticker);
        await user.type(ticker, 'SECB');
        await user.click(saveButton());

        const question = await asked();
        expect(grabBarOf(question)).not.toBeNull();
        expect(within(question).getByRole('rowheader', { name: 'Ticker' })).toBeInTheDocument();
        expect(within(question).getByText('SECB')).toBeInTheDocument();
        expect(within(question).getByText('SECC')).toBeInTheDocument();
        await user.click(within(question).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while/ })).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Edit security' })).toBeInTheDocument();
        expect(screen.getByLabelText(/^Ticker/)).toHaveValue('SECB');
        expect(patches().map(versionOf)).toEqual([3]);
    });

    it('Keep mine sends again at the current version and closes the sheet', async () => {
        const { user, onClose } = await open();
        let refuse = true;
        stub.on('PATCH', ONE_SECURITY, (call: StubbedCall) => {
            if (refuse) { refuse = false; return conflictOf(detail({ version: 9, name: 'Security Z' })); }
            served.live = { ...served.live, version: versionOf(call) + 1 };
            return undefined;
        });

        await user.click(saveButton());
        await user.click(within(await asked()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches().map(versionOf)).toEqual([3, 9]));
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('Use current re-seats a fresh editor from the security as it is, sends nothing more, and the next save names its version', async () => {
        const { user, onClose } = await open();
        stub.on('PATCH', ONE_SECURITY, conflictOf(detail({ version: 9, ticker: 'SECC' })));
        const ticker = screen.getByLabelText(/^Ticker/);
        await user.clear(ticker);
        await user.type(ticker, 'SECB');
        await user.click(saveButton());
        await user.click(within(await asked()).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.getByLabelText(/^Ticker/)).toHaveValue('SECC'));
        expect(screen.getByRole('dialog', { name: 'Edit security' })).toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
        expect(patches().map(versionOf)).toEqual([3]);

        stub.on('PATCH', ONE_SECURITY, (call: StubbedCall) => {
            served.live = { ...served.live, version: versionOf(call) + 1 };
            return undefined;
        });
        await user.click(saveButton());
        await waitFor(() => expect(patches().map(versionOf)).toEqual([3, 9]));
    });

    it('a security that is gone offers no Keep mine, and Use current closes the sheet', async () => {
        const { user, onClose } = await open();
        stub.on('PATCH', ONE_SECURITY, conflictOf(null));

        await user.click(saveButton());
        const question = await asked();
        expect(within(question).queryByRole('button', { name: 'Keep mine' })).toBeNull();
        await user.click(within(question).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(patches()).toHaveLength(1);
    });

    it('a refused sleeves PUT after the fields were saved says so, and Keep mine resends only the sleeves', async () => {
        const { user, onClose } = await open({ security: MULTI(), components: SLEEVES });
        await screen.findByText('equity \u00b7 us');
        await waitFor(() => expect(saveButton()).toBeEnabled());
        let refuse = true;
        stub.on('PUT', COMPONENTS, (call: StubbedCall) => {
            if (refuse) { refuse = false; return conflictOf(detail({ version: 9 }), 9); }
            served.live = { ...served.live, version: versionOf(call) + 1 };
            return undefined;
        });

        await user.click(saveButton());
        const question = await asked();
        expect(question).toHaveTextContent('Your changes to the security\u2019s fields are saved');
        await user.click(within(question).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(puts().map(versionOf)).toEqual([4, 9]));
        expect(patches().map(versionOf)).toEqual([3]);
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });
});

describe('EditSecuritySheet: opening, Return, Close, Escape and Back', () => {
    it('reads the security itself when the page has not left it in the cache', async () => {
        served = serve(stub, { security: detail({ name: 'Security Q' }), components: [] });
        renderEditSheet({ security: null });

        expect(await screen.findByLabelText(/^Name/)).toHaveValue('Security Q');
        expect(stub.callsTo('GET', ONE_SECURITY)).toHaveLength(1);
    });

    it('does not read it again when the page holds it, and does not adopt a refetch while it is open', async () => {
        const { queryClient } = await open();
        expect(stub.callsTo('GET', ONE_SECURITY)).toEqual([]);

        act(() => { queryClient.setQueryData(['security', LEDGER, SECURITY], detail({ version: 8, name: 'Security Z' })); });
        await userEvent.click(saveButton());

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(versionOf(patches()[0]!)).toBe(3);
        expect(patches()[0]!.body).toMatchObject({ name: 'Security A' });
    });

    it('Return in a text field presses Save, and does nothing while Save is off', async () => {
        const { user } = await open();
        const name = screen.getByLabelText(/^Name/);

        await user.clear(name);
        await user.type(name, '{Enter}');
        expect(writes()).toEqual([]);
        await user.type(name, 'Security B{Enter}');

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ name: 'Security B' });
    });

    it('Cancel and Close each leave without writing', async () => {
        const first = await open();
        await first.user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(first.onClose).toHaveBeenCalledTimes(1);
        first.unmount();

        const second = await open();
        await second.user.click(screen.getByRole('button', { name: 'Close' }));
        expect(second.onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });

    it('Escape closes it and a press on the backdrop does not', async () => {
        const { user, onClose } = await open();
        const sheet = screen.getByRole('dialog', { name: 'Edit security' });

        await user.click(sheet.parentElement!);
        expect(onClose).not.toHaveBeenCalled();
        await user.keyboard('{Escape}');

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('the browser\'s Back closes the sheet and drops the draft with no question', async () => {
        const { onClose, user } = await open();
        await user.type(screen.getByLabelText(/^Ticker/), 'X');

        await pressBack();

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(writes()).toEqual([]);
    });

    it('Back, Close and Cancel refuse while the save is in flight', async () => {
        const { user, onClose } = await open();
        let release!: () => void;
        stub.on('PATCH', ONE_SECURITY, new Promise<undefined>((resolve) => { release = () => resolve(undefined); }));
        await user.click(saveButton());
        await waitFor(() => expect(patches()).toHaveLength(1));

        await pressBack();
        await user.click(screen.getByRole('button', { name: 'Close' }));
        await user.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog', { name: 'Edit security' })).toBeInTheDocument();
        release();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });
});
