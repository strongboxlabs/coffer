import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference } from '@/lib/layoutMode';

import { HubPhone } from './HubPhone';
import { LEDGER_A, ledger, renderHub, serveHub } from './hubTestKit';

/**
 * The phone's Create a ledger sheet (ADR-0135, the hub), mocked at `fetch`: its shape, the currency
 * picker and the words it keeps from the desktop dialog. What it sends is held to the desktop
 * dialog's request in `NewLedgerSheet.contract.test.tsx`. Every name is synthetic.
 */

afterEach(() => {
    cleanup();
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    vi.unstubAllGlobals();
});

const ONE = [ledger(LEDGER_A, 'Ledger A')];

async function openSheet(world: Parameters<typeof serveHub>[0] = { ledgers: ONE }) {
    const stub = serveHub(world);
    const harness = renderHub(HubPhone);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New ledger' }));
    const sheet = await screen.findByRole('dialog', { name: 'Create a ledger' });
    return { stub, user, sheet: within(sheet), root: sheet, ...harness };
}

describe('the sheet', () => {
    it('opens from New ledger as one full-height sheet with Name, Reporting currency, the categories row and the footer', async () => {
        const { sheet } = await openSheet();

        expect(sheet.getByLabelText('Name')).toBeInTheDocument();
        expect(sheet.getByRole('button', { name: /^Reporting currency/ })).toHaveTextContent('USD');
        expect(sheet.getByRole('checkbox', { name: 'Start with default categories' })).toBeInTheDocument();
        expect(sheet.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(sheet.getByRole('button', { name: 'Create' })).toBeInTheDocument();
    });

    it('puts the cursor in Name, a 48px field, with the desktop placeholder', async () => {
        const { sheet } = await openSheet();

        const name = sheet.getByLabelText('Name');
        expect(name).toHaveFocus();
        expect(name).toHaveClass('h-control-48px');
        expect(name).toHaveAttribute('placeholder', 'e.g. Personal');
    });

    it("keeps the desktop's hint under the currency, at 13px, and points the row at it", async () => {
        const { sheet } = await openSheet();

        const hint = sheet.getByText(/Totals that combine accounts are shown in it\. Each account keeps its own currency/);
        expect(hint).toHaveTextContent('You can change it later in Settings.');
        expect(hint).toHaveClass('text-[0.8125rem]');
        expect(sheet.getByRole('button', { name: /^Reporting currency/ })).toHaveAttribute('aria-describedby', hint.id);
    });

    it('draws the currency row and Create as 48px controls and the categories box large, ticked as the desktop starts it', async () => {
        const { sheet } = await openSheet();

        expect(sheet.getByRole('button', { name: /^Reporting currency/ }).className).toContain('h-control-48px');
        expect(sheet.getByRole('button', { name: 'Create' }).className).toContain('h-control-48px');
        expect(sheet.getByRole('button', { name: 'Cancel' }).className).toContain('h-control-48px');
        expect(sheet.getByRole('checkbox', { name: 'Start with default categories' })).toBeChecked();
    });

    it('keeps Create off until a name is typed, and off for a name of spaces', async () => {
        const { sheet, user } = await openSheet();

        const create = sheet.getByRole('button', { name: 'Create' });
        expect(create).toBeDisabled();
        await user.type(sheet.getByLabelText('Name'), '   ');
        expect(create).toBeDisabled();
        await user.type(sheet.getByLabelText('Name'), 'Ledger C');
        expect(create).toBeEnabled();
    });

    it('closes on Cancel and sends nothing', async () => {
        const { sheet, user, stub } = await openSheet();

        await user.type(sheet.getByLabelText('Name'), 'Ledger C');
        await user.click(sheet.getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create a ledger' })).toBeNull());
        expect(stub.callsTo('POST', /^\/api\/ledgers$/)).toHaveLength(0);
    });
});

describe('the currency picker', () => {
    it('opens a Currency sheet with the most used first, then all currencies,', async () => {
        const { sheet, user } = await openSheet();

        await user.click(sheet.getByRole('button', { name: /^Reporting currency/ }));
        const picker = within(await screen.findByRole('dialog', { name: 'Currency' }));

        const headings = picker.getAllByRole('heading').map((h) => h.textContent);
        expect(headings).toEqual(['Currency', 'Most used', 'All currencies']);
        const firstGroup = picker.getAllByRole('region')[0]!;
        expect(within(firstGroup).getAllByRole('button')).toHaveLength(14);
        expect(picker.getByRole('searchbox', { name: 'Search currencies' })).toBeInTheDocument();
    });

    it('picks a code, closes the picker and shows the code on the row, the sheet and its name kept', async () => {
        const { sheet, user } = await openSheet();

        await user.type(sheet.getByLabelText('Name'), 'Ledger C');
        await user.click(sheet.getByRole('button', { name: /^Reporting currency/ }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Currency' })).getByRole('button', { name: /^EUR/ }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Currency' })).toBeNull());
        expect(sheet.getByRole('button', { name: /^Reporting currency/ })).toHaveTextContent('EUR');
        expect(sheet.getByLabelText('Name')).toHaveValue('Ledger C');
    });

    it('finds a code that is not among the most used by typing', async () => {
        const { sheet, user } = await openSheet();

        await user.click(sheet.getByRole('button', { name: /^Reporting currency/ }));
        const picker = within(await screen.findByRole('dialog', { name: 'Currency' }));
        await user.type(picker.getByRole('searchbox', { name: 'Search currencies' }), 'KWD');

        expect(picker.getAllByRole('button').filter((b) => /^KWD/.test(b.textContent ?? ''))).toHaveLength(1);
        await user.click(picker.getByRole('button', { name: /^KWD/ }));
        expect(sheet.getByRole('button', { name: /^Reporting currency/ })).toHaveTextContent('KWD');
    });
});

describe('creating', () => {
    it("shows the server's refusal in the footer, in the desktop's sentence, and keeps the sheet open", async () => {
        const { sheet, user } = await openSheet({
            ledgers: ONE,
            createLedger: problem(422, 'The reporting currency must be a 3-letter ISO code.', 'ledger-currency-invalid'),
        });

        await user.type(sheet.getByLabelText('Name'), 'Ledger C');
        await user.click(sheet.getByRole('button', { name: 'Create' }));

        expect(await sheet.findByRole('alert')).toHaveTextContent('The reporting currency must be a 3-letter ISO code.');
        expect(screen.getByRole('dialog', { name: 'Create a ledger' })).toBeInTheDocument();
    });

    it('holds the sheet while the request is in flight: Creating… in the footer, the fields held', async () => {
        const { sheet, user } = await openSheet({ ledgers: ONE, createLedger: new Promise(() => {}) });

        await user.type(sheet.getByLabelText('Name'), 'Ledger C');
        await user.click(sheet.getByRole('button', { name: 'Create' }));

        expect(await sheet.findByRole('button', { name: 'Creating…' })).toBeInTheDocument();
        expect(sheet.getByRole('button', { name: /^Reporting currency/ })).toHaveAttribute('aria-disabled', 'true');
    });
});
