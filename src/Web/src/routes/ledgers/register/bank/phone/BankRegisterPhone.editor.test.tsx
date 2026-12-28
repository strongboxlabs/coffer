import { afterEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import {
    LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency,
} from '@/lib/boundaryTestFixtures';
import { PHONE_DEVICE_QUERY, useLayoutMode } from '@/lib/layoutMode';
import type {
    BankRow, CreateTransactionRequest, PatchTransactionRequest, RegisterEntry,
} from '@/lib/types';

import { BankRegisterPage as DESKTOP } from '../BankRegisterPage';
import { BankRegisterPhone } from './BankRegisterPhone';
import {
    CHECKING, currentStub, GROCERIES, groupEntry, installBankPhoneHarness, isSheet, LEDGER_ID, renderAt,
    row, SAVINGS, serve, settled, splitLegs, txnEntry,
} from './bankPhoneTestKit';

/**
 * The bank register's phone page opens the bank editor's sheet from New transaction, Edit and
 * Duplicate (`BankEditorSheetHost`), through the register's own editor session, so a save is the
 * desktop row's write. Mocked at `fetch`. The same scenario is driven on the desktop page and on
 * this one and the requests are compared, over the boundary matrix (a position in a 0-, 2- and
 * 3-place currency) and the production shapes (a split of twenty-five lines whose float sum is
 * inexact). Every name and figure is synthetic.
 */

installBankPhoneHarness();

const BASE = `/api/ledgers/${LEDGER_ID}/transactions`;
const PATCH_ROUTE = /\/transactions\/hdr-[^/]+$/;
const CREATE_ROUTE = /\/transactions$/;
const GROUP = 'grp-1';

const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number]> = [
    [TYPICAL, 'JPY', 1800],
    [TYPICAL, 'USD', 1800],
    [TYPICAL, 'KWD', 1800],
    [LARGE_FRACTIONAL, 'JPY', 1000000],
    [LARGE_FRACTIONAL, 'USD', 999999.99],
    [LARGE_FRACTIONAL, 'KWD', 999999.991],
];
const MATRIX = CASES.map(([p, c, amount]) => [`${p.name} in ${c}`, c, amount] as const);

const editorSheet = (name: 'New transaction' | 'Edit transaction') => screen.findByRole('dialog', { name });
const settledEditor = async (name: 'New transaction' | 'Edit transaction') => {
    const sheet = await editorSheet(name);
    // A settled anchor: the sheet's own Save is drawn before anything is said about what is absent.
    await within(sheet).findByRole('button', { name: /^(Save|Accept)$/ });
    return sheet;
};

/** The requests that wrote, as the server would see them. */
const writes = () => currentStub().calls
    .filter((c) => c.method !== 'GET' && !/selection-summary|\/balances$/.test(c.path))
    .map((c) => ({ method: c.method, path: c.path, search: Object.fromEntries(c.search), body: c.body }));

/** Taps the first card's sheet item, on the page titled `page`. */
async function chooseRowItem(item: string, page = 'Checking A') {
    const cards = await settled(page);
    await userEvent.click(within(cards[0]!).getByRole('button', { name: /^Actions for / }));
    const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
    await userEvent.click(within(sheet).getByRole('button', { name: item }));
}

