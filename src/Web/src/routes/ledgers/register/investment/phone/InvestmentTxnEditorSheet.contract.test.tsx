import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { CreateInvestmentTransactionRequest, PatchInvestmentTransactionRequest } from '@/lib/types';

import type { InvestmentTxnEditorMode } from '../../../investment-edit/hooks/useInvestmentTxnEditor';
import {
    CREATE, HEADER_ID, PATCH, SECURITY_ID, draftOf, editorConflictFixture, installEditorHarness, mountEditor,
    stubbed, type Shell,
} from './editorSheetFixtures';

/**
 * The desktop's row editor and the phone's sheet draw one hook, so what they send is one
 * thing. Each case below is run on both screens, through that screen's own fields, and the
 * request each sends is held to the same written-out figures; a last block runs both for each
 * case and asks that the two bodies are equal whole, so a field one of them adds, drops or
 * words differently fails here. Mocked at `fetch`; the figures run over the boundary matrix
 * (a position in a 0-, 2- and 3-place currency). Every name and figure is synthetic.
 */

installEditorHarness();

const SHELLS: readonly Shell[] = ['desktop', 'phone'];

// Each position's amount at the currency's places (shares x price, half away from zero),
// and the share count worked out from that amount and the price, written out rather than
// computed by the arithmetic under test.
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, string, string]> = [
    [TYPICAL, 'JPY', '1800', '10'],
    [TYPICAL, 'USD', '1800', '10'],
    [TYPICAL, 'KWD', '1800', '10'],
    [LARGE_FRACTIONAL, 'JPY', '1000000', '123456.790123'],
    [LARGE_FRACTIONAL, 'USD', '999999.99', '123456.788889'],
    [LARGE_FRACTIONAL, 'KWD', '999999.991', '123456.789012'],
];
const NAMED = CASES.map(([p, c, amount, shares]) => [p.name, c, p, amount, shares] as const);

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

async function typeInto(name: string, text: string) {
    const input = field(name);
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

interface Scenario {
    mode: InvestmentTxnEditorMode;
    /** Answers what the scenario reads, before either screen is mounted. */
    serve?: () => void;
    /** Drives the screen's fields, as a person would. */
    drive?: (shell: Shell) => Promise<void>;
    button: 'Save' | 'Accept' | 'Fold into selected →';
    method: 'POST' | 'PATCH';
    /** The request the press sends, where it is not the create or the patch (the merge). */
    route?: RegExp;
}

/** Mounts the screen, drives it, presses the primary button, and returns the body it sent. */
async function send(shell: Shell, currency: ShapeCurrency, scenario: Scenario): Promise<unknown> {
    const route = scenario.route ?? (scenario.method === 'POST' ? CREATE : PATCH);
    const sent = stubbed().callsTo(scenario.method, route).length;
    scenario.serve?.();
    mountEditor(shell, currency, { mode: scenario.mode });
    const seeded = scenario.mode.initialDraft?.securityId;
    if (seeded) {
        // The security the draft names is on screen once the list has loaded.
        await waitFor(() => {
            const shown = document.body.textContent?.includes('FNDA')
                || Array.from(document.querySelectorAll('input')).some((i) => i.value.includes('FNDA'));
            expect(shown).toBe(true);
        });
    }
    await scenario.drive?.(shell);
    const button = screen.getByRole('button', { name: scenario.button });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(stubbed().callsTo(scenario.method, route)).toHaveLength(sent + 1));
    return stubbed().callsTo(scenario.method, route)[sent]!.body;
}

const created = () => ({ kind: 'new' as const, onCreated: vi.fn() });
const edited = (over: { needsReview?: boolean } = {}) => ({
    kind: 'edit' as const, conflict: editorConflictFixture, headerId: HEADER_ID, onSaved: vi.fn(), ...over,
});

/** A purchase's shares then price typed: the amount is worked out. */
function purchaseByShares(position: BoundaryPosition): Scenario {
    return {
        mode: { ...created(), initialDraft: draftOf('buy') },
        button: 'Save', method: 'POST',
        drive: async () => {
            await typeInto('Shares', position.quantity);
            await typeInto('Price', position.buyPrice);
        },
    };
}

/** A sale's amount then price typed, shares left empty: the count is worked out, negative. */
function saleByAmount(position: BoundaryPosition, amount: string): Scenario {
    return {
        mode: { ...created(), initialDraft: draftOf('sell') },
        button: 'Save', method: 'POST',
        drive: async () => {
            await typeInto('Amount', amount);
            await typeInto('Price', position.buyPrice);
        },
    };
}

