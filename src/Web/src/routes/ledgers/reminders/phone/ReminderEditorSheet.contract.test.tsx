import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type {
    CreateInvestmentReminderRequest, CreateReminderRequest, EditInvestmentReminderRequest, EditReminderRequest,
    ReminderDetail, ReminderLegDto,
} from '@/lib/types';
import type { InvestmentTxnDraft } from '../../investment-edit/validation';

import {
    BROKERAGE, CHECKING, CREATE_BANK, CREATE_INVESTMENT, FUEL, GROCERIES, SAVINGS_EUR, SECURITY, SERIES,
    bankSeries, installReminderEditorHarness, mountEditor, splitSeries, stubbed, transferSeries, setLedgerCurrency,
    SERIES_ID, SERIES_INVESTMENT,
    type Layout,
} from './reminderEditorFixtures';

/**
 * The desktop's series dialog and the phone's series sheet draw one hook (`useReminderEditor`), so
 * what they send is one thing. Each case is run on both layouts, through that layout's own
 * controls, and the request each sends is held to the same written-out figures; a last block runs
 * both for each case and asks that the two bodies are equal whole, so a field one of them adds,
 * drops or words differently fails here. Saves are read at `fetch`. Figures run over the boundary
 * matrix (a position in a 0-, 2- and 3-place currency) and the production shapes (a split of
 * twenty-five lines whose float sum is inexact, a figure typed finer than the currency's places).
 * The clock is held at Thu Dec 24, 2026. Every name and figure is synthetic.
 */

installReminderEditorHarness();

const LAYOUTS: readonly Layout[] = ['desktop', 'phone'];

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
// The same cases with the position itself, for a test that restates its shares and per-share cost.
const POSITIONED = CASES.map(([p, c, basis]) => [p.name, c, basis, p] as const);

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

