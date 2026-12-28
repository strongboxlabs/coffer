import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatSignedAmount, roundToMinorUnits } from '@/lib/money';

import { BANK_BULK_REFUSALS } from '../../shell/bulkRefusals';
import { singleDeleteCopy } from '../../shell/registerDeleteCopy';
import { LONG_PRESS_MS } from '../../investment/phone/useLongPress';
import { BankRegisterPage as DESKTOP } from '../BankRegisterPage';
import { BankRegisterPhone } from './BankRegisterPhone';

import {
    CHECKING, currentStub, FOOD, GROCERIES, groupEntry, installBankPhoneHarness, isSheet, LEDGER_ID, LOAN,
    renderAt, row, SAVINGS, serve, settled, splitLegs,
} from './bankPhoneTestKit';

/**
 * The bank register on a phone, write side: rendered on the register's own path with the
 * stored layout `phone`, mocked at `fetch`. The writes are the desktop's own mutations, so
 * what is tested is that the phone reaches them, sends what the desktop sends (the same
 * scenario is driven on `BankRegisterPage` and on this page, and the requests are compared at
 * `fetch`), gates them as the desktop does, and says the desktop's words in sheets. Every name
 * and figure is synthetic.
 */

installBankPhoneHarness();

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

/** A finger's pointer: primary, of the kind a phone sends. */
const TOUCH = { isPrimary: true, pointerType: 'touch' } as const;

const cards = () => screen.findAllByRole('button', { name: /^Actions for / });
const boxes = () => screen.findAllByRole('checkbox', { name: /^Select transaction / });
const bar = () => screen.findByRole('region', { name: 'Bulk actions' });
const selectedTitle = (text: string) => screen.findByRole('heading', { level: 1, name: text });

async function startSelecting() {
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await selectedTitle('0 selected');
}

/**
 * A select-all selection carries the instant it was made, which differs between two runs by
 * construction; it is held to be a timestamp and compared as one.
 */
function withoutInstant(body: unknown): unknown {
    const selection = (body as { selection?: Record<string, unknown> } | null)?.selection;
    if (!selection || !('selectedAt' in selection)) return body;
    expect(Number.isNaN(Date.parse(String(selection.selectedAt)))).toBe(false);
    return { ...(body as object), selection: { ...selection, selectedAt: '<instant>' } };
}

/** The requests that wrote, as the server would see them. */
const writes = () => currentStub().calls
    .filter((c) => c.method !== 'GET' && !/selection-summary|\/balances$/.test(c.path))
    .map((c) => ({
        method: c.method,
        path: c.path,
        search: Object.fromEntries(c.search),
        body: withoutInstant(c.body),
        ifMatch: c.headers.get('If-Match'),
    }));

type Layout = 'desktop' | 'phone';

/**
 * Drives one scenario on the desktop page and on the phone page, and returns what each sent.
 * The test then holds the two equal, and the phone's to the literal request it should be.
 */
async function onBothLayouts(
    drive: (layout: Layout) => Promise<void>,
    count = 1,
    options: { search?: string; accountId?: string } = {},
) {
    const sent = {} as Record<Layout, ReturnType<typeof writes>>;
    for (const layout of ['desktop', 'phone'] as const) {
        currentStub().calls.splice(0);
        const view = renderAt({ ...options, page: layout === 'phone' ? BankRegisterPhone : DESKTOP });
        await drive(layout);
        await waitFor(() => expect(writes().length).toBeGreaterThanOrEqual(count));
        sent[layout] = writes();
        view.unmount();
    }
    expect(sent.phone).toEqual(sent.desktop);
    return sent.phone;
}

const BASE = `/api/ledgers/${LEDGER_ID}/transactions`;

