import { describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { POSITIONS } from '@/lib/boundaryTestFixtures';
import { formatCurrency } from '@/lib/money';
import type { BudgetCategoryRow } from '@/lib/types';

import { installBudgetHarness, monthOf, renderBudget, row, serve, stored, TARGETS, targetOf, type Layout } from './budgetPhoneTestKit';

// The phone writes what the desktop writes (ADR-0135 D4): the same body, the same version, the same
// header and the same query for the same figure, over the boundary magnitudes (standards 5.2.1) and
// the currencies whose scale differs, so a rounding or a unit slip on one layout cannot hide. Each
// scenario is performed on both layouts and the two requests compared, and the figure is also
// asserted against a hand-worked value. Every name and figure is synthetic.

installBudgetHarness();

const MONTH = '2026-12';

interface Sent {
    method: string;
    body: unknown;
    ifMatch: string | null;
    month: string | null;
}

interface Scenario {
    currency: string;
    row: BudgetCategoryRow;
    /** What a person does after the row's editor is open: the text to type, or a Clear. */
    act: { kind: 'set'; text: string } | { kind: 'clear' };
}

const FIELD = 'Target for Category A';

/** Opens the row's editor the way each layout does. */
async function openEditor(user: ReturnType<typeof userEvent.setup>, layout: Layout, sc: Scenario): Promise<HTMLElement | null> {
    if (layout === 'phone') {
        await user.click(await screen.findByRole('button', { name: 'Category A' }));
        return screen.findByRole('dialog', { name: 'Category A' });
    }
    const opener = sc.row.target === null
        ? await screen.findByTitle('Set a target')
        : await screen.findByRole('button', { name: formatCurrency(sc.row.target, sc.currency) });
    await user.click(opener);
    return null;
}

/** Performs a scenario on one layout and returns every write it sent. */
async function perform(layout: Layout, sc: Scenario, over: { conflictThenKeep?: boolean } = {}): Promise<Sent[]> {
    const stub = serve({
        reportingCurrency: sc.currency,
        month: monthOf([sc.row], { currencyCode: sc.currency }),
    });
    stub.on('PUT', TARGETS, () => undefined);
    stub.on('DELETE', targetOf('cat-a'), () => undefined);
    if (over.conflictThenKeep === true) {
        stub.on('PUT', TARGETS, problem(409, 'This target was changed by someone else.', 'budget-targets-version-conflict', {
            entity: 'budget-targets', entityId: 'cat-a', currentVersion: 5, month: MONTH,
            current: { categoryId: 'cat-a', month: MONTH, amount: 1, currencyCode: sc.currency, version: 5 },
        }));
    }
    const user = userEvent.setup();
    renderBudget(layout);
    const sheet = await openEditor(user, layout, sc);
    const scope = sheet ?? document.body;

    if (sc.act.kind === 'clear') {
        if (layout === 'phone') {
            await user.click(within(scope).getByRole('button', { name: 'Clear target' }));
        } else {
            await user.clear(screen.getByRole('spinbutton', { name: FIELD }));
            await user.keyboard('{Enter}');
        }
    } else {
        const input = within(scope).getByRole('spinbutton', { name: FIELD });
        await user.clear(input);
        await user.type(input, layout === 'phone' ? sc.act.text : `${sc.act.text}{Enter}`);
        if (layout === 'phone') await user.click(within(scope).getByRole('button', { name: 'Save target' }));
    }

    if (over.conflictThenKeep === true) {
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/i });
        stub.on('PUT', TARGETS, () => undefined);
        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));
        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(2));
    } else {
        await waitFor(() => expect(
            stub.callsTo('PUT', TARGETS).length + stub.callsTo('DELETE', targetOf('cat-a')).length,
        ).toBe(1));
    }

    const sent = [
        ...stub.callsTo('PUT', TARGETS).map((c) => ({
            method: 'PUT', body: c.body, ifMatch: c.headers.get('If-Match'), month: c.search.get('month'),
        })),
        ...stub.callsTo('DELETE', targetOf('cat-a')).map((c) => ({
            method: 'DELETE', body: null, ifMatch: c.headers.get('If-Match'), month: c.search.get('month'),
        })),
    ];
    cleanup();
    return sent;
}

