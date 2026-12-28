import { describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { FetchStub, StubbedCall } from '@/lib/annotations/fetchStub';
import type { LedgerConsistencyReport } from '@/lib/types';

import { PROJECTION_LABELS, projectionLabel } from '../settingsModel';
import {
    CLEAN, LEDGER_URL,
    currentStub, installHarness, projection, renderSection, serve, type Layout,
} from './generalMembersTestKit';

/**
 * Settings, General: the write contract, mocked at `fetch` (ADR-0135). Every flow runs on the
 * desktop panel and on the phone section over the same stub, and the requests each sent (method, path,
 * query and body) are held equal: the phone draws the desktop's hooks, so a ledger is renamed, re-currencied,
 * checked, repaired and deleted one way whichever layout draws the controls.
 *
 * No money is written here: the writes carry a name, a currency code, a projection's name and the
 * reader's local date. So the boundary matrix does not apply; what is held is body and query equality.
 * Every name is synthetic.
 */

installHarness();

interface Sent {
    method: string;
    path: string;
    query: string;
    body: unknown;
}

/** Every write the stub saw, in order. */
function writes(stub: FetchStub): Sent[] {
    return stub.calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({ method: c.method, path: c.path, query: c.search.toString(), body: c.body }));
}

type User = ReturnType<typeof userEvent.setup>;

/** A report with every projection out of step, each with one finding, so each has a Repair. */
const EVERY_PROJECTION: LedgerConsistencyReport = {
    healthy: false,
    projections: Object.keys(PROJECTION_LABELS).map((name) => projection(name, {
        healthy: false,
        mismatchedCount: 1,
        mismatches: [{ scope: 'Brokerage A / Fund A', field: 'f', stored: 1, expected: 2, diff: 1, securityId: 's1' }],
    })),
    unbackedPrices: [],
    oversold: [],
} as unknown as LedgerConsistencyReport;

async function settled() {
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue('Ledger A'));
}

async function runCheck(user: User) {
    currentStub().on('POST', /\/balances\/consistency$/, EVERY_PROJECTION);
    await user.click(screen.getByRole('button', { name: 'Check consistency' }));
    await screen.findAllByText(/ — /);
}

