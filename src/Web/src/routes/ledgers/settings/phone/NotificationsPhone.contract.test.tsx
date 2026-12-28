import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import { monitorLabel } from '../notificationsModel';
import {
    ROUTES, installRestHarness, renderSection, serveRest, type Layout,
} from './settingsRestFixtures';

/**
 * The Notifications write contract, mocked at `fetch` (ADR-0135 D6): every add and remove the phone draws
 * is run on the desktop's panel and on the phone's section over the same stub, and the requests each sent
 * (method, path, query, Content-Type and body) are held equal. The phone's sheet keeps its own field state
 * and hands it to the same hook the desktop's inline form reads, so this is the proof that a target is
 * added by one request whichever layout draws the form: the name trimmed, the severity floor sent for a
 * message target only, the job sent for a heartbeat target only.
 *
 * No money is written here: a target carries a name, a write-only URL, a floor and a job. So the boundary
 * matrix does not apply. Every name and URL is synthetic.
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

interface Scenario {
    provider: 'webhook' | 'heartbeat';
    url: string;
    name?: string;
    /** The job a heartbeat target watches. */
    watches?: string;
    sendAt?: 'info' | 'critical';
    /** Picks the other provider and then this one again, after the job is chosen, before the URL is typed. */
    switchAwayAndBack?: boolean;
    /** Picks the heartbeat provider and a job first, and the provider of the scenario after. */
    jobFirst?: string;
}

const PROVIDER_NAME = { webhook: 'Message provider A', heartbeat: 'Heartbeat provider A — detects silence' };
const SEND_AT_LABEL = { info: 'Everything, including routine', critical: 'Only problems needing attention' };

/** Picks a row's option in the choice sheet it opens (the sheet stacks over the form's). */
async function choose(user: User, form: HTMLElement, row: RegExp, dialog: string, option: string) {
    await user.click(within(form).getByRole('button', { name: row }));
    const picker = await screen.findByRole('dialog', { name: dialog });
    await user.click(within(picker).getByRole('button', { name: option }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: dialog })).toBeNull());
}

async function fillOnDesktop(user: User, s: Scenario) {
    await screen.findByRole('option', { name: /Heartbeat provider A/ });
    const provider = screen.getByLabelText(/^Provider/);
    if (s.jobFirst !== undefined) {
        await user.selectOptions(provider, 'heartbeat');
        await user.selectOptions(screen.getByLabelText(/^Watches/), s.jobFirst);
    }
    await user.selectOptions(provider, s.provider);
    if (s.watches !== undefined) await user.selectOptions(screen.getByLabelText(/^Watches/), s.watches);
    if (s.switchAwayAndBack) {
        await user.selectOptions(provider, 'webhook');
        await user.selectOptions(provider, s.provider);
    }
    if (s.sendAt !== undefined) await user.selectOptions(screen.getByLabelText(/^Send at/), s.sendAt);
    if (s.name !== undefined) await user.type(screen.getByLabelText(/^Name/), s.name);
    await user.type(screen.getByLabelText(/^URL/), s.url);
}

async function fillOnPhone(user: User, s: Scenario) {
    await user.click(await screen.findByRole('button', { name: 'Add a target' }));
    const form = await screen.findByRole('dialog', { name: 'Add a target' });
    if (s.jobFirst !== undefined) {
        await choose(user, form, /^Provider/, 'Provider', PROVIDER_NAME.heartbeat);
        await choose(user, form, /^Watches/, 'Watches', monitorLabel(s.jobFirst));
    }
    await choose(user, form, /^Provider/, 'Provider', PROVIDER_NAME[s.provider]);
    if (s.watches !== undefined) await choose(user, form, /^Watches/, 'Watches', monitorLabel(s.watches));
    if (s.switchAwayAndBack) {
        await choose(user, form, /^Provider/, 'Provider', PROVIDER_NAME.webhook);
        await choose(user, form, /^Provider/, 'Provider', PROVIDER_NAME[s.provider]);
    }
    if (s.sendAt !== undefined) await choose(user, form, /^Send at/, 'Send at', SEND_AT_LABEL[s.sendAt]);
    if (s.name !== undefined) await user.type(within(form).getByLabelText(/^Name/), s.name);
    await user.type(within(form).getByLabelText(/^URL/), s.url);
}

async function submit(user: User, layout: Layout) {
    const scope = layout === 'phone' ? within(screen.getByRole('dialog', { name: 'Add a target' })) : screen;
    await user.click(scope.getByRole('button', { name: 'Add target' }));
}

interface Flow {
    name: string;
    sends: number;
    prepare?: (stub: FetchStub) => void;
    run: (user: User, layout: Layout) => Promise<void>;
}

/** A flow that fills the add form, presses Add target and waits for the request, or for what a refusal says. */
const adding = (name: string, s: Scenario, extra: Partial<Flow> = {}): Flow => ({
    name,
    sends: 1,
    run: async (user, layout) => {
        if (layout === 'desktop') await fillOnDesktop(user, s); else await fillOnPhone(user, s);
        await submit(user, layout);
        await waitFor(() => expect(sent(currentStubFor()).length).toBeGreaterThan(0));
    },
    ...extra,
});

let stubNow: FetchStub;
const currentStubFor = () => stubNow;

const REFUSED: Scenario = { provider: 'webhook', url: 'https://hook.invalid/a1', name: 'Chat A' };

