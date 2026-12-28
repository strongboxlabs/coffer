import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { CreateTransactionRequest, PatchTransactionRequest } from '@/lib/types';

import type { TxnRowMode } from '../../../../TxnRowEdit';
import {
    CANDIDATE, CANDIDATE_ID, CREATE, EUR_ID, FUEL_ID, GROCERIES_ID, LEG_ID, MERGE, PATCH, SOURCE_ID, editMode,
    installBankHarness, mountEditor, newMode, splitSeed, stubbed, type Shell,
} from './bankEditorSheetFixtures';

/**
 * The desktop's row editor and the phone's sheet draw one hook, so what they send is one thing.
 * Each case below is run on both screens, through that screen's own fields, and the request each
 * sends is held to the same written-out figures; a last block runs both for each case and asks that
 * the two bodies are equal whole, so a field one of them adds, drops or words differently fails
 * here. Saves go through the register's own calls (`createTransaction`, `saveBankEdit`) and are
 * read at `fetch`; the figures run over the boundary matrix (a position in a 0-, 2- and 3-place
 * currency) and the production shapes (a split of twenty-five lines whose float sum is inexact, a
 * figure typed finer than the currency's places). Every name and figure is synthetic.
 */

installBankHarness();

const SHELLS: readonly Shell[] = ['desktop', 'phone'];

// Each position's amount at the currency's places, written out rather than computed by the code
// under test.
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, string]> = [
    [TYPICAL, 'JPY', '1800'],
    [TYPICAL, 'USD', '1800'],
    [TYPICAL, 'KWD', '1800'],
    [LARGE_FRACTIONAL, 'JPY', '1000000'],
    [LARGE_FRACTIONAL, 'USD', '999999.99'],
    [LARGE_FRACTIONAL, 'KWD', '999999.991'],
];
const NAMED = CASES.map(([p, c, amount]) => [p.name, c, amount] as const);

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

async function typeInto(name: string, text: string) {
    const input = field(name);
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

interface Scenario {
    mode: TxnRowMode;
    /** Answers what the scenario reads, before either screen is mounted. */
    serve?: () => void;
    /** Drives the screen's fields, as a person would. */
    drive?: (shell: Shell) => Promise<void>;
    button: 'Save' | 'Accept' | 'Fold into selected →';
    method: 'POST' | 'PATCH';
    /** The request the press sends, where it is not the create or the patch (the merge). */
    route?: RegExp;
    /** Passed to the screen (a reminder's template turns the Tax date off). */
    taxDate?: boolean;
}

/** Mounts the screen, drives it, presses the primary button, and returns the body it sent. */
async function send(shell: Shell, currency: ShapeCurrency | string, scenario: Scenario): Promise<unknown> {
    const route = scenario.route ?? (scenario.method === 'POST' ? CREATE : PATCH);
    const sent = stubbed().callsTo(scenario.method, route).length;
    scenario.serve?.();
    mountEditor(shell, currency, { mode: scenario.mode, taxDate: scenario.taxDate });
    await scenario.drive?.(shell);
    const button = await screen.findByRole('button', { name: scenario.button });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(stubbed().callsTo(scenario.method, route)).toHaveLength(sent + 1));
    return stubbed().callsTo(scenario.method, route)[sent]!.body;
}

const one = (amount: number, over: Partial<Extract<TxnRowMode, { kind: 'edit' }>['postings'][number]> = {}) => ({
    legId: LEG_ID, counterpartyAccountId: GROCERIES_ID, counterpartyAccountName: 'Groceries', amount,
    legMemo: null, legTags: [] as string[], ...over,
});

/** An expense typed over a seeded one: the desktop types the minus, the phone's key already holds it. */
function typedExpense(amount: string): Scenario {
    return {
        mode: newMode({ prefill: { payee: 'Payee 1', postings: [{ counterpartyAccountId: GROCERIES_ID, amount: -1 }] } }),
        button: 'Save', method: 'POST',
        drive: async (shell) => { await typeInto('Amount', shell === 'phone' ? amount : `-${amount}`); },
    };
}

/** An income typed over a seeded one: the phone's key already reads plus, and the desktop types none. */
function typedIncome(amount: string): Scenario {
    return {
        mode: newMode({ prefill: { payee: 'Payee 1', postings: [{ counterpartyAccountId: GROCERIES_ID, amount: 1 }] } }),
        button: 'Save', method: 'POST',
        drive: async () => { await typeInto('Amount', amount); },
    };
}

function editedNote(amount: number): Scenario {
    return {
        mode: editMode({ postings: [one(amount)] }),
        button: 'Save', method: 'PATCH',
        drive: async () => { await typeInto('Memo', 'new note'); },
    };
}

