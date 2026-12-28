import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import {
    ROUTES, currentStub, installRestHarness, renderSection, serveRest, writes, type Layout,
} from './settingsRestFixtures';

/**
 * The Bank feeds write contract, mocked at `fetch` (ADR-0135 D6): every flow the phone draws is run on the
 * desktop's panel and on the phone's section over the same stub, and the requests each sent (method, path,
 * query, headers that matter and body) are held equal. The phone reads the desktop's own hooks, so this is
 * the proof that a connection is synced, renamed and disconnected, and the ledger synced all at once, one way
 * whichever layout draws the controls.
 *
 * No money is written here: the writes carry a name, a connection id and a schedule's time. So the boundary
 * matrix does not apply; what is held is body, path and header equality, and the rules a body carries (a
 * rename is trimmed). The version-guarded writes of this area (Map, Unmap, Sync from) are drawn on the
 * desktop layout only (ADR-0135 D6) and are held by the desktop panel's own suites. Every name is synthetic.
 */

installRestHarness();

type User = ReturnType<typeof userEvent.setup>;

interface Sent {
    method: string;
    path: string;
    query: string;
    contentType: string | null;
    ifMatch: string | null;
    body: unknown;
}

/** Every write the stub saw, in order, with the headers that matter. */
/** Where this run began in the stub's call list: the one stub serves the desktop run and then the phone run. */
let mark = 0;

function sent(stub: FetchStub, from: number): Sent[] {
    return stub.calls.slice(from)
        .filter((c) => c.method !== 'GET')
        .map((c) => ({
            method: c.method,
            path: c.path,
            query: c.search.toString(),
            contentType: c.headers.get('Content-Type'),
            ifMatch: c.headers.get('If-Match'),
            body: c.body,
        }));
}

async function settled() {
    await screen.findByText('Feed account 1');
    await screen.findByRole('button', { name: 'Sync all' });
    // The owner's controls come with the role read.
    await waitFor(() => expect(
        screen.queryByRole('button', { name: /^(Actions for Bank feed A|Rename connection)$/ }),
    ).not.toBeNull());
}

interface Flow {
    name: string;
    /** How many writes it sends. */
    sends: number;
    prepare?: (stub: FetchStub) => void;
    run: (user: User, layout: Layout) => Promise<void>;
}