async function typeInto(label: string, text: string) {
    const input = screen.getByLabelText(label) as HTMLInputElement;
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

type Layout = 'desktop' | 'phone';

/**
 * Drives one scenario on the desktop page and on the phone page and returns what each sent.
 * The two are held equal here; the caller holds the phone's to the request it should be.
 */
async function onBothLayouts(
    drive: (layout: Layout) => Promise<void>,
    options: { accountId?: string } = {},
) {
    const sent = {} as Record<Layout, ReturnType<typeof writes>>;
    for (const layout of ['desktop', 'phone'] as const) {
        currentStub().calls.splice(0);
        const view = renderAt({ ...options, page: layout === 'phone' ? BankRegisterPhone : DESKTOP });
        await drive(layout);
        await waitFor(() => expect(writes().length).toBeGreaterThanOrEqual(1));
        sent[layout] = writes();
        view.unmount();
    }
    expect(sent.phone).toEqual(sent.desktop);
    return sent.phone;
}

/** The desktop row whose payee reads `payee`. */
const desktopRow = async (payee: string) =>
    (await screen.findByText(payee)).closest('[role="row"]') as HTMLElement;

const desktopSave = () => screen.findByRole('button', { name: /^save$/i });

/** A row in `currency` of `amount` (a debit), the stored shape the editor is seeded from. */
const rowOf = (currency: string, amount: number, over: Partial<BankRow> = {}) => row({
    id: 'leg-a', headerId: 'hdr-a', amount: -amount, currencyCode: currency, balanceCurrencyCode: currency, ...over,
});

const answerPatch = (entry: RegisterEntry) => currentStub().on('PATCH', PATCH_ROUTE, { entries: [entry] });

describe('New transaction', () => {
    it('opens the editor sheet over the register, titled in the register\'s words with the account and its currency', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'New transaction' }));
        const sheet = await settledEditor('New transaction');

        expect(isSheet(sheet)).toBe(true);
        expect(within(sheet).getByText('Checking A · USD')).toBeInTheDocument();
        // The register's button steps aside, and nothing of the pre-edit balance belongs to a new one.
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        expect(within(sheet).queryByText('Pre-edit running balance')).toBeNull();
        expect(writes()).toEqual([]);
    });

    it('closes on Cancel with no write, drops the draft, and the button returns', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(screen.getByRole('button', { name: 'New transaction' }));
        const sheet = await settledEditor('New transaction');
        await userEvent.type(within(sheet).getByLabelText('Memo'), 'kept only while open');

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New transaction' })).toBeNull());
        expect(await screen.findByRole('button', { name: 'New transaction' })).toBeInTheDocument();
        expect(writes()).toEqual([]);

        await userEvent.click(screen.getByRole('button', { name: 'New transaction' }));
        expect(within(await settledEditor('New transaction')).getByLabelText('Memo')).toHaveValue('');
    });

    it('is not offered to a viewer, nor on a category\'s register', async () => {
        serve({ role: 'viewer' });
        const viewer = renderAt();
        await settled();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        viewer.unmount();

        serve({ rows: [row({ accountId: SAVINGS, currencyCode: 'EUR' })] });
        renderAt({ accountId: GROCERIES });
        await screen.findByRole('heading', { level: 1, name: 'Groceries' });
        await screen.findAllByRole('button', { name: /^Actions for / });
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
    });
});