const FLOWS: Flow[] = [
    adding('add a message target', { provider: 'webhook', url: 'https://hook.invalid/a1', name: 'Chat A' }),
    adding('add a message target, the name trimmed', { provider: 'webhook', url: 'https://hook.invalid/a1', name: '  Chat A  ' }),
    adding('add a message target with no name: none is sent', { provider: 'webhook', url: 'https://hook.invalid/a1' }),
    adding('add a message target for problems only', { provider: 'webhook', url: 'https://hook.invalid/a1', name: 'Chat A', sendAt: 'critical' }),
    adding('add a message target for everything', { provider: 'webhook', url: 'https://hook.invalid/a1', name: 'Chat A', sendAt: 'info' }),
    adding('add a heartbeat target: the job goes, the floor is the default', {
        provider: 'heartbeat', url: 'https://ping.invalid/b1', name: 'Pinger A', watches: 'snapshot',
    }),
    adding('add a heartbeat target after a message provider was picked first: no floor but the default', {
        provider: 'heartbeat', url: 'https://ping.invalid/b1', watches: 'quote-refresh', switchAwayAndBack: true,
    }),
    adding('add a message target after a job was picked: the job is not sent', {
        provider: 'webhook', url: 'https://hook.invalid/a1', name: 'Chat A', jobFirst: 'snapshot',
    }),
    adding('add the server refuses: one request, the refusal said', REFUSED, {
        prepare: (stub) => { stub.on('POST', ROUTES.subscribers, problem(422, 'That URL is not allowed.')); },
        run: async (user, layout) => {
            if (layout === 'desktop') await fillOnDesktop(user, REFUSED); else await fillOnPhone(user, REFUSED);
            await submit(user, layout);
            expect(await screen.findByText('That URL is not allowed.')).toBeInTheDocument();
        },
    }),
    {
        name: 'add with no URL: nothing is sent',
        sends: 0,
        run: async (user, layout) => {
            if (layout === 'desktop') {
                await screen.findByRole('option', { name: /Heartbeat provider A/ });
                await user.selectOptions(screen.getByLabelText(/^Provider/), 'webhook');
                expect(screen.getByRole('button', { name: 'Add target' })).toBeDisabled();
                await user.click(screen.getByRole('button', { name: 'Add target' }));
            } else {
                await user.click(await screen.findByRole('button', { name: 'Add a target' }));
                const form = await screen.findByRole('dialog', { name: 'Add a target' });
                await choose(user, form, /^Provider/, 'Provider', PROVIDER_NAME.webhook);
                expect(within(form).getByRole('button', { name: 'Add target' })).toBeDisabled();
                await user.click(within(form).getByRole('button', { name: 'Add target' }));
            }
        },
    },
    {
        name: 'remove a target',
        sends: 1,
        run: async (user) => {
            await user.click(await screen.findByRole('button', { name: 'Remove' }));
            await waitFor(() => expect(sent(currentStubFor()).length).toBeGreaterThan(0));
        },
    },
    {
        name: 'remove the server refuses',
        sends: 1,
        prepare: (stub) => { stub.on('DELETE', ROUTES.subscriber, problem(404, 'No such target.')); },
        run: async (user) => {
            await user.click(await screen.findByRole('button', { name: 'Remove' }));
            await waitFor(() => expect(sent(currentStubFor()).length).toBeGreaterThan(0));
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
    renderSection(layout, 'notifications');
    await screen.findByText(/Message target t1/);
    await flow.run(userEvent.setup(), layout);
    // A last turn for anything a write still owed.
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    const out = sent(stub);
    cleanup();
    return out;
}

describe('Notifications writes: the phone sends what the desktop sends', () => {
    it.each(FLOWS)('$name', async (flow) => {
        const desktop = await run(flow, 'desktop');
        const phone = await run(flow, 'phone');

        expect(desktop).toHaveLength(flow.sends);
        expect(phone).toEqual(desktop);
    }, 20_000);

    it('a message target is added to the ledger by one POST that carries the floor and no job', async () => {
        const flow = FLOWS.find((f) => f.name === 'add a message target, the name trimmed')!;
        const phone = await run(flow, 'phone');

        expect(phone).toHaveLength(1);
        expect(phone[0]!.method).toBe('POST');
        expect(phone[0]!.path).toMatch(/\/notifications\/subscribers$/);
        expect(phone[0]!.body).toEqual({
            subscriberKey: 'webhook', displayName: 'Chat A', url: 'https://hook.invalid/a1', minSeverity: 'warning',
        });
    }, 20_000);

    it('a heartbeat target carries its job, and the floor it was given when no one chooses one', async () => {
        const flow = FLOWS.find((f) => f.name.startsWith('add a heartbeat target: the job goes'))!;
        const phone = await run(flow, 'phone');

        expect(phone[0]!.body).toEqual({
            subscriberKey: 'heartbeat', displayName: 'Pinger A', url: 'https://ping.invalid/b1',
            minSeverity: 'warning', monitors: 'snapshot',
        });
    }, 20_000);

    it('a target is removed by a DELETE of its own id', async () => {
        const phone = await run(FLOWS.find((f) => f.name === 'remove a target')!, 'phone');

        expect(phone).toHaveLength(1);
        expect(phone[0]!.method).toBe('DELETE');
        expect(phone[0]!.path).toMatch(/\/notifications\/subscribers\/t1$/);
    }, 20_000);
});