async function typeInto(name: string, text: string) {
    const input = field(name);
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

/** A number or date input set the way the other layout's would be: one change event. */
const setField = (name: string, value: string) => { fireEvent.change(field(name), { target: { value } }); };

/** Picks a frequency through the layout's own control: the desktop's select, the phone's segments. */
async function chooseFrequency(layout: Layout, label: 'Daily' | 'Weekly' | 'Monthly' | 'Yearly') {
    if (layout === 'phone') {
        await userEvent.click(screen.getByRole('button', { name: label }));
    } else {
        await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Frequency' }), label);
    }
}

interface Scenario {
    /** What the editor is opened with. */
    props: Parameters<typeof mountEditor>[1];
    /** The reads the scenario needs, before either layout is mounted. */
    serve?: () => void;
    /** Drives the layout's controls, as a person would; the editor has drawn by then. */
    drive?: (layout: Layout) => Promise<void>;
    method: 'POST' | 'PATCH';
    route: RegExp;
}

/** Mounts the editor, drives it, presses Save, and returns the body it sent. */
async function send(layout: Layout, currency: ShapeCurrency | string, scenario: Scenario): Promise<unknown> {
    setLedgerCurrency(currency);
    const sent = stubbed().callsTo(scenario.method, scenario.route).length;
    scenario.serve?.();
    mountEditor(layout, scenario.props);
    // Settled anchor: the Schedule has drawn on either layout (its Start date is the same control).
    await screen.findByLabelText('Start date');
    await scenario.drive?.(layout);
    const button = await screen.findByRole('button', { name: 'Save' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(stubbed().callsTo(scenario.method, scenario.route)).toHaveLength(sent + 1));
    return stubbed().callsTo(scenario.method, scenario.route)[sent]!.body;
}

// ---- Bank: a create from a transaction -------------------------------------------------------

const seed = (postings: Array<{ counterpartyAccountId: string; amount: number; legMemo?: string }>, over = {}) => ({
    fromTransaction: { sourceAccountId: CHECKING, prefill: { payee: 'Payee 1', postings, ...over } },
});

/** An expense typed over a seeded one: the desktop types the minus, the phone's key already holds it. */
function typedExpense(amount: string): Scenario {
    return {
        props: seed([{ counterpartyAccountId: GROCERIES, amount: -1 }]),
        method: 'POST', route: CREATE_BANK,
        drive: async (layout) => { await typeInto('Amount', layout === 'phone' ? amount : `-${amount}`); },
    };
}

/** An income typed over a seeded one: the phone's key already reads plus, and the desktop types none. */
function typedIncome(amount: string): Scenario {
    return {
        props: seed([{ counterpartyAccountId: GROCERIES, amount: 1 }]),
        method: 'POST', route: CREATE_BANK,
        drive: async () => { await typeInto('Amount', amount); },
    };
}

function splitCreated(lines: number, each: number): Scenario {
    return {
        props: seed(Array.from({ length: lines }, (_, i) => ({
            counterpartyAccountId: i % 2 === 0 ? GROCERIES : FUEL, amount: each, legMemo: `line ${i + 1}`,
        })), { memo: 'whole' }),
        method: 'POST', route: CREATE_BANK,
    };
}

/** A transfer to an account in another currency: both figures sent, the second at the derived rate. */
function transferCreated(amount: string): Scenario {
    return {
        props: seed([{ counterpartyAccountId: SAVINGS_EUR, amount: -1 }]),
        method: 'POST', route: CREATE_BANK,
        drive: async (layout) => {
            await typeInto('Amount', layout === 'phone' ? amount : `-${amount}`);
            await waitFor(() => expect(
                (screen.getByLabelText(/^Amount received in Savings A/) as HTMLInputElement).value).not.toBe(''));
        },
    };
}

// ---- Bank: the schedule, on a create ---------------------------------------------------------

const oneLine = () => seed([{ counterpartyAccountId: GROCERIES, amount: -25 }]);

function scheduled(drive: (layout: Layout) => Promise<void>): Scenario {
    return { props: oneLine(), method: 'POST', route: CREATE_BANK, drive };
}

const weekly = scheduled(async (layout) => {
    await chooseFrequency(layout, 'Weekly');
    await userEvent.click(screen.getByRole('button', { name: 'MO' }));
    await userEvent.click(screen.getByRole('button', { name: 'FR' }));
});

const monthlyOnThe15th = scheduled(async () => { setField('Day of month', '15'); });

const endsOn = scheduled(async () => {
    await userEvent.click(screen.getByRole('radio', { name: 'On' }));
    setField('End date', '2027-06-30');
});

const autoPosts = scheduled(async () => {
    await userEvent.click(screen.getByRole('radio', { name: 'Auto-post' }));
    setField('Days before due', '5');
});

const estimated = scheduled(async () => {
    await userEvent.click(screen.getByRole('radio', { name: 'Estimate from history' }));
    setField('Occurrences to average', '6');
});

// ---- Bank: an edit ----------------------------------------------------------------------------

function editing(detail: ReminderDetail, drive: Scenario['drive']): Scenario {
    return {
        props: { reminderId: detail.id },
        serve: () => { stubbed().on('GET', SERIES, detail); },
        method: 'PATCH', route: SERIES, drive,
    };
}

/** A stored expense whose figure is retyped: the desktop types the minus, the phone's key already holds it. */
const editedAmount = (amount: string) => editing(bankSeries({}, -1), async (layout) => {
    await typeInto('Amount', layout === 'phone' ? amount : `-${amount}`);
});

const endedNever = editing(bankSeries({ endDate: '2027-01-01' }), async () => {
    await userEvent.click(screen.getByRole('radio', { name: 'Never' }));
});

const rescheduled = editing(bankSeries(), async () => { setField('Day of month', '15'); });

const splitRescheduled = editing(splitSeries(), async () => { setField('Day of month', '15'); });

const transferRescheduled = editing(transferSeries(), async () => { setField('Day of month', '15'); });

const estimateTurnedOff = editing(
    bankSeries({ estimate: { requestedSampleCount: 3, availableSampleCount: 3, amount: -123.45, unavailableReason: null } }),
    async () => { await userEvent.click(screen.getByRole('radio', { name: 'As entered' })); },
);

// ---- Investment: fire mode --------------------------------------------------------------------

const buyOf = (amount: string): InvestmentTxnDraft => ({
    brokerageAccountId: BROKERAGE, postedAt: '2026-12-24', transactedAt: '', action: 'buy', payee: 'Payee 1',
    memo: '', checkNumber: '', securityId: SECURITY, shares: 1, price: Number(amount), amount: Number(amount),
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
});

function investmentCreated(amount: string): Scenario {
    return {
        props: { fromInvestmentTransaction: { sourceAccountId: BROKERAGE, draft: buyOf(amount) } },
        method: 'POST', route: CREATE_INVESTMENT,
        drive: async () => { await typeInto('Memo', 'new note'); },
    };
}

/** The brokerage's holdings account, where a buy's shares are held. */
const HOLDINGS = '00000000-0000-0000-0000-000000000301';

/**
 * A stored investment buy of the position's shares at its per-share cost, the basis (written out per
 * currency) on both legs, its note on the brokerage's line.
 */
function investmentSeries(position: BoundaryPosition, basis: string): ReminderDetail {
    const amount = basis;
    const leg = (over: Partial<ReminderLegDto> & { legId: string; accountId: string; accountName: string }): ReminderLegDto => ({
        postingIndex: 0, amount: 0, legMemo: null, legTags: [], securityId: null, securityTicker: null,
        quantity: null, unitPrice: null, postingRole: 'security', ...over,
    });
    return bankSeries({
        kind: 'investment', action: 'buy', sourceAccountId: BROKERAGE, payee: 'Payee 1', memo: null,
        legs: [
            leg({ legId: 'leg-1a', accountId: BROKERAGE, accountName: 'Brokerage A', amount: -Number(amount), legMemo: 'stored note' }),
            leg({
                legId: 'leg-1b', accountId: HOLDINGS, accountName: 'Brokerage A holdings', amount: Number(amount),
                securityId: SECURITY, securityTicker: 'FNDA',
                quantity: Number(position.quantity), unitPrice: Number(position.buyPrice),
            }),
        ],
    });
}

/** A stored investment series whose note is retyped: the embedded editor's edit, sent to the investment route. */
function investmentEdited(position: BoundaryPosition, basis: string): Scenario {
    return {
        props: { reminderId: SERIES_ID },
        serve: () => { stubbed().on('GET', SERIES, investmentSeries(position, basis)); },
        method: 'PATCH', route: SERIES_INVESTMENT,
        drive: async () => { await typeInto('Memo', 'new note'); },
    };
}

// ---- What each layout sends -------------------------------------------------------------------

type PostedBank = CreateReminderRequest;
type Patched = EditReminderRequest;

describe.each(LAYOUTS)('the %s series editor sends', (layout) => {
    it.each(NAMED)('%s position in %s, an expense typed over a seeded one: the figure as a debit, the default schedule', async (_n, currency, amount) => {
        const body = await send(layout, currency, typedExpense(amount)) as PostedBank;

        expect(body.postings).toHaveLength(1);
        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: GROCERIES, amount: -Number(amount) });
        expect(body.sourceAccountId).toBe(CHECKING);
        expect(body.payee).toBe('Payee 1');
        expect(body).toMatchObject({
            rrule: 'FREQ=MONTHLY;BYMONTHDAY=24', startDate: '2026-12-24', endDate: null,
            autoCommitDaysBefore: null, estimateSampleCount: null,
        });
        expect(body).not.toHaveProperty('version');
    });

    it.each(NAMED)('%s position in %s, an income typed over a seeded one: the figure as a credit', async (_n, currency, amount) => {
        const body = await send(layout, currency, typedIncome(amount)) as PostedBank;

        expect(body.postings[0]).toMatchObject({ amount: Number(amount) });
    });

    it.each([
        ['USD', '12.345', -12.35], ['JPY', '1234.5', -1235], ['KWD', '1.2345', -1.235],
    ] as const)('a figure typed finer than %s\'s places (%s) is rounded once, at them: %s', async (currency, typed, saved) => {
        const body = await send(layout, currency, typedExpense(typed)) as PostedBank;

        expect(body.postings[0]!.amount).toBe(saved);
    });

    it.each(NAMED)('%s position in %s, an edit of the figure: the stored line restated at the typed figure, with the version', async (_n, currency, amount) => {
        const body = await send(layout, currency, editedAmount(amount)) as Patched;

        expect(body.version).toBe(4);
        expect(body.postings?.items).toHaveLength(1);
        expect(body.postings?.items[0]).toMatchObject({ counterpartyAccountId: GROCERIES, amount: -Number(amount) });
    });

    it.each(NAMED)('%s position in %s, an investment buy created: the figure as typed in the template', async (_n, currency, amount) => {
        const body = await send(layout, currency, investmentCreated(amount)) as CreateInvestmentReminderRequest;

        expect(body.transaction).toMatchObject({ brokerageAccountId: BROKERAGE, action: 'buy', memo: 'new note' });
        expect(Math.abs(body.transaction.amount ?? 0)).toBe(Number(amount));
        expect(body).toMatchObject({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=24', startDate: '2026-12-24', endDate: null });
    });

    it.each(POSITIONED)('%s position in %s, an investment buy edited: the stored figures restated in the template, with the version', async (_n, currency, basis, position) => {
        const body = await send(layout, currency, investmentEdited(position, basis)) as EditInvestmentReminderRequest;

        expect(body.version).toBe(4);
        // The stored shares and per-share cost are restated as stored, unrounded; the retyped note is the only change.
        expect(body.transaction).toMatchObject({
            brokerageAccountId: BROKERAGE, action: 'buy', securityId: SECURITY, payee: 'Payee 1',
            memo: 'new note',
        });
        expect(body.transaction?.shares).toBe(Number(position.quantity));
        expect(body.transaction?.amount).toBe(Number(basis));
        expect(body.transaction?.price).toBe(Number(position.buyPrice));
        expect(body).toMatchObject({
            rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', startDate: '2026-01-01', clearEndDate: true, endDate: null,
            clearAutoCommit: true, autoCommitDaysBefore: null,
        });
    });

    it('a split of twenty-five lines of -0.1, whose float sum is inexact: every line as it was, none rounded or dropped', async () => {
        const body = await send(layout, 'USD', splitCreated(25, -0.1)) as PostedBank;

        expect(body.postings).toHaveLength(25);
        expect(body.postings.every((p) => p.amount === -0.1)).toBe(true);
        // A split is not estimated: the series asks for no sample count.
        expect(body.estimateSampleCount).toBeNull();
    });

    it('a transfer between currencies created: both figures, the second opposite to the first, at the derived rate', async () => {
        const body = await send(layout, 'USD', transferCreated('100')) as PostedBank;

        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: SAVINGS_EUR, amount: -100, counterpartyAmount: 90 });
    });

    it('a weekly schedule on two days: the weekly rule, with both days', async () => {
        const body = await send(layout, 'USD', weekly) as PostedBank;

        expect(body.rrule).toMatch(/^FREQ=WEEKLY;/);
        expect(body.rrule).toContain('MO');
        expect(body.rrule).toContain('FR');
    });

    it('a monthly day of the 15th: the rule on that day', async () => {
        const body = await send(layout, 'USD', monthlyOnThe15th) as PostedBank;

        expect(body.rrule).toBe('FREQ=MONTHLY;BYMONTHDAY=15');
    });

    it('an end date: sent as typed', async () => {
        const body = await send(layout, 'USD', endsOn) as PostedBank;

        expect(body.endDate).toBe('2027-06-30');
    });

    it('auto-post five days before: the days sent', async () => {
        const body = await send(layout, 'USD', autoPosts) as PostedBank;

        expect(body.autoCommitDaysBefore).toBe(5);
    });

    it('an estimate of the last six: the count sent', async () => {
        const body = await send(layout, 'USD', estimated) as PostedBank;

        expect(body.estimateSampleCount).toBe(6);
    });

    it('an edit that ends the series on none: the end cleared, not left as it was', async () => {
        const body = await send(layout, 'USD', endedNever) as Patched;

        expect(body).toMatchObject({ version: 4, clearEndDate: true, endDate: null });
    });

    it('an edit of the day: the rule, the version, the end and auto-post cleared as they were, the line restated as stored', async () => {
        const body = await send(layout, 'USD', rescheduled) as Patched;

        expect(body).toMatchObject({
            version: 4, rrule: 'FREQ=MONTHLY;BYMONTHDAY=15', startDate: '2026-01-01',
            clearEndDate: true, clearAutoCommit: true, clearEstimate: true,
        });
        expect(body.postings?.items[0]).toMatchObject({ legId: 'leg-1a', counterpartyAccountId: GROCERIES, amount: -123.45 });
    });

    it('an edit of a split: every stored line restated', async () => {
        const body = await send(layout, 'USD', splitRescheduled) as Patched;

        expect(body.postings?.items.map((p) => p.amount)).toEqual([-30, -20]);
    });

    it('an edit of a transfer between currencies: the stored pair as stored, never refilled', async () => {
        const body = await send(layout, 'USD', transferRescheduled) as Patched;

        expect(body.postings?.items[0]).toMatchObject({ counterpartyAccountId: SAVINGS_EUR, amount: -100, counterpartyAmount: 91.23 });
    });

    it('estimation turned off on an estimated series: the explicit clear, not "unchanged"', async () => {
        const body = await send(layout, 'USD', estimateTurnedOff) as Patched;

        expect(body).toMatchObject({ clearEstimate: true, estimateSampleCount: null });
    });
});