describe('Edit', () => {
    it('opens the row\'s sheet seeded from the row, with the pre-edit running balance under Amount', async () => {
        serve({ rows: [rowOf('USD', 12.34, { payee: 'Payee 1', balanceAfter: 1234.56 })] });
        renderAt();
        await chooseRowItem('Edit');

        const sheet = await settledEditor('Edit transaction');

        expect(isSheet(sheet)).toBe(true);
        expect(within(sheet).getByText('Checking A · USD')).toBeInTheDocument();
        expect(within(sheet).getByLabelText('Payee')).toHaveValue('Payee 1');
        const balance = within(sheet).getByText('Pre-edit running balance').closest('p')!;
        expect(balance.textContent?.replace(/\u00a0/g, ' ')).toContain('$1,234.56');
        // The row sheet that offered Edit is gone, and so is the register's button.
        expect(screen.queryByRole('dialog', { name: /^Actions for / })).toBeNull();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        expect(writes()).toEqual([]);
    });

    it('closes on Cancel with no write, and the register shows the row as it was', async () => {
        serve({ rows: [rowOf('USD', 12.34)] });
        renderAt();
        await chooseRowItem('Edit');
        const sheet = await settledEditor('Edit transaction');
        await userEvent.type(within(sheet).getByLabelText('Memo'), 'dropped');

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit transaction' })).toBeNull());
        expect(await screen.findByRole('button', { name: 'New transaction' })).toBeInTheDocument();
        expect(writes()).toEqual([]);
    });

    it('opens a split with its lines as cards, from the parent\'s sheet', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', [-60, -30], { headerAccountNetAmount: -90 });
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();
        await userEvent.click(within(card!).getByRole('button', { name: /^Actions for split transaction / }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));

        const sheet = await settledEditor('Edit transaction');

        expect(within(sheet).getByRole('button', { name: /^Split line 1,/ })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: /^Split line 2,/ })).toBeInTheDocument();
        expect(within(sheet).getByLabelText('Memo (whole transaction)')).toBeInTheDocument();
    });

    it('keeps the sheet and the draft when the window reloads under it without the row', async () => {
        serve({ rows: [rowOf('USD', 12.34)] });
        const { queryClient } = renderAt();
        await chooseRowItem('Edit');
        const sheet = await settledEditor('Edit transaction');
        await userEvent.type(within(sheet).getByLabelText('Memo'), 'kept draft');

        // An import or a sync reloads the window, and the row is not in the new one.
        currentStub().on('GET', /\/transactions$/, { entries: [], cursorForOlder: null, cursorForNewer: null });
        const reads = currentStub().callsTo('GET', /\/transactions$/).length;
        await act(async () => {
            await queryClient.invalidateQueries({ queryKey: ['register', LEDGER_ID, CHECKING] });
        });
        await waitFor(() => expect(currentStub().callsTo('GET', /\/transactions$/).length).toBeGreaterThan(reads));

        expect(screen.getByRole('dialog', { name: 'Edit transaction' })).toBe(sheet);
        expect(within(sheet).getByLabelText('Memo')).toHaveValue('kept draft');
    });

    it('names the paying account\'s currency, not the register\'s, on a category\'s register', async () => {
        const paid = rowOf('EUR', 20, { accountId: SAVINGS, counterpartyAccountId: SAVINGS, counterpartyAccountName: 'Savings A' });
        serve({ rows: [paid] });
        renderAt({ accountId: GROCERIES });
        await chooseRowItem('Edit', 'Groceries');

        const sheet = await settledEditor('Edit transaction');

        expect(within(sheet).getByText(/EUR/)).toBeInTheDocument();
        expect(within(sheet).queryByText(/USD/)).toBeNull();
    });
});

describe('Duplicate', () => {
    it('opens a new transaction seeded with a copy of the row, with no pre-edit balance', async () => {
        serve({ rows: [rowOf('USD', 12.34, { payee: 'Payee 1' })] });
        renderAt();
        await chooseRowItem('Duplicate');

        const sheet = await settledEditor('New transaction');

        expect(within(sheet).getByLabelText('Payee')).toHaveValue('Payee 1');
        expect(within(sheet).queryByText('Pre-edit running balance')).toBeNull();
        expect(writes()).toEqual([]);
    });

    it('copies a whole split\'s lines', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', [-60, -30], { headerAccountNetAmount: -90 });
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();
        await userEvent.click(within(card!).getByRole('button', { name: /^Actions for split transaction / }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Duplicate' }));

        const sheet = await settledEditor('New transaction');

        expect(within(sheet).getByRole('button', { name: /^Split line 1,/ })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: /^Split line 2,/ })).toBeInTheDocument();
    });
});