/** A stored expense whose figure is retyped: the desktop types the minus, the phone's key already holds it. */
function editedAmount(amount: string): Scenario {
    return {
        mode: editMode({ postings: [one(-1)] }),
        button: 'Save', method: 'PATCH',
        drive: async (shell) => { await typeInto('Amount', shell === 'phone' ? amount : `-${amount}`); },
    };
}

function splitCreated(lines: number, each: number): Scenario {
    return {
        mode: newMode({
            prefill: {
                payee: 'Payee 1', memo: 'whole',
                postings: Array.from({ length: lines }, (_, i) => ({
                    counterpartyAccountId: i % 2 === 0 ? GROCERIES_ID : FUEL_ID, amount: each, legMemo: `line ${i + 1}`,
                })),
            },
        }),
        button: 'Save', method: 'POST',
    };
}

function splitEdited(): Scenario {
    return {
        mode: editMode({
            memo: 'whole',
            postings: splitSeed([
                { counterparty: GROCERIES_ID, amount: -30, memo: 'First' },
                { counterparty: FUEL_ID, amount: -20, memo: 'Second', tags: ['tag-b'] },
                { counterparty: GROCERIES_ID, amount: -10 },
            ]),
        }),
        button: 'Save', method: 'PATCH',
        drive: async () => { await typeInto('Memo (whole transaction)', 'whole, edited'); },
    };
}

/** A split of two taken back to one: the second line removed through each screen's own control. */
function collapsed(): Scenario {
    return {
        mode: editMode({
            memo: 'Whole',
            tags: ['tag-w'],
            postings: splitSeed([
                { counterparty: GROCERIES_ID, amount: -30, memo: 'First', tags: ['tag-a'] },
                { counterparty: FUEL_ID, amount: -20, memo: 'Second', tags: ['tag-b'] },
            ]),
        }),
        button: 'Save', method: 'PATCH',
        drive: async (shell) => {
            if (shell === 'phone') {
                await userEvent.click(await screen.findByRole('button', { name: /^Split line 2,/ }));
                const dialog = await screen.findByRole('dialog', { name: 'Split line 2' });
                await userEvent.click(within(dialog).getByRole('button', { name: 'Remove split' }));
            } else {
                await userEvent.click(await screen.findByLabelText('Actions for posting 2'));
                await userEvent.click(screen.getByRole('menuitem', { name: /remove split/i }));
            }
            await waitFor(() => expect(screen.queryByText('2 splits')).not.toBeInTheDocument());
        },
    };
}

/** A transfer to an account in another currency: both figures sent, the second at the derived rate. */
function transferCreated(amount: string): Scenario {
    return {
        mode: newMode({ prefill: { payee: 'Payee 1', postings: [{ counterpartyAccountId: EUR_ID, amount: -1 }] } }),
        button: 'Save', method: 'POST',
        drive: async (shell) => {
            await typeInto('Amount', shell === 'phone' ? amount : `-${amount}`);
            await waitFor(() => expect((screen.getByLabelText(/^Amount received in Savings A/) as HTMLInputElement).value).not.toBe(''));
        },
    };
}

function transferEdited(): Scenario {
    return {
        mode: editMode({ postings: [one(-100, { counterpartyAccountId: EUR_ID, counterpartyAccountName: 'Savings A', counterpartyAmount: 91.23 })] }),
        button: 'Save', method: 'PATCH',
        drive: async () => { await typeInto('Memo', 'new note'); },
    };
}

/** A row that shows its other side's memo and tags, saved after a change that touches neither. */
function inheritedKept(): Scenario {
    return {
        mode: editMode({
            postings: [one(-1800)],
            inherited: { memo: 'Inherited memo', tags: ['tag-x'], fromAccountId: GROCERIES_ID },
        }),
        button: 'Save', method: 'PATCH',
        drive: async () => { await typeInto('Check #', '17'); },
    };
}

function accepted(amount: number): Scenario {
    return { mode: editMode({ postings: [one(amount)], needsReview: true }), button: 'Accept', method: 'PATCH' };
}

function merged(): Scenario {
    return {
        mode: editMode({ needsReview: true }),
        button: 'Fold into selected →', method: 'POST', route: MERGE,
        serve: () => { stubbed().on('GET', /\/transactions\/[^/]+\/merge-candidates$/, [CANDIDATE]); },
        drive: async () => { await userEvent.click(await screen.findByRole('button', { name: /Payee 2/ })); },
    };
}

/** A reminder's template edited in place (`prefillIsStored`): notes sent only when they differ. */
function reminderTemplate(): Scenario {
    return {
        mode: newMode({
            prefillIsStored: true,
            prefill: {
                payee: 'Payee 1', memo: 'Template memo', tags: ['tag-t'],
                postings: [{ legId: LEG_ID, counterpartyAccountId: GROCERIES_ID, amount: -42 }],
            },
        }),
        button: 'Save', method: 'POST', taxDate: false,
        drive: async () => { await typeInto('Check #', '9'); },
    };
}