describe('the two layouts send the same body, whole', () => {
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

    it.each(NAMED)('%s position in %s: an edit of the figure', async (_n, currency, amount) => {
        const { desktop, phone } = await both(currency, () => editedAmount(amount));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: an investment buy', async (_n, currency, amount) => {
        const { desktop, phone } = await both(currency, () => investmentCreated(amount));

        expect(phone).toEqual(desktop);
    });

    it.each(POSITIONED)('%s position in %s: an investment buy edited', async (_n, currency, basis, position) => {
        const { desktop, phone } = await both(currency, () => investmentEdited(position, basis));

        expect(phone).toEqual(desktop);
    });

    it.each([['USD', '12.345'], ['JPY', '1234.5'], ['KWD', '1.2345']] as const)(
        'a figure typed finer than %s\'s places (%s)', async (currency, typed) => {
            const { desktop, phone } = await both(currency, () => typedExpense(typed));

            expect(phone).toEqual(desktop);
        });

    it('a split of twenty-five lines whose float sum is inexact', async () => {
        const { desktop, phone } = await both('USD', () => splitCreated(25, -0.1));

        expect(phone).toEqual(desktop);
    });

    it('a transfer between currencies', async () => {
        const { desktop, phone } = await both('USD', () => transferCreated('100'));

        expect(phone).toEqual(desktop);
    });

    it.each([
        ['weekly', weekly], ['monthly day', monthlyOnThe15th], ['end date', endsOn], ['auto-post', autoPosts],
        ['estimate', estimated],
    ] as const)('a create with a %s schedule', async (_name, scenario) => {
        const { desktop, phone } = await both('USD', () => scenario);

        expect(phone).toEqual(desktop);
    });

    it.each([
        ['an end cleared', endedNever], ['a day moved', rescheduled], ['a split', splitRescheduled],
        ['a transfer', transferRescheduled], ['an estimate turned off', estimateTurnedOff],
    ] as const)('an edit: %s', async (_name, scenario) => {
        const { desktop, phone } = await both('USD', () => scenario);

        expect(phone).toEqual(desktop);
    });
});