describe('what a save sends is what the desktop row sends', () => {
    it.each(MATRIX)('an edit of the note, %s: one PATCH at the version the window showed, the line as stored', async (_n, currency, amount) => {
        serve({ currency, rows: [rowOf(currency, amount, { version: 7 })] });
        answerPatch(txnEntry(rowOf(currency, amount, { version: 8 })));

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                fireEvent.doubleClick(await desktopRow('Payee 1'));
                await typeInto('Memo', 'new note');
                await userEvent.click(await desktopSave());
            } else {
                await chooseRowItem('Edit');
                await settledEditor('Edit transaction');
                await typeInto('Memo', 'new note');
                await userEvent.click(screen.getByRole('button', { name: 'Save' }));
            }
        });

        expect(sent!.method).toBe('PATCH');
        expect(sent!.path).toBe(`${BASE}/hdr-a`);
        const body = sent!.body as PatchTransactionRequest;
        expect(body.version).toBe(7);
        expect(body.notes?.memo).toBe('new note');
        expect(body.postings?.items).toHaveLength(1);
        expect(body.postings!.items[0]).toMatchObject({ legId: 'leg-a', counterpartyAccountId: GROCERIES, amount: -amount });
    });

    it('closes the sheet once the save is answered, and the register is as the answer left it', async () => {
        serve({ rows: [rowOf('USD', 12.34, { version: 7 })] });
        answerPatch(txnEntry(rowOf('USD', 12.34, { version: 8, payee: 'Payee 9' })));
        renderAt();
        await chooseRowItem('Edit');
        await settledEditor('Edit transaction');
        await typeInto('Payee', 'Payee 9');

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit transaction' })).toBeNull());
        expect(await screen.findByText('Payee 9')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'New transaction' })).toBeInTheDocument();
    });

    it.each(MATRIX)('a Duplicate, %s: one create of the copy', async (_n, currency, amount) => {
        serve({ currency, rows: [rowOf(currency, amount)] });
        currentStub().on('POST', CREATE_ROUTE, { headerId: 'hdr-new' });

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                fireEvent.contextMenu(await desktopRow('Payee 1'));
                await userEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
                await userEvent.click(await desktopSave());
            } else {
                await chooseRowItem('Duplicate');
                await settledEditor('New transaction');
                await userEvent.click(screen.getByRole('button', { name: 'Save' }));
            }
        });

        expect(sent!.method).toBe('POST');
        expect(sent!.path).toBe(BASE);
        const body = sent!.body as CreateTransactionRequest;
        expect(body.sourceAccountId).toBe(CHECKING);
        expect(body.payee).toBe('Payee 1');
        expect(body.postings).toHaveLength(1);
        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: GROCERIES, amount: -amount });
        expect(body).not.toHaveProperty('version');
    });

    it('a split of twenty-five lines of -0.1, whose float sum is inexact, is restated line for line', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', Array.from({ length: 25 }, () => -0.1), { headerAccountNetAmount: -2.5 });
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        currentStub().on('PATCH', PATCH_ROUTE, { entries: [groupEntry(GROUP, legs)] });

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                fireEvent.doubleClick(await desktopRow('Payee 1'));
                await typeInto('Memo (whole transaction)', 'whole, edited');
                await userEvent.click(await desktopSave());
            } else {
                const [card] = await settled();
                await userEvent.click(within(card!).getByRole('button', { name: /^Actions for split transaction / }));
                await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));
                await settledEditor('Edit transaction');
                await typeInto('Memo (whole transaction)', 'whole, edited');
                await userEvent.click(screen.getByRole('button', { name: 'Save' }));
            }
        });

        const body = sent!.body as PatchTransactionRequest;
        expect(body.version).toBe(7);
        expect(body.postings?.items).toHaveLength(25);
        expect(body.postings!.items.every((p) => p.amount === -0.1)).toBe(true);
        expect(body.notes?.memo).toBe('whole, edited');
    });

    it('a row awaiting review is saved as its Accept, as the desktop saves it', async () => {
        serve({ rows: [rowOf('USD', 12.34, { needsReview: true })] });
        answerPatch(txnEntry(rowOf('USD', 12.34, { needsReview: false, version: 8 })));

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                fireEvent.doubleClick(await desktopRow('Payee 1'));
                await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
            } else {
                await chooseRowItem('Edit');
                await settledEditor('Edit transaction');
                await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
            }
        });

        expect(sent!.body).toMatchObject({ approve: true, version: 7 });
    });
});

