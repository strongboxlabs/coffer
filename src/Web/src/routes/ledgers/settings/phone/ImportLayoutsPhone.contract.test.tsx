import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import {
    ROUTES, YAML_A, installRestHarness, renderSection, serveRest, type Layout,
} from './settingsRestFixtures';

/**
 * The Import layouts write contract, mocked at `fetch` (ADR-0135 D6): rename and delete are run on the
 * desktop's panel and on the phone's section over the same stub, and the requests each sent (method, path,
 * query, Content-Type and body) are held equal. The rename sends the stored document back unchanged with the
 * new name, because the update replaces the whole row; the layout's own name is allowed and another layout's
 * is refused before anything is sent.
 *
 * No money is written here: a layout is a name and a document. So the boundary matrix does not apply.
 * Every name is synthetic.
 */

installRestHarness();

type User = ReturnType<typeof userEvent.setup>;

interface Sent {
    method: string;
    path: string;
    query: string;
    contentType: string | null;
    body: unknown;
}

/** Where this run began in the stub's call list: the one stub serves the desktop run and then the phone run. */
let mark = 0;

function sent(stub: FetchStub): Sent[] {
    return stub.calls.slice(mark)
        .filter((c) => c.method !== 'GET')
        .map((c) => ({
            method: c.method,
            path: c.path,
            query: c.search.toString(),
            contentType: c.headers.get('Content-Type'),
            body: c.body,
        }));
}

/** Takes an action on Layout A: the desktop's are buttons in its row, the phone's are in the sheet its row opens. */
async function act(user: User, layout: Layout, action: 'Rename' | 'Delete') {
    if (layout === 'desktop') {
        await user.click(screen.getAllByRole('button', { name: action })[0]!);
        return;
    }
    await user.click(screen.getByRole('button', { name: /^Layout A/ }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Layout A' })).getByRole('button', { name: action }));
}

async function renameTo(user: User, layout: Layout, name: string) {
    await act(user, layout, 'Rename');
    const dialog = await screen.findByRole('dialog', { name: 'Rename layout' });
    const field = within(dialog).getByLabelText('Name');
    await user.clear(field);
    await user.type(field, name);
    return dialog;
}

interface Flow {
    name: string;
    sends: number;
    prepare?: (stub: FetchStub) => void;
    run: (user: User, layout: Layout) => Promise<void>;
}

let stubNow: FetchStub;

const FLOWS: Flow[] = [
    {
        name: 'rename a layout',
        sends: 1,
        run: async (user, layout) => {
            const dialog = await renameTo(user, layout, 'Layout Z');
            await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename layout' })).toBeNull());
        },
    },
    {
        name: 'rename a layout, the name typed with surrounding blanks',
        sends: 1,
        run: async (user, layout) => {
            const dialog = await renameTo(user, layout, '  Layout Z  ');
            await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename layout' })).toBeNull());
        },
    },
    {
        name: 'rename a layout to its own name',
        sends: 1,
        run: async (user, layout) => {
            await act(user, layout, 'Rename');
            const dialog = await screen.findByRole('dialog', { name: 'Rename layout' });
            await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename layout' })).toBeNull());
        },
    },
    {
        name: 'rename a layout to the name another has: nothing is sent, the refusal is said',
        sends: 0,
        run: async (user, layout) => {
            const dialog = await renameTo(user, layout, 'layout b');
            await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
            expect(await within(dialog).findByText('A layout is already called that.')).toBeInTheDocument();
        },
    },
    {
        name: 'rename the server refuses: one request, the refusal said, the dialog open',
        sends: 1,
        prepare: (stub) => { stub.on('PUT', ROUTES.layoutOne, problem(422, 'That layout is gone.')); },
        run: async (user, layout) => {
            const dialog = await renameTo(user, layout, 'Layout Z');
            await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
            expect(await within(dialog).findByText('That layout is gone.')).toBeInTheDocument();
            expect(screen.getByRole('dialog', { name: 'Rename layout' })).toBeInTheDocument();
        },
    },
    {
        name: 'rename, then cancel: nothing is sent',
        sends: 0,
        run: async (user, layout) => {
            const dialog = await renameTo(user, layout, 'Layout Z');
            await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename layout' })).toBeNull());
        },
    },
    {
        name: 'delete a layout',
        sends: 1,
        run: async (user, layout) => {
            await act(user, layout, 'Delete');
            const ask = await screen.findByRole('dialog', { name: 'Delete “Layout A”?' });
            await user.click(within(ask).getByRole('button', { name: 'Delete' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        },
    },
    {
        name: 'delete the server refuses: one request, the refusal said in the question',
        sends: 1,
        prepare: (stub) => { stub.on('DELETE', ROUTES.layoutOne, problem(409, 'That layout is in use.')); },
        run: async (user, layout) => {
            await act(user, layout, 'Delete');
            const ask = await screen.findByRole('dialog', { name: 'Delete “Layout A”?' });
            await user.click(within(ask).getByRole('button', { name: 'Delete' }));
            expect(await within(ask).findByText('That layout is in use.')).toBeInTheDocument();
        },
    },
    {
        name: 'delete, then cancel: nothing is sent',
        sends: 0,
        run: async (user, layout) => {
            await act(user, layout, 'Delete');
            const ask = await screen.findByRole('dialog', { name: 'Delete “Layout A”?' });
            await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        },
    },
];

afterEach(() => { cleanup(); });

/** Runs one flow on one layout, and returns what it sent. */
async function run(flow: Flow, layout: Layout): Promise<Sent[]> {
    const stub = serveRest({ role: 'owner' });
    stubNow = stub;
    mark = stub.calls.length;
    flow.prepare?.(stub);
    renderSection(layout, 'layouts');
    await screen.findByText('Layout B');
    await flow.run(userEvent.setup(), layout);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    const out = sent(stubNow);
    cleanup();
    return out;
}

describe('Import layouts writes: the phone sends what the desktop sends', () => {
    it.each(FLOWS)('$name', async (flow) => {
        const desktop = await run(flow, 'desktop');
        const phone = await run(flow, 'phone');

        expect(desktop).toHaveLength(flow.sends);
        expect(phone).toEqual(desktop);
    }, 20_000);

    it('a rename is a PUT to the layout that sends the stored document unchanged, with the name trimmed', async () => {
        const phone = await run(FLOWS.find((f) => f.name.includes('surrounding blanks'))!, 'phone');

        expect(phone).toHaveLength(1);
        expect(phone[0]!.method).toBe('PUT');
        expect(phone[0]!.path).toMatch(/\/csv-mappings\/l1$/);
        // The document is the stored one for the layout renamed (the fixtures write the layout's own name into
        // its first line), byte for byte, comments included.
        expect(phone[0]!.body).toEqual({ name: 'Layout Z', definitionYaml: YAML_A });
    }, 20_000);

    it('a delete is a DELETE of the layout\'s own id, with no body', async () => {
        const phone = await run(FLOWS.find((f) => f.name === 'delete a layout')!, 'phone');

        expect(phone).toHaveLength(1);
        expect(phone[0]!.method).toBe('DELETE');
        expect(phone[0]!.path).toMatch(/\/csv-mappings\/l1$/);
        expect(phone[0]!.body).toBeUndefined();
    }, 20_000);
});