/** Both layouts, same scenario, equal requests; returns them for a figure assertion. */
async function bothAgree(sc: Scenario, over: { conflictThenKeep?: boolean } = {}): Promise<Sent[]> {
    const desktop = await perform('desktop', sc, over);
    const phone = await perform('phone', sc, over);
    expect(phone).toEqual(desktop);
    return phone;
}

const unset = () => row('cat-a', 'Category A');
const typed = (currency: string, version = 3) => stored('cat-a', 'Category A', 300, version, { targetCurrencyCode: currency });

describe('a figure typed into a category with no cell', () => {
    // The amount each text comes to at each currency's scale, worked by hand: half away from zero.
    const WORKED: ReadonlyArray<readonly [currency: string, text: string, amount: number]> = [
        ['USD', '12.345', 12.35],
        ['USD', '1.005', 1.01],
        ['JPY', '1234.5', 1235],
        ['KWD', '1.2345', 1.235],
        ...POSITIONS.flatMap((p) => {
            const rounded: Record<string, number> = p.quantity === '10'
                ? { JPY: 10, USD: 10, KWD: 10 }
                : { JPY: 123457, USD: 123456.79, KWD: 123456.789 };
            return (['JPY', 'USD', 'KWD'] as const).map((c) => [c, p.quantity, rounded[c]!] as const);
        }),
    ];

    it.each(WORKED)('%s %s is sent as %s, at version 0, the same on both layouts', async (currency, text, amount) => {
        const sent = await bothAgree({ currency, row: unset(), act: { kind: 'set', text } });

        expect(sent).toEqual([{
            method: 'PUT', body: { categoryId: 'cat-a', month: MONTH, amount, version: 0 }, ifMatch: null, month: null,
        }]);
    });
});

describe('a figure typed over a stored target', () => {
    it.each(['USD', 'JPY', 'KWD'])('%s names the opened version, the same on both layouts', async (currency) => {
        const sent = await bothAgree({ currency, row: typed(currency), act: { kind: 'set', text: '350' } });

        expect(sent).toEqual([{
            method: 'PUT', body: { categoryId: 'cat-a', month: MONTH, amount: 350, version: 3 }, ifMatch: null, month: null,
        }]);
    });

    it('a target stored in another currency is replaced in the reporting one, at its version', async () => {
        const sent = await bothAgree({ currency: 'USD', row: typed('EUR', 4), act: { kind: 'set', text: '350' } });

        expect(sent).toEqual([{
            method: 'PUT', body: { categoryId: 'cat-a', month: MONTH, amount: 350, version: 4 }, ifMatch: null, month: null,
        }]);
    });
});

describe('a clear', () => {
    it.each(['USD', 'JPY', 'KWD'])('%s sends the version in If-Match and the month in the query, on both layouts', async (currency) => {
        const sent = await bothAgree({ currency, row: typed(currency), act: { kind: 'clear' } });

        expect(sent).toEqual([{ method: 'DELETE', body: null, ifMatch: '"3"', month: MONTH }]);
    });
});

describe('Keep mine after a conflict', () => {
    it('resends the same figure at the current version, the same on both layouts', async () => {
        const sent = await bothAgree(
            { currency: 'USD', row: typed('USD'), act: { kind: 'set', text: '350' } },
            { conflictThenKeep: true },
        );

        expect(sent.map((s) => s.body)).toEqual([
            { categoryId: 'cat-a', month: MONTH, amount: 350, version: 3 },
            { categoryId: 'cat-a', month: MONTH, amount: 350, version: 5 },
        ]);
    });
});