/** An expense typed finer than the currency's places: rounded once, at them, as the field's blur would. */
function typedFine(typed: string): Scenario {
    return typedExpense(typed);
}

/** The postings a body carries: a create's list, or a PATCH's reshape (absent when nothing about them changed). */
const itemsOf = (body: unknown) => {
    const postings = (body as CreateTransactionRequest | PatchTransactionRequest).postings;
    return Array.isArray(postings) ? postings : (postings as { items: readonly Posting[] } | undefined)?.items;
};
type Posting = CreateTransactionRequest['postings'][number];

describe.each(SHELLS)('the %s editor sends', (shell) => {
    it.each(NAMED)('%s position in %s, an expense typed over a seeded one: the figure as a debit', async (_n, currency, amount) => {
        const body = await send(shell, currency, typedExpense(amount)) as CreateTransactionRequest;

        expect(body.postings).toHaveLength(1);
        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: GROCERIES_ID, amount: -Number(amount) });
        expect(body.sourceAccountId).toBe(SOURCE_ID);
        expect(body.payee).toBe('Payee 1');
        expect(body).not.toHaveProperty('version');
    });

    it.each(NAMED)('%s position in %s, an income typed over a seeded one: the figure as a credit', async (_n, currency, amount) => {
        const body = await send(shell, currency, typedIncome(amount)) as CreateTransactionRequest;

        expect(body.postings[0]).toMatchObject({ amount: Number(amount) });
    });

    it.each([
        ['USD', '12.345', -12.35], ['JPY', '1234.5', -1235], ['KWD', '1.2345', -1.235],
    ] as const)('a figure typed finer than %s\'s places (%s) is rounded once, at them: %s', async (currency, typed, saved) => {
        const body = await send(shell, currency, typedFine(typed)) as CreateTransactionRequest;

        expect(body.postings[0]!.amount).toBe(saved);
    });

    it.each(NAMED)('%s position in %s, an edit of the note: the note, the version and the line restated as stored', async (_n, currency, amount) => {
        const body = await send(shell, currency, editedNote(-Number(amount))) as PatchTransactionRequest;

        expect(body.version).toBe(1);
        expect(body.notes?.memo).toBe('new note');
        expect(body.approve).toBeUndefined();
        expect(itemsOf(body)).toHaveLength(1);
        expect(itemsOf(body)![0]).toMatchObject({ legId: LEG_ID, counterpartyAccountId: GROCERIES_ID, amount: -Number(amount) });
    });

    it.each(NAMED)('%s position in %s, an edit of the figure: the stored line restated at the typed figure', async (_n, currency, amount) => {
        const body = await send(shell, currency, editedAmount(amount)) as PatchTransactionRequest;

        expect(body.version).toBe(1);
        expect(itemsOf(body)).toHaveLength(1);
        expect(itemsOf(body)![0]).toMatchObject({ legId: LEG_ID, counterpartyAccountId: GROCERIES_ID, amount: -Number(amount) });
    });

    it.each(NAMED)('%s position in %s, an Accept: the approval and the version, the figure as stored', async (_n, currency, amount) => {
        const body = await send(shell, currency, accepted(-Number(amount))) as PatchTransactionRequest;

        expect(body).toMatchObject({ approve: true, version: 1 });
        expect(itemsOf(body)![0]).toMatchObject({ legId: LEG_ID, amount: -Number(amount) });
    });

    it('a split of two lines created unchanged: each line\'s memo and its amount', async () => {
        const body = await send(shell, 'USD', splitCreated(2, -5)) as CreateTransactionRequest;

        expect(body.postings.map((p) => p.amount)).toEqual([-5, -5]);
        expect(body.notes.memo).toBe('whole');
        expect(body.notes.lines?.map((l) => l.memo)).toEqual(['line 1', 'line 2']);
    });

    it('a split of twenty-five lines of -0.1, whose float sum is inexact: every line as it was, none rounded or dropped', async () => {
        const body = await send(shell, 'USD', splitCreated(25, -0.1)) as CreateTransactionRequest;

        expect(body.postings).toHaveLength(25);
        expect(body.postings.every((p) => p.amount === -0.1)).toBe(true);
        expect(body.notes.lines).toHaveLength(25);
    });

    it('a split edited: the transaction\'s memo changed, every line restated', async () => {
        const body = await send(shell, 'USD', splitEdited()) as PatchTransactionRequest;

        expect(body.notes?.memo).toBe('whole, edited');
        expect(itemsOf(body)?.map((p) => p.amount)).toEqual([-30, -20, -10]);
        expect(body.version).toBe(1);
    });

    it('a split taken back to one posting: the remaining line, the memos and tags joined', async () => {
        const body = await send(shell, 'USD', collapsed()) as PatchTransactionRequest;

        expect(itemsOf(body)).toHaveLength(1);
        expect(itemsOf(body)![0]).toMatchObject({ counterpartyAccountId: GROCERIES_ID, amount: -30 });
        expect(body.notes?.lines).toBeUndefined();
        expect(body.notes?.memo).toContain('Whole');
        expect(body.notes?.memo).toContain('First');
    });

    it('a transfer between currencies created: both figures, the second opposite to the first, at the derived rate', async () => {
        const body = await send(shell, 'USD', transferCreated('100')) as CreateTransactionRequest;

        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: EUR_ID, amount: -100, counterpartyAmount: 90 });
    });

    it('a transfer between currencies edited: the stored pair as stored, never refilled', async () => {
        const body = await send(shell, 'USD', transferEdited()) as PatchTransactionRequest;

        expect(itemsOf(body)![0]).toMatchObject({ legId: LEG_ID, counterpartyAccountId: EUR_ID, amount: -100, counterpartyAmount: 91.23 });
        expect(body.notes?.memo).toBe('new note');
    });

    it('an inherited memo and tags that were not touched: neither is sent', async () => {
        const body = await send(shell, 'USD', inheritedKept()) as PatchTransactionRequest;

        expect(body.checkNumber).toBe('17');
        expect(body.notes?.memo).toBeUndefined();
        expect(body.notes?.tags).toBeUndefined();
    });

    it('a merge: the survivor and both versions, alone', async () => {
        const body = await send(shell, 'USD', merged());

        expect(body).toEqual({ fromHeaderId: CANDIDATE_ID, fromVersion: 4, version: 1 });
        expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(0);
    });

    it('a reminder template edited in place: the stored line named, the notes sent only if they differ', async () => {
        const body = await send(shell, 'USD', reminderTemplate()) as CreateTransactionRequest;

        expect(body.checkNumber).toBe('9');
        expect(body.postings[0]).toMatchObject({ amount: -42 });
        expect(body).not.toHaveProperty('transactedAt', expect.anything());
    });
});