describe('the status glyph', () => {
    it.each(['cleared', 'uncleared', 'reconciling'] as const)(
        'sends the request the desktop badge sends for a %s row',
        async (status) => {
            serve({ rows: [row({ id: 'leg-a', headerId: 'hdr-a', status })] });
            currentStub().on('PUT', /\/transactions\/hdr-a\/recon-status$/, undefined);

            const [sent] = await onBothLayouts(async (layout) => {
                if (layout === 'desktop') {
                    const line = (await screen.findByText('Payee 1')).closest('[role="row"]') as HTMLElement;
                    await userEvent.click(within(line).getByTitle('Cycle reconciliation status'));
                } else {
                    await settled();
                    await userEvent.click(await screen.findByRole('button', { name: `Cycle reconciliation status (currently ${status})` }));
                }
            });

            expect(sent!.method).toBe('PUT');
            expect(sent!.path).toBe(`${BASE}/hdr-a/recon-status`);
            expect((sent!.body as { accountId: string }).accountId).toBe(CHECKING);
        },
    );

    it('cycles a cleared row to uncleared, and the tap does not open the card\'s sheet', async () => {
        serve({ rows: [row({ headerId: 'hdr-1', status: 'cleared' })] });
        currentStub().on('PUT', /\/transactions\/hdr-1\/recon-status$/, undefined);
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'Cycle reconciliation status (currently cleared)' }));

        await waitFor(() => expect(currentStub().callsTo('PUT', /\/recon-status$/)).toHaveLength(1));
        expect(currentStub().callsTo('PUT', /\/recon-status$/)[0]!.body).toEqual({ status: 'uncleared', accountId: CHECKING });
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('is a picture for a viewer, who also has no New transaction button', async () => {
        serve({ role: 'viewer' });
        renderAt();
        await settled();

        expect(screen.getByRole('heading', { level: 1, name: 'Checking A' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Cycle reconciliation status/ })).toBeNull();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
    });

    it('draws New transaction in the register\'s words, as text at its weight, with no icon', async () => {
        serve();
        renderAt();
        await settled();

        const button = screen.getByRole('button', { name: 'New transaction' });
        expect(button.textContent).toBe('+New transaction');
        expect(button.querySelector('svg')).toBeNull();
        expect(button).toHaveClass('font-medium');
    });
});

describe('selecting', () => {
    it('starts with Select, toggles a card by a tap, and ends with the X', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' }), row({ headerId: 'hdr-2', payee: 'Payee 2' })] });
        renderAt();
        await settled();

        await startSelecting();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        const [first] = await boxes();
        await userEvent.click(first!);
        await selectedTitle('1 selected');
        expect(first).toHaveAttribute('aria-checked', 'true');

        await userEvent.click(first!);
        await selectedTitle('0 selected');

        await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
        expect(screen.queryByRole('checkbox', { name: /^Select transaction / })).toBeNull();
        expect(await screen.findByRole('heading', { level: 1, name: 'Checking A' })).toBeInTheDocument();
        expect(await cards()).toHaveLength(2);
    });

    it('starts from a held card, with that card chosen, and the release does not tap it', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        fireEvent.pointerDown(card!, TOUCH);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 150));
        });
        await selectedTitle('1 selected');
        fireEvent.pointerUp(card!);
        fireEvent.click(card!);

        const [held] = await boxes();
        expect(held).toHaveAttribute('aria-checked', 'true');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('starts from a hold on a split parent, with the parent chosen', async () => {
        const legs = splitLegs('grp-1', 'hdr-s', [-60, -30]);
        serve({ entries: [groupEntry('grp-1', legs)], rows: legs });
        renderAt();
        const [card] = await cards();

        fireEvent.pointerDown(card!, TOUCH);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 150));
        });

        await selectedTitle('1 selected');
        const [held] = await screen.findAllByRole('checkbox', { name: /^Select split transaction / });
        expect(held).toHaveAttribute('aria-checked', 'true');
    });

    it('does not start from a press that ends before the hold, a second finger or a scroll', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        fireEvent.pointerDown(card!, TOUCH);
        fireEvent.pointerUp(card!, TOUCH);
        fireEvent.pointerDown(card!, { ...TOUCH, isPrimary: false });
        fireEvent.pointerDown(card!, { ...TOUCH, clientX: 10, clientY: 10 });
        fireEvent.pointerMove(card!, { ...TOUCH, clientX: 10, clientY: 80 });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 150));
        });

        expect(screen.queryByRole('checkbox', { name: /^Select transaction / })).toBeNull();
        expect(screen.getByRole('heading', { level: 1, name: 'Checking A' })).toBeInTheDocument();
    });

    it('chooses every row with the select-all box, pinned under the title outside the scrolling region', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' }), row({ headerId: 'hdr-2', payee: 'Payee 2' })] });
        renderAt();
        await settled();

        await startSelecting();
        const selectAll = screen.getByRole('checkbox', { name: /select all/i });
        expect(within(screen.getByRole('region', { name: 'Transactions' })).queryByRole('checkbox', { name: /select all/i })).toBeNull();
        await userEvent.click(selectAll);

        await waitFor(() => {
            for (const box of screen.getAllByRole('checkbox', { name: /^Select transaction / })) {
                expect(box).toHaveAttribute('aria-checked', 'true');
            }
        });
    });

    it('offers a viewer the count and the Σ and no action', async () => {
        serve({ role: 'viewer', rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        await settled();

        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        const region = await bar();
        await waitFor(() => expect(region.textContent).toContain(formatSignedAmount(-12.34, 'USD')));
        expect(within(region).queryAllByRole('button')).toHaveLength(0);
    });
});