async function pickCurrency(user: User, layout: Layout, code: string) {
    if (layout === 'desktop') {
        await user.selectOptions(screen.getByLabelText('Currency'), code);
        return;
    }
    await user.click(screen.getByRole('button', { name: /^Currency/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Currency' });
    await user.click(within(sheet).getByRole('button', { name: new RegExp(`^${code}`) }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

interface Flow {
    name: string;
    /** How many writes it sends. */
    sends: number;
    run: (user: User, layout: Layout) => Promise<void>;
}

const FLOWS: Flow[] = [
    {
        name: 'rename the ledger',
        sends: 1,
        run: async (user) => {
            const field = screen.getByLabelText('Name');
            await user.clear(field);
            await user.type(field, 'Ledger B');
            await user.click(screen.getByRole('button', { name: 'Rename' }));
        },
    },
    {
        name: 'rename with surrounding blanks: the trimmed name is sent',
        sends: 1,
        run: async (user) => {
            const field = screen.getByLabelText('Name');
            await user.clear(field);
            await user.type(field, '  Ledger B  ');
            await user.click(screen.getByRole('button', { name: 'Rename' }));
        },
    },
    {
        name: 'change the reporting currency',
        sends: 1,
        run: async (user, layout) => {
            await pickCurrency(user, layout, 'EUR');
            await user.click(screen.getByRole('button', { name: 'Change currency' }));
        },
    },
    {
        name: 'check consistency',
        sends: 1,
        run: async (user) => {
            await runCheck(user);
        },
    },
    ...Object.keys(PROJECTION_LABELS).map((name): Flow => ({
        name: `repair ${name}`,
        sends: 2,
        run: async (user) => {
            await runCheck(user);
            await user.click(screen.getByRole('button', { name: `Repair ${projectionLabel(name).toLowerCase()}` }));
        },
    })),
    {
        name: 'delete the ledger with its name typed',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Delete ledger' }));
            const dialog = await screen.findByRole('dialog');
            await user.type(within(dialog).getByLabelText(/Type/), 'Ledger A');
            await user.click(within(dialog).getByRole('button', { name: 'Delete ledger' }));
        },
    },
    {
        name: 'delete the ledger with the wrong name typed: nothing is sent',
        sends: 0,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Delete ledger' }));
            const dialog = await screen.findByRole('dialog');
            await user.type(within(dialog).getByLabelText(/Type/), 'Ledger');
            expect(within(dialog).getByRole('button', { name: 'Delete ledger' })).toBeDisabled();
            await user.click(within(dialog).getByRole('button', { name: 'Delete ledger' }));
        },
    },
];

describe('the General flows send the same requests on both layouts', () => {
    it.each(FLOWS)('$name', async ({ sends, run }) => {
        const stub = serve({ role: 'owner' });
        stub
            .on('PATCH', new RegExp(`^${LEDGER_URL}$`), undefined)
            .on('DELETE', new RegExp(`^${LEDGER_URL}$`), undefined)
            .on('POST', /\/balances\/consistency\/[a-z_]+\/repair$/, (call: StubbedCall) => {
                const name = /consistency\/([a-z_]+)\/repair$/.exec(call.path)![1]!;
                return { projection: name, repaired: projection(name), after: CLEAN, notRepaired: [] };
            });

        const sent: Record<Layout, Sent[]> = { desktop: [], phone: [] };
        for (const layout of ['desktop', 'phone'] as const) {
            renderSection(layout, 'general');
            await settled();
            await run(userEvent.setup(), layout);
            // Let a request the last press started reach the stub before it is read.
            await waitFor(() => expect(writes(currentStub())).toHaveLength(sends));
            await new Promise((resolve) => setTimeout(resolve, 20));
            sent[layout] = writes(currentStub());
            cleanup();
            currentStub().calls.splice(0);
        }

        expect(sent.desktop).toHaveLength(sends);
        expect(sent.phone).toEqual(sent.desktop);
    });
});

describe('what the General bodies carry', () => {
    it.each(['desktop', 'phone'] as const)('%s: a rename sends the trimmed name alone', async (layout) => {
        const stub = serve({ role: 'owner' }).on('PATCH', new RegExp(`^${LEDGER_URL}$`), undefined);
        const user = userEvent.setup();
        renderSection(layout, 'general');
        await settled();

        const field = screen.getByLabelText('Name');
        await user.clear(field);
        await user.type(field, '  Ledger B ');
        await user.click(screen.getByRole('button', { name: 'Rename' }));

        await waitFor(() => expect(writes(stub)).toHaveLength(1));
        expect(writes(stub)[0]).toEqual({ method: 'PATCH', path: LEDGER_URL, query: '', body: { name: 'Ledger B' } });
    });

    it.each(['desktop', 'phone'] as const)('%s: a currency change sends the code alone', async (layout) => {
        const stub = serve({ role: 'owner' }).on('PATCH', new RegExp(`^${LEDGER_URL}$`), undefined);
        const user = userEvent.setup();
        renderSection(layout, 'general');
        await settled();

        await pickCurrency(user, layout, 'EUR');
        await user.click(screen.getByRole('button', { name: 'Change currency' }));

        await waitFor(() => expect(writes(stub)).toHaveLength(1));
        expect(writes(stub)[0]).toEqual({ method: 'PATCH', path: LEDGER_URL, query: '', body: { currencyCode: 'EUR' } });
    });

    it.each(['desktop', 'phone'] as const)('%s: a check and a repair send the reader\'s local date and no body', async (layout) => {
        const stub = serve({ role: 'owner' }).on('POST', /\/consistency\/holdings\/repair$/, {
            projection: 'holdings', repaired: projection('holdings'), after: CLEAN, notRepaired: [],
        });
        const user = userEvent.setup();
        renderSection(layout, 'general');
        await settled();

        await runCheck(user);
        await user.click(screen.getByRole('button', { name: 'Repair holdings and cost basis' }));

        await waitFor(() => expect(writes(stub)).toHaveLength(2));
        const [checked, repaired] = writes(stub);
        expect(checked!.path).toBe(`${LEDGER_URL}/balances/consistency`);
        expect(repaired!.path).toBe(`${LEDGER_URL}/balances/consistency/holdings/repair`);
        for (const w of [checked!, repaired!]) {
            expect(w.method).toBe('POST');
            expect(w.query).toMatch(/^today=\d{4}-\d{2}-\d{2}$/);
            expect(w.body).toBeUndefined();
        }
    });

    it.each(['desktop', 'phone'] as const)('%s: a delete sends no body', async (layout) => {
        const stub = serve({ role: 'owner' }).on('DELETE', new RegExp(`^${LEDGER_URL}$`), undefined);
        const user = userEvent.setup();
        renderSection(layout, 'general');
        await settled();

        await user.click(screen.getByRole('button', { name: 'Delete ledger' }));
        const dialog = await screen.findByRole('dialog');
        await user.type(within(dialog).getByLabelText(/Type/), 'ledger a');
        await user.click(within(dialog).getByRole('button', { name: 'Delete ledger' }));

        await waitFor(() => expect(writes(stub)).toHaveLength(1));
        expect(writes(stub)[0]).toEqual({ method: 'DELETE', path: LEDGER_URL, query: '', body: undefined });
    });
});

describe('a reader who cannot write sends nothing', () => {
    it.each([['phone', 'viewer'], ['phone', 'editor'], ['desktop', 'viewer'], ['desktop', 'editor']] as const)(
        '%s, %s: no rename, currency or delete control, and a check only reads',
        async (layout, role) => {
            const stub = serve({ role });
            stub.on('POST', /\/balances\/consistency$/, CLEAN);
            const user = userEvent.setup();
            renderSection(layout, 'general');
            await waitFor(() => expect(document.querySelector('[data-ledger-name]')).toHaveTextContent('Ledger A'));

            expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
            expect(screen.queryByRole('button', { name: 'Change currency' })).toBeNull();
            expect(screen.queryByRole('button', { name: 'Delete ledger' })).toBeNull();
            await user.click(screen.getByRole('button', { name: 'Check consistency' }));
            await screen.findAllByText(/ — /);

            expect(writes(stub).map((w) => `${w.method} ${w.path}`)).toEqual([`POST ${LEDGER_URL}/balances/consistency`]);
        },
    );
});