describe('the two screens send the same body, whole', () => {
    async function both(currency: ShapeCurrency | string, scenario: () => Scenario) {
        const desktop = await send('desktop', currency, scenario());
        cleanup();
        const phone = await send('phone', currency, scenario());
        return { desktop, phone };
    }

    it.each(NAMED)('%s position in %s: an expense typed', async (_n, currency, amount) => {
        const { desktop, phone } = await both(currency, () => typedExpense(amount));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: an income typed', async (_n, currency, amount) => {
        const { desktop, phone } = await both(currency, () => typedIncome(amount));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: an edit', async (_n, currency, amount) => {
        const { desktop, phone } = await both(currency, () => editedNote(-Number(amount)));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: an edit of the figure', async (_n, currency, amount) => {
        const { desktop, phone } = await both(currency, () => editedAmount(amount));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: an Accept', async (_n, currency, amount) => {
        const { desktop, phone } = await both(currency, () => accepted(-Number(amount)));

        expect(phone).toEqual(desktop);
    });

    it.each([['USD', '12.345'], ['JPY', '1234.5'], ['KWD', '1.2345']] as const)('a figure typed finer than %s\'s places (%s)', async (currency, typed) => {
        const { desktop, phone } = await both(currency, () => typedFine(typed));

        expect(phone).toEqual(desktop);
    });

    it('a split created', async () => {
        const { desktop, phone } = await both('USD', () => splitCreated(3, -7));

        expect(phone).toEqual(desktop);
    });

    it('a split of twenty-five lines', async () => {
        const { desktop, phone } = await both('USD', () => splitCreated(25, -0.1));

        expect(phone).toEqual(desktop);
    });

    it('a split edited', async () => {
        const { desktop, phone } = await both('USD', splitEdited);

        expect(phone).toEqual(desktop);
    });

    it('a split taken back to one posting', async () => {
        const { desktop, phone } = await both('USD', collapsed);

        expect(phone).toEqual(desktop);
    });

    it('a transfer between currencies created', async () => {
        const { desktop, phone } = await both('USD', () => transferCreated('100'));

        expect(phone).toEqual(desktop);
    });

    it('a transfer between currencies edited', async () => {
        const { desktop, phone } = await both('USD', transferEdited);

        expect(phone).toEqual(desktop);
    });

    it('an inherited memo and tags left alone', async () => {
        const { desktop, phone } = await both('USD', inheritedKept);

        expect(phone).toEqual(desktop);
    });

    it('a merge into a candidate', async () => {
        const { desktop, phone } = await both('USD', merged);

        expect(phone).toEqual(desktop);
    });

    it('a reminder template edited in place', async () => {
        const { desktop, phone } = await both('USD', reminderTemplate);

        expect(phone).toEqual(desktop);
    });
});