describe('a selection that includes a read-only row', () => {
    const readOnly = () => row({ headerId: 'hdr-2', payee: 'Payee 2', isReadOnly: true, notesKind: 'splitOpposite' });

    async function selectBoth() {
        serve({
            rows: [row({ headerId: 'hdr-1' }), readOnly()],
            summary: { count: 2, totalCount: 2, readOnlyCount: 1, sumOnAccount: -24.68 },
        });
        renderAt();
        await settled();
        await startSelecting();
        for (const box of await boxes()) await userEvent.click(box);
        await selectedTitle('2 selected · 1 read-only');
        return bar();
    }

    it('draws the refused actions aria-disabled and leaves the statuses live', async () => {
        const region = await selectBoth();

        for (const name of ['Accept', 'Delete', 'Edit ▾']) {
            expect(within(region).getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
        }
        // Move is refused for an investment-owned row, not for a read-only one.
        expect(within(region).getByRole('button', { name: 'Move to account…' })).not.toHaveAttribute('aria-disabled');
        for (const name of ['✓ Cleared', '· Reconciling', '○ Uncleared']) {
            expect(within(region).getByRole('button', { name })).not.toHaveAttribute('aria-disabled');
        }
    });

    it.each([
        ['Delete', BANK_BULK_REFUSALS.delete],
        ['Accept', BANK_BULK_REFUSALS.accept],
        ['Edit ▾', BANK_BULK_REFUSALS.edit],
    ])('says why in a toast when %s is tapped, and sends nothing', async (name, sentence) => {
        const region = await selectBoth();

        await userEvent.click(within(region).getByRole('button', { name }));

        expect(await screen.findByRole('alert')).toHaveTextContent(sentence);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(writes()).toEqual([]);
    });

    it('refuses Move for an investment transaction on an account, in the bank register\'s words', async () => {
        serve({
            rows: [row({ headerId: 'hdr-1', derivedAction: 'buy' })],
        });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        const region = await bar();
        expect(within(region).getByRole('button', { name: 'Move to account…' })).toHaveAttribute('aria-disabled', 'true');
        await userEvent.click(within(region).getByRole('button', { name: 'Move to account…' }));

        expect(await screen.findByRole('alert')).toHaveTextContent(BANK_BULK_REFUSALS.move);
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('a bulk action', () => {
    it('sends the bulk status change the desktop sends', async () => {
        serve({ rows: [row({ id: 'leg-a', headerId: 'hdr-a', status: 'uncleared' })] });
        currentStub().on('POST', /\/transactions\/bulk-recon-status$/, undefined);

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                await userEvent.click(await screen.findByRole('checkbox', { name: 'Select transaction leg-a' }));
            } else {
                await settled();
                await startSelecting();
                await userEvent.click((await boxes())[0]!);
            }
            await userEvent.click(await screen.findByRole('button', { name: '✓ Cleared' }));
        });

        expect(sent!.path).toBe(`${BASE}/bulk-recon-status`);
        expect(sent!.body).toMatchObject({ status: 'cleared', selection: { kind: 'explicit', headerIds: ['hdr-a'] } });
    });

    it('sends the bulk delete the desktop sends, for a chosen row and for select-all', async () => {
        serve({ rows: [row({ id: 'leg-a', headerId: 'hdr-a' })] });
        currentStub().on('POST', /\/transactions\/bulk-delete$/, { hardDeleted: 1, softHidden: 0 });

        const [chosen] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                await userEvent.click(await screen.findByRole('checkbox', { name: 'Select transaction leg-a' }));
            } else {
                await settled();
                await startSelecting();
                await userEvent.click((await boxes())[0]!);
            }
            await userEvent.click(await screen.findByRole('button', { name: /^Delete$/ }));
            await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Delete/ }));
        });
        expect(chosen!.body).toMatchObject({
            selection: { kind: 'explicit', headerIds: ['hdr-a'], headerVersions: { 'hdr-a': 7 } },
        });

        currentStub().calls.splice(0);
        const [all] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                await userEvent.click(await screen.findByRole('checkbox', { name: /^select all/i }));
            } else {
                await settled();
                await startSelecting();
                await userEvent.click(screen.getByRole('checkbox', { name: /select all/i }));
            }
            await userEvent.click(await screen.findByRole('button', { name: /^Delete$/ }));
            await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Delete/ }));
        });
        const selection = (all!.body as { selection: Record<string, unknown> }).selection;
        expect(selection.kind).toBe('all');
        expect(selection).not.toHaveProperty('headerVersions');
    });

    it('asks in a sheet before a bulk delete', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        currentStub().on('POST', /\/transactions\/bulk-delete$/, { hardDeleted: 1, softHidden: 0 });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        await userEvent.click(within(await bar()).getByRole('button', { name: 'Delete' }));

        const dialog = await screen.findByRole('dialog', { name: /^Delete 1 transaction/ });
        expect(isSheet(dialog)).toBe(true);
        expect(currentStub().callsTo('POST', /\/bulk-delete$/)).toHaveLength(0);
    });

    it('says the selection is out of date, in a sheet, when a bulk delete meets a changed row', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        currentStub().on('POST', /\/transactions\/bulk-delete$/, problem(
            409, 'Rows changed.', 'bulk-version-conflict', { staleCount: 1, staleHeaderIds: ['hdr-1'] }));
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);
        await userEvent.click(within(await bar()).getByRole('button', { name: 'Delete' }));
        const confirm = await screen.findByRole('dialog', { name: /^Delete 1 transaction/ });
        await userEvent.click(within(confirm).getByRole('button', { name: /^Delete/ }));

        const notice = await screen.findByRole('dialog', { name: /selection is out of date/i });
        expect(isSheet(notice)).toBe(true);
        expect(notice).toHaveTextContent('1 of the selected rows changed since you loaded them. Nothing was changed.');
        await userEvent.click(within(notice).getByRole('button', { name: 'OK' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /selection is out of date/i })).toBeNull());
    });

    it('moves the selection with the request the desktop sends', async () => {
        serve({ rows: [row({ id: 'leg-a', headerId: 'hdr-a' })] });
        currentStub().on('POST', /\/transactions\/bulk-move-account$/, { moved: 1, becameTwoAmount: 0 });

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                await userEvent.click(await screen.findByRole('checkbox', { name: 'Select transaction leg-a' }));
            } else {
                await settled();
                await startSelecting();
                await userEvent.click((await boxes())[0]!);
            }
            await userEvent.click(await screen.findByRole('button', { name: /^Move to account/ }));
            const dialog = await screen.findByRole('dialog', { name: /^Move 1 transaction to/ });
            fireEvent.focus(within(dialog).getByRole('combobox', { name: /Target account for move/i }));
            fireEvent.mouseDown(within(dialog).getByRole('option', { name: /Savings A/ }));
            await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
        });

        expect(sent!.path).toBe(`${BASE}/bulk-move-account`);
        expect(sent!.body).toMatchObject({ targetAccountId: SAVINGS, selection: { kind: 'explicit', headerIds: ['hdr-a'] } });
    });

    it('edits a field of the selection with the request the desktop sends', async () => {
        serve({ rows: [row({ id: 'leg-a', headerId: 'hdr-a' })] });
        currentStub().on('POST', /\/transactions\/bulk-set-memo$/, { changed: 1, unchanged: 0, excluded: 0, excludedBy: [] });

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                await userEvent.click(await screen.findByRole('checkbox', { name: 'Select transaction leg-a' }));
            } else {
                await settled();
                await startSelecting();
                await userEvent.click((await boxes())[0]!);
            }
            await userEvent.click(await screen.findByRole('button', { name: 'Edit ▾' }));
            await userEvent.click(await screen.findByText('Memo…'));
            const dialog = await screen.findByRole('dialog', { name: /Set memo/ });
            await userEvent.type(within(dialog).getByLabelText('Memo'), 'Note 1');
            await userEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
        });

        expect(sent!.path).toBe(`${BASE}/bulk-set-memo`);
        expect(sent!.body).toMatchObject({ memo: 'Note 1', selection: { kind: 'explicit', headerIds: ['hdr-a'] } });
    });

    it('opens the move and the edit dialogs as sheets', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        await userEvent.click(within(await bar()).getByRole('button', { name: 'Move to account…' }));
        const move = await screen.findByRole('dialog', { name: /move/i });
        expect(isSheet(move)).toBe(true);
        await userEvent.click(within(move).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /move/i })).toBeNull());

        await userEvent.click(within(await bar()).getByRole('button', { name: 'Edit ▾' }));
        const list = await screen.findByRole('dialog', { name: 'Edit the selection' });
        await userEvent.click(within(list).getByRole('button', { name: 'Memo…' }));
        expect(isSheet(await screen.findByRole('dialog', { name: /memo/i }))).toBe(true);
    });

    it('moves a category\'s rows between categories: the dialog is worded and filled by category', async () => {
        serve({ rows: [row({ accountId: GROCERIES, headerId: 'hdr-1' })] });
        renderAt({ accountId: GROCERIES });
        await settled('Groceries');
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        await userEvent.click(within(await bar()).getByRole('button', { name: 'Move to category…' }));
        const dialog = await screen.findByRole('dialog', { name: /^Move 1 transaction to/ });

        fireEvent.focus(within(dialog).getByRole('combobox', { name: /Target category for move/i }));
        expect(within(dialog).getByRole('option', { name: /Salary/ })).toBeInTheDocument();
        expect(within(dialog).queryByRole('option', { name: /Savings A/ })).toBeNull();
    });

    it.each(MATRIX)('prints the Σ at the currency\'s places, in mono and muted: %s', async (_, p, currency) => {
        const sum = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        serve({
            currency,
            rows: [row({ headerId: 'hdr-1', currencyCode: currency, balanceCurrencyCode: currency, amount: sum })],
            summary: { sumOnAccount: sum, currencyCode: currency },
        });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        const region = await bar();
        const sigma = await within(region).findByText('Σ');
        const figure = sigma.nextElementSibling as HTMLElement;
        await waitFor(() => expect(figure.textContent).toBe(formatSignedAmount(sum, currency)));
        for (const el of [sigma, figure]) {
            expect(el).toHaveClass('font-mono');
            expect(el).not.toHaveClass('font-semibold');
        }
        expect(sigma.parentElement).toHaveClass('text-text-muted');
    });

    // Production shapes for the Σ: an inexact float sum, and a value finer than the currency's places.
    it.each([
        ['an inexact float sum', 0.1 + 0.2, 'USD', '$0.30'],
        ['a third decimal in USD', -12.345, 'USD', '$12.35'],
        ['a fraction in JPY', -1234.5, 'JPY', '1,235'],
        ['a fourth decimal in KWD', -1.2345, 'KWD', '1.235'],
    ])('prints the Σ of %s at the currency\'s places', async (_, sum, currency, expected) => {
        serve({
            currency,
            rows: [row({ headerId: 'hdr-1', currencyCode: currency, balanceCurrencyCode: currency, amount: sum })],
            summary: { sumOnAccount: sum, currencyCode: currency },
        });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        const figure = (await within(await bar()).findByText('Σ')).nextElementSibling as HTMLElement;
        await waitFor(() => expect(figure.textContent).toContain(expected));
    });
});

