import { describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import {
    bench, currentStub, installSettingsHarness, renderSection, serveSettings, writes, type Layout, type Served,
} from './settingsPhoneFixtures';

/**
 * The Quotes flows' write contract, mocked at `fetch` (ADR-0135 D1): every flow is run on the desktop's
 * panel and on the phone's section over the same stub, and the requests each sent (method, URL and body)
 * are held equal. The phone reads the desktop's own hooks, so this is the proof that the provider list is
 * saved whole, and a benchmark added and removed, one way whichever layout draws it.
 *
 * No money is written here: a provider switch carries a list of keys, a benchmark a symbol. So the
 * boundary matrix does not apply, and what is held is body equality plus the rules a body carries: every
 * switch sends the WHOLE list built from the last one read, a symbol is trimmed and upper-cased, and a
 * viewer's switch is written too. The one difference between the layouts is the phone's own: the symbol
 * field asks the keyboard for capitals. Every name and symbol is synthetic.
 */

installSettingsHarness();

type User = ReturnType<typeof userEvent.setup>;

const THREE = [bench('b1', 'SWF', { position: 1 }), bench('b2', 'SBF', { position: 2 }), bench('b3', 'SNE', { position: 3 })];

const add = async (user: User, text: string) => {
    await user.type(screen.getByLabelText('Add a benchmark'), text);
    await user.click(screen.getByRole('button', { name: 'Add' }));
};

interface Flow {
    name: string;
    served?: Served;
    /** How many writes it sends. */
    sends: number;
    prepare?: (stub: FetchStub) => void;
    run: (user: User, layout: Layout) => Promise<void>;
}

const FLOWS: Flow[] = [
    {
        name: 'switch Yahoo Finance off: the list without it',
        served: { enabled: ['yahoo', 'frankfurter'] },
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('checkbox', { name: 'Enable Yahoo Finance' }));
        },
    },
    {
        name: 'switch Frankfurter on beside Yahoo, keeping Yahoo',
        served: { enabled: ['yahoo'] },
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('checkbox', { name: 'Enable Frankfurter exchange rates' }));
        },
    },
    {
        name: 'switch the first provider on from none',
        served: { enabled: [] },
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('checkbox', { name: 'Enable Yahoo Finance' }));
        },
    },
    {
        name: 'a viewer\'s switch is written too',
        served: { role: 'viewer', enabled: [] },
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('checkbox', { name: 'Enable Frankfurter exchange rates' }));
        },
    },
    {
        name: 'switch the daily refresh on',
        served: { role: 'editor' },
        sends: 1,
        run: async (user) => {
            await user.click(await screen.findByRole('checkbox', { name: 'Refresh prices and exchange rates automatically each day' }));
        },
    },
    {
        name: 'add a benchmark typed in lower case',
        sends: 1,
        run: async (user) => { await add(user, 'vt'); },
    },
    {
        name: 'add a benchmark typed with spaces around it',
        sends: 1,
        run: async (user) => { await add(user, '  swf.to  '); },
    },
    {
        name: 'add a benchmark the server refuses: one request and one refusal',
        sends: 1,
        prepare: (stub) => { stub.on('POST', /\/benchmarks$/, problem(422, 'Not found.', 'ticker-not-resolved')); },
        run: async (user) => {
            await add(user, 'zzz');
            expect(await screen.findByRole('alert')).toHaveTextContent('Yahoo Finance found nothing for ZZZ.');
        },
    },
    {
        name: 'a fourth benchmark is not offered: nothing is sent',
        served: { benchmarks: THREE },
        sends: 0,
        run: async () => {
            expect(screen.getByLabelText('Add a benchmark')).toBeDisabled();
            expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
        },
    },
    {
        name: 'with Yahoo Finance off an add is not offered: nothing is sent',
        served: { enabled: [] },
        sends: 0,
        run: async () => {
            expect(screen.getByLabelText('Add a benchmark')).toBeDisabled();
            expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
        },
    },
    {
        name: 'remove a benchmark',
        served: { benchmarks: [THREE[0]!, THREE[1]!] },
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Remove SBF' }));
            const dialog = await screen.findByRole('dialog', { name: /^Remove “/ });
            await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
            await waitFor(() => expect(currentStub().callsTo('DELETE', /\/benchmarks\//)).toHaveLength(1));
        },
    },
    {
        name: 'cancel a remove',
        served: { benchmarks: [THREE[0]!] },
        sends: 0,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Remove SWF' }));
            const dialog = await screen.findByRole('dialog', { name: /^Remove “/ });
            await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        },
    },
];

/** Every write a flow sent, on one layout. */
async function sent(flow: Flow, layout: Layout) {
    serveSettings(flow.served);
    flow.prepare?.(currentStub());
    renderSection(layout, 'quotes');
    await screen.findByRole('checkbox', { name: 'Enable Yahoo Finance' });
    await screen.findByRole('group', { name: 'Benchmarks' });
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    await flow.run(userEvent.setup(), layout);
    // Let a request the last press started reach the stub before it is read.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const out = writes(currentStub());
    cleanup();
    currentStub().calls.splice(0);
    return out;
}

describe('the Quotes flows send the same requests on both layouts', () => {
    it.each(FLOWS)('$name', async (flow) => {
        const desktop = await sent(flow, 'desktop');
        const phone = await sent(flow, 'phone');

        expect(desktop).toHaveLength(flow.sends);
        expect(phone).toEqual(desktop);
    });
});

describe('what the bodies carry', () => {
    it('every switch sends the whole list built from the last one read', async () => {
        const off = await sent(FLOWS[0]!, 'phone');
        expect(off).toEqual([{ method: 'PUT', path: '/api/ledgers/:ledger/preferences/quotes', body: { enabledProviders: ['frankfurter'] } }]);
        const on = await sent(FLOWS[1]!, 'phone');
        expect(on[0]!.body).toEqual({ enabledProviders: ['yahoo', 'frankfurter'] });
    });

    it('a symbol is sent trimmed and upper-cased', async () => {
        const typed = await sent(FLOWS[6]!, 'phone');
        expect(typed).toEqual([{ method: 'POST', path: '/api/ledgers/:ledger/benchmarks', body: { symbol: 'SWF.TO' } }]);
    });

    it('a removed benchmark is deleted by its id', async () => {
        const removed = await sent(FLOWS[10]!, 'phone');
        expect(removed).toEqual([{ method: 'DELETE', path: '/api/ledgers/:ledger/benchmarks/b2', body: undefined }]);
    });

    it('the symbol field asks the keyboard for capitals on the phone alone', async () => {
        for (const layout of ['desktop', 'phone'] as const) {
            serveSettings({ benchmarks: [] });
            renderSection(layout, 'quotes');
            const field = await screen.findByLabelText('Add a benchmark');
            if (layout === 'phone') expect(field).toHaveAttribute('autocapitalize', 'characters');
            else expect(field).not.toHaveAttribute('autocapitalize');
            cleanup();
        }
    });
});