/**
 * A sale's shares then price typed, amount left to be worked out. The count is a magnitude
 * under the phone's negative key (a sale's default) and carries the minus on the desktop.
 */
function saleByShares(position: BoundaryPosition): Scenario {
    return {
        mode: { ...created(), initialDraft: draftOf('sell') },
        button: 'Save', method: 'POST',
        drive: async (shell) => {
            await typeInto('Shares', shell === 'phone' ? position.quantity : `-${position.quantity}`);
            await typeInto('Price', position.buyPrice);
        },
    };
}

/** An expense typed from empty as a negative figure: the desktop types the minus, the phone flips its key. */
function expenseMisc(amount: string): Scenario {
    return {
        mode: { ...created(), initialDraft: draftOf('misc', { securityId: null, categoryAccountId: 'cat-1' }) },
        button: 'Save', method: 'POST',
        drive: async (shell) => {
            if (shell === 'phone') {
                await userEvent.click(screen.getByRole('button', { name: 'Amount sign: positive' }));
                await typeInto('Amount', amount);
            } else {
                await typeInto('Amount', `-${amount}`);
            }
        },
    };
}

function purchaseSeed(position: BoundaryPosition, amount: string) {
    return draftOf('buy', {
        shares: Number(position.quantity), price: Number(position.buyPrice), amount: Number(amount),
    });
}

function editedNote(position: BoundaryPosition, amount: string): Scenario {
    return {
        mode: { ...edited(), initialDraft: purchaseSeed(position, amount) },
        button: 'Save', method: 'PATCH',
        drive: async () => { await typeInto('Memo', 'new note'); },
    };
}

function accepted(position: BoundaryPosition, amount: string): Scenario {
    return {
        mode: {
            ...edited({ needsReview: true }),
            providerSecurityHint: { providerKey: 'feed-a', providerSecurityId: 'FNDA' },
            initialDraft: purchaseSeed(position, amount),
        },
        button: 'Accept', method: 'PATCH',
    };
}

/** A Duplicate: the copy of a row's draft opens as a new transaction and is saved unchanged. */
function duplicated(position: BoundaryPosition, amount: string): Scenario {
    return {
        mode: { ...created(), initialDraft: purchaseSeed(position, amount) },
        button: 'Save', method: 'POST',
    };
}

const MERGE = /\/investment-transactions\/[^/]+\/merge$/;
const CANDIDATE_ID = '00000000-0000-0000-0000-000000000bbb';
const CANDIDATE_VERSION = 4;

/** A fresh row folded into a settled candidate it is armed against: the merge alone is sent. */
function folded(): Scenario {
    return {
        mode: { ...edited({ needsReview: true }), initialDraft: draftOf('buy', { securityId: null }) },
        button: 'Fold into selected →', method: 'POST', route: MERGE,
        serve: () => {
            stubbed()
                .on('GET', /\/investment-transactions\/[^/]+\/merge-candidates$/, [{
                    headerId: CANDIDATE_ID, version: CANDIDATE_VERSION, postedAt: '2026-05-01T00:00:00Z', dayDelta: -2,
                    action: 'buy', derivedAction: null, securityTicker: 'FNDA', shares: 10, unitPrice: 180, amount: -1800,
                    payee: 'Fund A purchase', counterpartyAccountId: null, counterpartyAccountName: null, origin: 'manual',
                }])
                .on('POST', MERGE, { entries: [] });
        },
        drive: async () => {
            await userEvent.click(await screen.findByRole('button', { name: /Fund A purchase/ }));
        },
    };
}