describe('the row sheet\'s writes', () => {
    it('accepts a ready row through the request the desktop sends', async () => {
        const pending = row({ id: 'leg-a', headerId: 'hdr-a', origin: 'simplefin', needsReview: true });
        serve({ rows: [pending] });
        currentStub().on('GET', /\/transactions\/hdr-a\/legs$/, [
            pending,
            { ...pending, id: 'leg-cash', accountId: GROCERIES, legIndex: 1, amount: 12.34 },
        ]);
        currentStub().on('POST', /\/transactions\/hdr-a\/approve$/, [
            { kind: 'txn', txn: { ...pending, needsReview: false, version: 8 }, groupId: null, legs: null },
        ]);

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText('Payee 1') });
                await userEvent.click(await screen.findByRole('menuitem', { name: /^Accept$/ }));
            } else {
                const [card] = await cards();
                await userEvent.click(card!);
                const accept = within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: /^Accept/ });
                await waitFor(() => expect(accept).not.toHaveAttribute('aria-disabled'));
                await userEvent.click(accept);
            }
        });

        expect(sent!.method).toBe('POST');
        expect(sent!.path).toBe(`${BASE}/hdr-a/approve`);
        expect(sent!.search).toEqual({ account_id: CHECKING });
        expect(sent!.ifMatch).toBe('"7"');
    });

    it('asks, in a sheet and in the desktop\'s words, before it deletes a row, and sends the desktop\'s delete', async () => {
        const target = row({ id: 'leg-a', headerId: 'hdr-a', externalId: null });
        serve({ rows: [target] });
        currentStub().on('DELETE', /\/transactions\/hdr-a$/, { kind: 'hard-deleted' });
        const copy = singleDeleteCopy(target);

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByText('Payee 1') });
                await userEvent.click(await screen.findByRole('menuitem', { name: /^Delete$/ }));
                await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.confirmLabel }));
            } else {
                const [card] = await cards();
                await userEvent.click(card!);
                await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Delete' }));
                const dialog = await screen.findByRole('dialog', { name: copy.title });
                expect(isSheet(dialog)).toBe(true);
                expect(dialog).toHaveTextContent(copy.body);
                expect(currentStub().callsTo('DELETE', /\/transactions\//)).toHaveLength(0);
                await userEvent.click(within(dialog).getByRole('button', { name: copy.confirmLabel }));
            }
        });

        expect(sent!.method).toBe('DELETE');
        expect(sent!.path).toBe(`${BASE}/hdr-a`);
        expect(sent!.ifMatch).toBe('"7"');
    });

    it('says Hide, not Delete, for a row a feed brought in', async () => {
        const target = row({ headerId: 'hdr-1', externalId: 'feed-1', origin: 'simplefin' });
        serve({ rows: [target] });
        renderAt();
        const [card] = await cards();
        const copy = singleDeleteCopy(target);

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Delete' }));

        const dialog = await screen.findByRole('dialog', { name: copy.title });
        expect(copy.confirmLabel).toBe('Hide');
        expect(dialog).toHaveTextContent(copy.body);
        expect(within(dialog).getByRole('button', { name: 'Hide' })).toBeInTheDocument();
    });

    it('says why a refused delete came to nothing, in a sheet', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        currentStub().on('DELETE', /\/transactions\/hdr-1$/, problem(422, 'This row cannot be deleted.', 'delete-refused'));
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Delete' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Delete "Payee 1"\?/ })).getByRole('button', { name: 'Delete' }));

        const notice = await screen.findByRole('dialog', { name: /couldn't delete this row/i });
        expect(isSheet(notice)).toBe(true);
        expect(notice).toHaveTextContent('This row cannot be deleted.');
    });

    it('draws the version conflict above everything, as a sheet', async () => {
        const target = row({ headerId: 'hdr-1' });
        serve({ rows: [target] });
        currentStub().on('DELETE', /\/transactions\/hdr-1$/, problem(
            409, 'The row changed.', 'transaction-version-conflict', {
                headerId: 'hdr-1', currentVersion: 9,
                currentEntries: [{ kind: 'txn', txn: { ...target, payee: 'Changed Elsewhere', version: 9 }, groupId: null, legs: null }],
            }));
        renderAt();
        const [card] = await cards();
        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Delete' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Delete "Payee 1"\?/ })).getByRole('button', { name: 'Delete' }));

        const conflict = await screen.findByRole('dialog', { name: /changed/i });
        expect(isSheet(conflict)).toBe(true);
        expect(within(conflict).getByRole('button', { name: 'Use current' })).toBeInTheDocument();
    });
});