describe('a save the server refuses', () => {
    it('keeps the sheet and the draft, says why on the sheet, and sends nothing more', async () => {
        serve({ rows: [rowOf('USD', 12.34)] });
        currentStub().on('PATCH', PATCH_ROUTE, problem(422, 'This transaction cannot be saved.', 'refused'));
        renderAt();
        await chooseRowItem('Edit');
        const sheet = await settledEditor('Edit transaction');
        await userEvent.type(within(sheet).getByLabelText('Memo'), 'kept');

        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

        expect(await within(sheet).findByText('This transaction cannot be saved.')).toBeInTheDocument();
        expect(within(sheet).getByLabelText('Memo')).toHaveValue('kept');
        expect(within(sheet).getByRole('button', { name: 'Save' })).toBeEnabled();
        expect(currentStub().callsTo('PATCH', PATCH_ROUTE)).toHaveLength(1);
    });

    it('says why a refused create was refused, and a Cancel clears it for the next one', async () => {
        serve({ rows: [rowOf('USD', 12.34)] });
        currentStub().on('POST', CREATE_ROUTE, problem(422, 'This copy cannot be saved.', 'refused'));
        renderAt();
        await chooseRowItem('Duplicate');
        const sheet = await settledEditor('New transaction');

        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
        expect(await within(sheet).findByText('This copy cannot be saved.')).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New transaction' })).toBeNull());
        await userEvent.click(await screen.findByRole('button', { name: 'New transaction' }));
        const again = await settledEditor('New transaction');
        expect(within(again).queryByText('This copy cannot be saved.')).toBeNull();
    });
});

describe('a stale version', () => {
    const CONFLICT = 'transaction-version-conflict';
    const legsOf = () => splitLegs(GROUP, 'hdr-s', [-60, -30], { headerAccountNetAmount: -90 });
    const currentOf = (payee: string) => groupEntry(GROUP, [
        ...splitLegs(GROUP, 'hdr-s', [-50, -20, -20], { headerAccountNetAmount: -90, payee, version: 9 }),
    ]);
    const conflictOf = (payee = 'Payee 1') => problem(
        409, 'This transaction was changed by someone else.', CONFLICT,
        { headerId: 'hdr-s', currentVersion: 9, currentEntries: [currentOf(payee)] },
    );
    const conflictDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/i });

    async function editSplit() {
        const legs = legsOf();
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();
        await userEvent.click(within(card!).getByRole('button', { name: /^Actions for split transaction / }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));
        const sheet = await settledEditor('Edit transaction');
        await userEvent.type(within(sheet).getByLabelText('Memo (whole transaction)'), ' edited');
        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
        return sheet;
    }

    it('opens the conflict sheet over the editor, comparing Lines and not Amount', async () => {
        currentStub().on('PATCH', /\/transactions\/hdr-s$/, conflictOf());
        const sheet = await editSplit();

        const dialog = await conflictDialog();

        expect(isSheet(dialog)).toBe(true);
        // Drawn after the editor sheet it answers, so it sits over it.
        expect(sheet.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        const labels = within(dialog).getAllByRole('rowheader').map((h) => h.textContent);
        expect(labels).toContain('Lines');
        expect(labels).not.toContain('Amount');
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Use current' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Keep mine' })).toBeInTheDocument();
    });

    it('Cancel leaves the editor open with the draft', async () => {
        currentStub().on('PATCH', /\/transactions\/hdr-s$/, conflictOf());
        await editSplit();

        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while you were editing/i })).toBeNull());
        const sheet = screen.getByRole('dialog', { name: 'Edit transaction' });
        expect((within(sheet).getByLabelText('Memo (whole transaction)') as HTMLInputElement).value).toMatch(/ edited$/);
        expect(currentStub().callsTo('PATCH', /\/transactions\/hdr-s$/)).toHaveLength(1);
    });

    it('Use current closes the editor and the register shows the transaction as it is now', async () => {
        currentStub().on('PATCH', /\/transactions\/hdr-s$/, conflictOf('Payee Changed'));
        await editSplit();

        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit transaction' })).toBeNull());
        expect(await screen.findByText('Payee Changed')).toBeInTheDocument();
        expect(currentStub().callsTo('PATCH', /\/transactions\/hdr-s$/)).toHaveLength(1);
    });

    it('Keep mine sends the same edit again at the current version', async () => {
        let sent = 0;
        currentStub().on('PATCH', /\/transactions\/hdr-s$/, () => {
            sent += 1;
            return sent === 1 ? conflictOf() : { entries: [currentOf('Payee 1')] };
        });
        await editSplit();

        await userEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(currentStub().callsTo('PATCH', /\/transactions\/hdr-s$/)).toHaveLength(2));
        const [first, second] = currentStub().callsTo('PATCH', /\/transactions\/hdr-s$/)
            .map((c) => c.body as PatchTransactionRequest);
        expect(first!.version).toBe(7);
        expect(second!.version).toBe(9);
        expect(second!.notes).toEqual(first!.notes);
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit transaction' })).toBeNull());
    });
});