describe.each(SHELLS)('the %s editor sends', (shell) => {
    it.each(NAMED)('%s position in %s, a duplicate: a new transaction with the copied figures and no version', async (_n, currency, position, amount) => {
        const body = await send(shell, currency, duplicated(position, amount)) as CreateInvestmentTransactionRequest;

        expect(body).toMatchObject({
            action: 'buy', securityId: SECURITY_ID, shares: Number(position.quantity),
            price: Number(position.buyPrice), amount: Number(amount),
        });
        expect(body).not.toHaveProperty('version');
        expect(body).not.toHaveProperty('approve');
    });

    it('a merge: the survivor and both versions, alone', async () => {
        const body = await send(shell, 'USD', folded());

        expect(body).toEqual({ fromHeaderId: CANDIDATE_ID, fromVersion: CANDIDATE_VERSION, version: 1 });
        expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(0);
    });

    it.each(NAMED)('%s position in %s, a purchase from shares and price: the amount worked out', async (_n, currency, position, amount) => {
        const body = await send(shell, currency, purchaseByShares(position)) as CreateInvestmentTransactionRequest;

        expect(body).toMatchObject({
            action: 'buy', securityId: SECURITY_ID, shares: Number(position.quantity),
            price: Number(position.buyPrice), amount: Number(amount),
        });
    });

    it.each(NAMED)('%s position in %s, a sale from amount and price: the count worked out, negative', async (_n, currency, position, amount, shares) => {
        const body = await send(shell, currency, saleByAmount(position, amount)) as CreateInvestmentTransactionRequest;

        expect(body).toMatchObject({
            action: 'sell', securityId: SECURITY_ID, shares: -Number(shares), price: Number(position.buyPrice),
            amount: Number(amount), sharesDerived: true,
        });
    });

    it.each(NAMED)('%s position in %s, a sale from shares and price: the count negative, the amount worked out', async (_n, currency, position, amount) => {
        const body = await send(shell, currency, saleByShares(position)) as CreateInvestmentTransactionRequest;

        expect(body).toMatchObject({
            action: 'sell', securityId: SECURITY_ID, shares: -Number(position.quantity),
            price: Number(position.buyPrice), amount: Number(amount),
        });
    });

    it.each(NAMED)('%s position in %s, an expense typed as a negative amount', async (_n, currency, _position, amount) => {
        const body = await send(shell, currency, expenseMisc(amount)) as CreateInvestmentTransactionRequest;

        expect(body).toMatchObject({ action: 'misc', amount: -Number(amount), categoryAccountId: 'cat-1' });
    });

    it.each(NAMED)('%s position in %s, an edit: the figures as stored and the note that changed', async (_n, currency, position, amount) => {
        const body = await send(shell, currency, editedNote(position, amount)) as PatchInvestmentTransactionRequest;

        expect(body).toMatchObject({
            action: 'buy', securityId: SECURITY_ID, shares: Number(position.quantity),
            price: Number(position.buyPrice), amount: Number(amount), memo: 'new note', version: 1,
        });
        expect(body).not.toHaveProperty('approve');
    });

    it.each(NAMED)('%s position in %s, an Accept: the figures as stored, with the approval and the provider hint', async (_n, currency, position, amount) => {
        const body = await send(shell, currency, accepted(position, amount)) as PatchInvestmentTransactionRequest;

        expect(body).toMatchObject({
            action: 'buy', securityId: SECURITY_ID, shares: Number(position.quantity),
            price: Number(position.buyPrice), amount: Number(amount), approve: true,
            providerSecurityHint: { providerKey: 'feed-a', providerSecurityId: 'FNDA' }, version: 1,
        });
    });
});

describe('the two screens send the same body, whole', () => {
    async function both(currency: ShapeCurrency, scenario: () => Scenario) {
        const desktop = await send('desktop', currency, scenario());
        cleanup();
        const phone = await send('phone', currency, scenario());
        return { desktop, phone };
    }

    it.each(NAMED)('%s position in %s: a purchase created from shares and price', async (_n, currency, position) => {
        const { desktop, phone } = await both(currency, () => purchaseByShares(position));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: a sale created from amount and price', async (_n, currency, position, amount) => {
        const { desktop, phone } = await both(currency, () => saleByAmount(position, amount));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: a sale created from shares and price', async (_n, currency, position) => {
        const { desktop, phone } = await both(currency, () => saleByShares(position));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: an expense created from a signed amount', async (_n, currency, _position, amount) => {
        const { desktop, phone } = await both(currency, () => expenseMisc(amount));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: an edit', async (_n, currency, position, amount) => {
        const { desktop, phone } = await both(currency, () => editedNote(position, amount));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: an Accept', async (_n, currency, position, amount) => {
        const { desktop, phone } = await both(currency, () => accepted(position, amount));

        expect(phone).toEqual(desktop);
    });

    it.each(NAMED)('%s position in %s: a duplicate', async (_n, currency, position, amount) => {
        const { desktop, phone } = await both(currency, () => duplicated(position, amount));

        expect(phone).toEqual(desktop);
    });

    it('a merge into a candidate', async () => {
        const { desktop, phone } = await both('USD', folded);

        expect(phone).toEqual(desktop);
    });
});