/** Takes one of a connection's owner actions: the desktop's are icon buttons in the row, the phone's are in the kebab's sheet. */
async function ownerAction(user: User, layout: Layout, action: 'Rename' | 'Disconnect') {
    if (layout === 'desktop') {
        await user.click(screen.getByRole('button', { name: action === 'Rename' ? 'Rename connection' : 'Disconnect' }));
        return;
    }
    await user.click(screen.getByRole('button', { name: 'Actions for Bank feed A' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Bank feed A' })).getByRole('button', { name: action }));
}

async function renameTo(user: User, layout: Layout, name: string) {
    await ownerAction(user, layout, 'Rename');
    if (layout === 'desktop') {
        const field = screen.getByLabelText('Connection name');
        await user.clear(field);
        await user.type(field, `${name}{Enter}`);
        return;
    }
    const sheet = await screen.findByRole('dialog', { name: 'Rename connection' });
    const field = within(sheet).getByLabelText('Connection name');
    await user.clear(field);
    await user.type(field, name);
    await user.click(within(sheet).getByRole('button', { name: 'Save' }));
}

const FLOWS: Flow[] = [
    {
        name: 'Sync now',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Sync now' }));
            await screen.findByText(/already known\./);
        },
    },
    {
        name: 'Sync now the server refuses: one request, one refusal',
        sends: 1,
        prepare: (stub) => { stub.on('POST', ROUTES.sync, problem(422, 'A sync is already running.', 'feed-sync-in-progress')); },
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Sync now' }));
            expect(await screen.findByRole('alert')).toHaveTextContent('A sync is already running.');
        },
    },
    {
        name: 'Sync all',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Sync all' }));
            await screen.findByText(/new for review/);
        },
    },
    {
        name: 'rename the connection',
        sends: 1,
        run: async (user, layout) => {
            await renameTo(user, layout, 'Bank feed Z');
            await screen.findByText('Bank feed Z');
        },
    },
    {
        name: 'rename with surrounding blanks: the trimmed name is sent',
        sends: 1,
        run: async (user, layout) => {
            await renameTo(user, layout, '  Bank feed Z  ');
            await screen.findByText('Bank feed Z');
        },
    },
    {
        name: 'rename the server refuses: one request, the old name back',
        sends: 1,
        prepare: (stub) => { stub.on('PATCH', ROUTES.connection, problem(422, 'That name is taken.')); },
        run: async (user, layout) => {
            await renameTo(user, layout, 'Bank feed Z');
            expect(await screen.findByText(/Could not rename the connection\. That name is taken\./)).toBeInTheDocument();
        },
    },
    {
        name: 'rename to the name it has: nothing is sent',
        sends: 0,
        run: async (user, layout) => {
            await ownerAction(user, layout, 'Rename');
            if (layout === 'desktop') {
                await user.type(screen.getByLabelText('Connection name'), '{Enter}');
            } else {
                const sheet = await screen.findByRole('dialog', { name: 'Rename connection' });
                await user.click(within(sheet).getByRole('button', { name: 'Save' }));
                await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            }
            expect(screen.getByText('Bank feed A')).toBeInTheDocument();
        },
    },
    {
        name: 'disconnect the connection',
        sends: 1,
        run: async (user, layout) => {
            await ownerAction(user, layout, 'Disconnect');
            const ask = await screen.findByRole('dialog', { name: 'Disconnect Bank feed A?' });
            await user.click(within(ask).getByRole('button', { name: 'Disconnect' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        },
    },
    {
        name: 'disconnect, then cancel: nothing is sent',
        sends: 0,
        run: async (user, layout) => {
            await ownerAction(user, layout, 'Disconnect');
            const ask = await screen.findByRole('dialog', { name: 'Disconnect Bank feed A?' });
            await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        },
    },
    {
        name: 'save the daily schedule',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('checkbox', { name: /Sync every connection once a day/ }));
            await waitFor(() => expect(sent(currentStub(), mark).filter((w) => w.method === 'PUT')).toHaveLength(1));
        },
    },
];

afterEach(() => { cleanup(); });

/** Runs one flow on one layout, and returns what it sent. */
async function run(flow: Flow, layout: Layout): Promise<Sent[]> {
    const stub = serveRest({ role: 'owner' });
    // The test's one stub serves both layouts, so only what this run asked is counted.
    const from = stub.calls.length;
    mark = from;
    flow.prepare?.(stub);
    renderSection(layout, 'feeds');
    await settled();
    await flow.run(userEvent.setup(), layout);
    const out = sent(stub, from);
    cleanup();
    return out;
}

describe('Bank feeds writes: the phone sends what the desktop sends', () => {
    it.each(FLOWS)('$name', async (flow) => {
        const desktop = await run(flow, 'desktop');
        const phone = await run(flow, 'phone');

        expect(desktop).toHaveLength(flow.sends);
        expect(phone).toEqual(desktop);
    });

    it('a rename sends the trimmed name, to the connection, as a PATCH', async () => {
        const phone = await run(FLOWS.find((f) => f.name.startsWith('rename with surrounding'))!, 'phone');

        expect(phone).toHaveLength(1);
        expect(phone[0]).toMatchObject({ method: 'PATCH', body: { name: 'Bank feed Z' } });
        expect(phone[0]!.path).toMatch(/\/feed-connections\/conn-1$/);
    });
});

describe('Bank feeds writes: the paths the phone does not draw send nothing', () => {
    it('opening the kebab, Rename and Disconnect sends no write until the person confirms', async () => {
        const stub = serveRest({ role: 'owner' });
        renderSection('phone', 'feeds');
        await settled();
        const user = userEvent.setup();

        await ownerAction(user, 'phone', 'Rename');
        const sheet = await screen.findByRole('dialog', { name: 'Rename connection' });
        await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await ownerAction(user, 'phone', 'Disconnect');

        expect(writes(stub)).toEqual([]);
    });
});
