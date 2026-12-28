import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference } from '@/lib/layoutMode';

import { LandingPage } from '../LandingPage';
import { HubPhone } from './HubPhone';
import { LEDGER_A, LEDGER_C, ledger, renderHub, serveHub } from './hubTestKit';

/**
 * The phone's Create a ledger sheet and the desktop's dialog send one request (ADR-0135, the hub):
 * both run over `useCreateLedger`, and this holds the wire to it, mocked at `fetch`. Creating a ledger
 * writes no money: the body carries a name, the categories switch and a currency code, and nothing else.
 * Every name is synthetic.
 */

afterEach(() => {
    cleanup();
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    vi.unstubAllGlobals();
});

interface Plan {
    /** What is typed into Name, spaces and all. */
    typed: string;
    currency: string;
    seed: boolean;
}

type Drawing = 'desktop' | 'phone';

/** Fills the form as a person does on the given drawing and returns the one POST it sent. */
async function createOn(drawing: Drawing, plan: Plan): Promise<{ post: StubbedCall; path: string }> {
    const stub = serveHub({ ledgers: [ledger(LEDGER_A, 'Ledger A')] });
    const { router } = renderHub(drawing === 'phone' ? HubPhone : LandingPage);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'New ledger' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Create a ledger' }));
    await user.type(dialog.getByLabelText('Name'), plan.typed);

    if (drawing === 'desktop') {
        await user.selectOptions(dialog.getByLabelText('Reporting currency'), plan.currency);
    } else {
        await user.click(dialog.getByRole('button', { name: /^Reporting currency/ }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Currency' }))
            .getByRole('button', { name: new RegExp(`^${plan.currency}`) }));
    }
    const box = dialog.getByRole('checkbox', { name: 'Start with default categories' });
    if ((box as HTMLInputElement).checked !== plan.seed) await user.click(box);
    await user.click(dialog.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('at /ledgers/$ledgerId')).toBeInTheDocument();
    const posts = stub.callsTo('POST', /^\/api\/ledgers$/);
    expect(posts).toHaveLength(1);
    return { post: posts[0]!, path: router.state.location.pathname };
}

const headerEntries = (call: StubbedCall) => [...call.headers.entries()].sort(([a], [b]) => a.localeCompare(b));

describe.each(Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[])('a ledger in %s', (currency) => {
    for (const seed of [true, false]) {
        it(`sends the same request from the sheet and the dialog, categories ${seed ? 'on' : 'off'}`, async () => {
            const plan: Plan = { typed: '  Ledger C  ', currency, seed };

            const desktop = await createOn('desktop', plan);
            cleanup();
            const phone = await createOn('phone', plan);

            expect(phone.post.method).toBe('POST');
            expect(phone.post.path).toBe(desktop.post.path);
            expect(phone.post.search.toString()).toBe(desktop.post.search.toString());
            expect(headerEntries(phone.post)).toEqual(headerEntries(desktop.post));
            expect(phone.post.body).toEqual(desktop.post.body);
            // A name, the switch and a currency code: no amount, no balance, no other field.
            expect(phone.post.body).toEqual({ name: 'Ledger C', seedDefaultCategories: seed, currencyCode: currency });
        });
    }
});

describe('after the create', () => {
    it('opens the new ledger, as the dialog does', async () => {
        const plan: Plan = { typed: 'Ledger C', currency: 'USD', seed: true };

        const desktop = await createOn('desktop', plan);
        cleanup();
        const phone = await createOn('phone', plan);

        expect(phone.path).toBe(desktop.path);
        expect(phone.path).toBe(`/ledgers/${LEDGER_C}`);
    });
});