describe('the layout holds while the editor is open', () => {
    // The device rule reads the window, so a foldable opening or a browser shrinking for the
    // keyboard can change it under an open editor. The page the router draws must not swap under
    // the draft: the hold is the editor's, and the layout follows once it closes.
    interface Shape { pointer: 'coarse' | 'fine'; width: number; height: number }
    const HANDSET: Shape = { pointer: 'coarse', width: 390, height: 844 };
    const TABLET: Shape = { pointer: 'coarse', width: 820, height: 1180 };
    const originalMatchMedia = window.matchMedia;

    function installScreen(initial: Shape): (next: Shape) => void {
        let shape = initial;
        const matches = (query: string) => query.split(',').some((alt) => alt.split(' and ').every((clause) => {
            const m = /^\s*\(([a-z-]+):\s*([a-z]+|[0-9]+)(?:px)?\)\s*$/.exec(clause);
            if (m === null) return false;
            if (m[1] === 'pointer') return shape.pointer === m[2];
            if (m[1] === 'max-width') return shape.width <= Number(m[2]);
            if (m[1] === 'max-height') return shape.height <= Number(m[2]);
            return false;
        }));
        const listeners = new Set<() => void>();
        window.matchMedia = ((query: string) => ({
            matches: query === PHONE_DEVICE_QUERY ? matches(query) : false,
            media: query,
            addEventListener: (_t: string, l: () => void) => { if (query === PHONE_DEVICE_QUERY) listeners.add(l); },
            removeEventListener: (_t: string, l: () => void) => { listeners.delete(l); },
        })) as unknown as typeof window.matchMedia;
        return (next) => {
            shape = next;
            act(() => { for (const l of [...listeners]) l(); });
        };
    }

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
    });

    /** The layout the router would draw, read beside the page. */
    function PageUnderRouter() {
        const { layout } = useLayoutMode();
        return (
            <>
                <output aria-label="layout">{layout}</output>
                <BankRegisterPhone />
            </>
        );
    }
    const layoutNow = () => screen.getByLabelText('layout').textContent;

    it.each(['New', 'Edit'] as const)('keeps the layout, and the draft, while %s is open, then follows once it closes', async (door) => {
        // The harness stores 'phone'; this is about Automatic, which follows the device.
        window.localStorage.removeItem('coffer.layout');
        const setScreen = installScreen(HANDSET);
        serve({ rows: [rowOf('USD', 12.34)] });
        renderAt({ page: PageUnderRouter });
        await settled();
        expect(layoutNow()).toBe('phone');
        if (door === 'New') await userEvent.click(screen.getByRole('button', { name: 'New transaction' }));
        else await chooseRowItem('Edit');
        const sheet = await settledEditor(door === 'New' ? 'New transaction' : 'Edit transaction');
        await userEvent.type(within(sheet).getByLabelText('Memo'), 'kept draft');

        setScreen(TABLET);

        expect(layoutNow()).toBe('phone');
        expect(within(screen.getByRole('dialog', { name: /^(New|Edit) transaction$/ })).getByLabelText('Memo')).toHaveValue('kept draft');

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(layoutNow()).toBe('desktop'));
    });

    it('follows the window at once when no editor is open', async () => {
        window.localStorage.removeItem('coffer.layout');
        const setScreen = installScreen(HANDSET);
        serve();
        renderAt({ page: PageUnderRouter });
        await settled();
        expect(layoutNow()).toBe('phone');

        setScreen(TABLET);

        await waitFor(() => expect(layoutNow()).toBe('desktop'));
    });
});