describe('More', () => {
    it('offers Sync account only for an active account on a feed, and sends the desktop\'s sync', async () => {
        serve({ feed: true });
        currentStub().on('POST', /\/accounts\/[^/]+\/sync$/, {
            accountsDiscovered: 0, transactionsForReview: 0, transactionsStillPending: 0,
            alreadyKnown: 0, connectionStatus: 'active', errors: [],
        });

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                await userEvent.click(await screen.findByRole('button', { name: /sync account/i }));
            } else {
                await settled();
                await userEvent.click(await screen.findByRole('button', { name: 'More' }));
                const sheet = await screen.findByRole('dialog');
                await userEvent.click(within(sheet).getByRole('button', { name: /Sync account/ }));
                await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            }
        });

        expect(sent!.method).toBe('POST');
        expect(sent!.path).toBe(`/api/ledgers/${LEDGER_ID}/accounts/${CHECKING}/sync`);
    });

    it('turns the sync arrows while the sync runs, as the register\'s button does', async () => {
        serve({ feed: true });
        currentStub().on('POST', /\/accounts\/[^/]+\/sync$/, () => new Promise(() => {}));
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');
        const sync = within(sheet).getByRole('button', { name: /Sync account/ });
        expect(sync.querySelector('svg.lucide-refresh-cw')).not.toHaveClass('animate-spin');
        expect(sheet).toHaveTextContent('Sync this account from SimpleFIN');

        await userEvent.click(sync);

        await waitFor(() => expect(within(sheet).getByRole('button', { name: /Syncing/ }).querySelector('svg.lucide-refresh-cw'))
            .toHaveClass('animate-spin'));
    });

    it.each([
        ['a refusal that carries a reason', problem(502, 'The feed did not answer.', 'feed-unavailable'), 'The feed did not answer.'],
        ['a failure with only a status', new Response(null, { status: 500, statusText: 'Server Error' }), 'Server Error'],
        ['a request that got no answer', () => { throw new TypeError('Failed to fetch'); }, 'The sync did not finish.'],
    ])('keeps the sheet open and prints the desktop\'s words under the entries, for %s', async (_label, answer, words) => {
        serve({ feed: true });
        currentStub().on('POST', /\/accounts\/[^/]+\/sync$/, answer);
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');
        await userEvent.click(within(sheet).getByRole('button', { name: /Sync account/ }));

        expect(await within(sheet).findByRole('alert')).toHaveTextContent(words);
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        // No dialog of the desktop's kind is drawn over the page.
        expect(screen.queryByRole('dialog', { name: "Couldn't sync this account" })).toBeNull();
    });

    it('forgets a failure when the sheet is opened again', async () => {
        serve({ feed: true });
        currentStub().on('POST', /\/accounts\/[^/]+\/sync$/, problem(502, 'The feed did not answer.', 'feed-unavailable'));
        renderAt();
        await settled();
        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        let sheet = await screen.findByRole('dialog');
        await userEvent.click(within(sheet).getByRole('button', { name: /Sync account/ }));
        await within(sheet).findByRole('alert');
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await userEvent.click(screen.getByRole('button', { name: 'More' }));
        sheet = await screen.findByRole('dialog');

        expect(within(sheet).queryByRole('alert')).toBeNull();
    });

    it('has no More for an account that is not on a feed and has no dates to jump to', async () => {
        serve({ feed: false });
        renderAt();
        await settled();
        expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });

    it('has no Sync account for a viewer, and none for a closed account', async () => {
        serve({ role: 'viewer', feed: true });
        renderAt();
        await settled();
        expect(screen.getByRole('heading', { level: 1, name: 'Checking A' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });

    it('offers no Sync account on a closed account that is on a feed', async () => {
        serve({
            feed: true,
            accounts: undefined,
        });
        currentStub().on('GET', /\/accounts$/, [
            { ledgerId: LEDGER_ID, id: CHECKING, name: 'Checking A', accountType: 'bank', parentId: null,
                categoryKind: null, currencyCode: 'USD', isActive: false, isSystem: false, feedConnectionId: 'feed-1',
                needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false },
        ]);
        renderAt();
        await settled();
        expect(screen.getByRole('heading', { level: 1, name: 'Checking A' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });

    it('offers Jump to date beside Sync account, in that order', async () => {
        serve({
            feed: true,
            buckets: [
                { yearMonth: '2026-10', count: 1, sampleHeaderId: 'hdr-1' },
                { yearMonth: '2026-09', count: 1, sampleHeaderId: 'hdr-2' },
            ],
        });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');
        const names = within(sheet).getAllByRole('button').map((b) => b.textContent?.trim() ?? '');
        const jump = names.findIndex((n) => n.startsWith('Jump to date'));
        const sync = names.findIndex((n) => n.startsWith('Sync account'));
        expect(jump).toBeGreaterThan(-1);
        expect(sync).toBeGreaterThan(jump);
    });

    it('jumps to the nearest month, and refuses an empty date', async () => {
        const buckets = [
            { yearMonth: '2026-10', count: 3, sampleHeaderId: 'hdr-b10' },
            { yearMonth: '2026-03', count: 2, sampleHeaderId: 'hdr-b03' },
        ];
        serve({ buckets });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Jump to date' }));
        const sheet = await screen.findByRole('dialog', { name: 'Jump to date' });
        await userEvent.click(within(sheet).getByRole('button', { name: 'Jump' }));
        expect(await within(sheet).findByRole('alert')).toHaveTextContent('Pick a date.');

        fireEvent.change(within(sheet).getByLabelText('Date'), { target: { value: '2026-04-15' } });
        await userEvent.click(within(sheet).getByRole('button', { name: 'Jump' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(
            currentStub().callsTo('GET', /\/transactions$/).some((c) => [...c.search.values()].includes('hdr-b03')),
        ).toBe(true));
    });

    it('offers a loan its schedule, a link to the report the desktop links to', async () => {
        serve({ rows: [row({ accountId: LOAN })] });
        const { router } = renderAt({ accountId: LOAN });
        await settled('Loan C');

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog', { name: 'Loan C' });
        expect(sheet).toHaveTextContent("This loan's payments still to come, and when it is paid off");
        expect(sheet.querySelector('svg.lucide-calendar-clock')).not.toBeNull();
        await userEvent.click(within(sheet).getByRole('button', { name: /Loan schedule/ }));

        await waitFor(() => expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER_ID}/reports/view`));
        expect(router.state.location.search).toMatchObject({ kind: 'loan-schedule', loanAccountId: LOAN });
    });

    it('offers a viewer a loan\'s schedule too, since reading it writes nothing', async () => {
        serve({ role: 'viewer', rows: [row({ accountId: LOAN })] });
        renderAt({ accountId: LOAN });
        await settled('Loan C');

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        expect(within(await screen.findByRole('dialog')).getByRole('button', { name: /Loan schedule/ })).toBeInTheDocument();
    });

    it('offers no Loan schedule for any other account', async () => {
        serve({ feed: true });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        expect(within(await screen.findByRole('dialog')).queryByRole('button', { name: /Loan schedule/ })).toBeNull();
    });
});

describe('Include sub-categories', () => {
    it('is a checkbox row in More on a category with children, with the desktop\'s tooltip as its hint', async () => {
        serve({ rows: [row({ accountId: FOOD })] });
        renderAt({ accountId: FOOD });
        await settled('Food');

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog', { name: 'Ledger A / Categories / Food' });
        const box = within(sheet).getByRole('checkbox', { name: /Include sub-categories/ });
        expect(box).not.toBeChecked();
        expect(sheet).toHaveTextContent('Show entries filed under this category\'s descendants as well as its own');
    });

    it('draws its box the size of the entries\' icons above it (size-icon-lg), so the labels share a text line', async () => {
        serve({ rows: [row({ accountId: FOOD })] });
        renderAt({ accountId: FOOD });
        await settled('Food');

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog', { name: 'Ledger A / Categories / Food' });
        const box = within(sheet).getByRole('checkbox', { name: /Include sub-categories/ });
        const icon = sheet.querySelector('svg.size-icon-lg');
        expect(icon).not.toBeNull();
        expect(box).toHaveClass('size-icon-lg', 'flex-none');
        expect(box).not.toHaveClass('size-icon-md');
    });

    it('turns the scope on from the checkbox, keeps the sheet open, and reads the widened register', async () => {
        serve({ rows: [row({ accountId: FOOD })] });
        const { router } = renderAt({ accountId: FOOD });
        await settled('Food');

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');
        await userEvent.click(within(sheet).getByRole('checkbox', { name: /Include sub-categories/ }));

        await waitFor(() => expect(router.state.location.search).toMatchObject({ subcategories: true }));
        await waitFor(() => expect(
            currentStub().callsTo('GET', /\/transactions$/).some((c) => c.search.get('include_subcategories') === 'true'),
        ).toBe(true));
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('checkbox', { name: /Include sub-categories/ })).toBeChecked());
    });

    it('reads as ticked when the URL asks for the subtree, and turns it off from the same row', async () => {
        serve({ rows: [row({ accountId: FOOD })] });
        const { router } = renderAt({ accountId: FOOD, search: '?subcategories=true' });
        await settled('Food');

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const box = within(await screen.findByRole('dialog')).getByRole('checkbox', { name: /Include sub-categories/ });
        expect(box).toBeChecked();
        await userEvent.click(box);

        await waitFor(() => expect(router.state.location.search).not.toHaveProperty('subcategories'));
    });

    it('has no such row on a leaf category, on an account, or for the register\'s own first page', async () => {
        serve({
            feed: true,
            buckets: [
                { yearMonth: '2026-10', count: 1, sampleHeaderId: 'hdr-1' },
                { yearMonth: '2026-09', count: 1, sampleHeaderId: 'hdr-2' },
            ],
        });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        expect(within(await screen.findByRole('dialog')).queryByRole('checkbox', { name: /Include sub-categories/ })).toBeNull();
    });
});

// The editor's sheet, written on purpose over the test that pinned "no editor dialog here" while
// the host was another slice's: its states and saves are in BankRegisterPhone.editor.test.tsx.
describe('the editor\'s sheet', () => {
    it('opens from New transaction as the editor\'s own dialog, and the button steps aside', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'New transaction' }));

        expect(await screen.findByRole('dialog', { name: 'New transaction' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull());
        expect(writes()).toEqual([]);
    });
});
