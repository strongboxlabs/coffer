import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { writeLayoutPreference } from '@/lib/layoutMode';

import { NotificationsPanel } from '../NotificationsPanel';
import { SystemPhone } from './SystemPhone';
import { renderSystem } from './systemPhoneTestKit';

// System, Notifications on a phone (ADR-0135 D1): the desktop's page over the same hooks, as cards and
// a full-height Add target sheet. Mocked at `fetch`, so each add is compared with the desktop form's
// by the request that goes out. No money is written here. Every name and URL is synthetic.

const PROVIDERS = [
    { subscriberKey: 'healthchecks', displayName: 'Healthchecks', detectsAbsence: true, monitors: ['backup', 'snapshot'] },
    { subscriberKey: 'webhook', displayName: 'Webhook', detectsAbsence: false, monitors: [] },
];

const TARGET = {
    id: 't1', subscriberKey: 'webhook', displayName: 'Chat A', isEnabled: true,
    minSeverity: 'warning', topics: null, monitors: null,
    lastSuccessAt: null, lastFailureAt: null, lastError: null, consecutiveFailures: 0,
    // The server never sends it back; a card that drew whatever a row carried would show it.
    url: 'https://hook.invalid/secret-token',
};

const ALL_TOPICS = ['backup', 'snapshot', 'sync', 'quotes', 'consistency', 'scheduler', 'upgrade'];

interface Answers {
    subscribers?: unknown[];
    coverage?: Record<string, boolean>;
    events?: unknown[];
    subscribersAnswer?: unknown;
}

/** The three reads the page makes, and the add, answered as a server would. */
function answer(stub: FetchStub, { subscribers = [], coverage = { backup: false }, events = [], subscribersAnswer }: Answers = {}) {
    stub.on('GET', /^\/api\/admin\/notifications\/providers$/, PROVIDERS)
        .on('GET', /^\/api\/admin\/notifications\/subscribers$/, subscribersAnswer ?? { subscribers, monitorCoverage: coverage })
        .on('GET', /^\/api\/admin\/notifications\/events$/, events)
        .on('POST', /^\/api\/admin\/notifications\/subscribers$/, undefined)
        .on('DELETE', /^\/api\/admin\/notifications\/subscribers\/[^/]+$/, undefined);
}

function renderPhone(answers: Answers = {}) {
    const view = renderSystem({ entries: ['/system?tab=notifications'], component: SystemPhone });
    answer(view.stub, answers);
    return view;
}

function renderDesktopPanel(answers: Answers = {}) {
    const stub = stubFetch();
    answer(stub, answers);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={queryClient}><NotificationsPanel /></QueryClientProvider>);
    return { stub };
}

afterEach(() => {
    writeLayoutPreference('auto');
});

async function openSheet(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Add a target' }));
    return screen.findByRole('dialog', { name: 'Add a target' });
}

/** Picks a row's option in the choice sheet it opens (the sheet stacks over the form's). */
async function choose(user: ReturnType<typeof userEvent.setup>, form: HTMLElement, row: RegExp, option: string) {
    await user.click(within(form).getByRole('button', { name: row }));
    const picker = await screen.findByRole('dialog', { name: row.source.replace(/[\^\\]/g, '').replace(/\$$/, '') });
    await user.click(within(picker).getByRole('button', { name: option }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^(Provider|Watches|Send at)$/ })).toBeNull());
}

interface Scenario {
    provider: 'healthchecks' | 'webhook';
    url: string;
    watches?: string;
    sendAt?: 'info' | 'critical';
    upgradeNotices?: boolean;
    /** Switches to the message provider and back after the job is picked, before the URL is typed. */
    switchAwayAndBack?: boolean;
}

const PROVIDER_NAME = { healthchecks: 'Healthchecks — detects silence', webhook: 'Webhook' };
const SEND_AT_LABEL = { info: 'Everything, including routine', critical: 'Only problems needing attention' };

/** What the phone's Add target sends for a scenario: the one POST's body. */
async function phoneBody(s: Scenario): Promise<unknown> {
    const user = userEvent.setup();
    const { stub } = renderPhone();
    const form = await openSheet(user);
    await choose(user, form, /^Provider/, PROVIDER_NAME[s.provider]);
    if (s.watches !== undefined) await choose(user, form, /^Watches/, s.watches);
    if (s.switchAwayAndBack) {
        await choose(user, form, /^Provider/, PROVIDER_NAME.webhook);
        await choose(user, form, /^Provider/, PROVIDER_NAME[s.provider]);
    }
    if (s.sendAt !== undefined) await choose(user, form, /^Send at/, SEND_AT_LABEL[s.sendAt]);
    if (s.upgradeNotices) await user.click(within(form).getByRole('checkbox', { name: /also send upgrade notices/i }));
    await user.type(within(form).getByLabelText(/^URL/), s.url);
    await user.click(within(form).getByRole('button', { name: 'Add target' }));
    await waitFor(() => expect(stub.callsTo('POST', /subscribers$/)).toHaveLength(1));
    const body = stub.callsTo('POST', /subscribers$/)[0]!.body;
    cleanup();
    return body;
}

/** What the desktop's form sends for the same scenario. */
async function desktopBody(s: Scenario): Promise<unknown> {
    const user = userEvent.setup();
    const { stub } = renderDesktopPanel();
    await screen.findByRole('option', { name: /Healthchecks/ });
    await user.selectOptions(screen.getByLabelText(/provider/i), s.provider);
    if (s.watches !== undefined) await user.selectOptions(screen.getByLabelText(/watches/i), s.watches);
    if (s.switchAwayAndBack) {
        await user.selectOptions(screen.getByLabelText(/provider/i), 'webhook');
        await user.selectOptions(screen.getByLabelText(/provider/i), s.provider);
    }
    if (s.sendAt !== undefined) await user.selectOptions(screen.getByLabelText(/send at/i), s.sendAt);
    if (s.upgradeNotices) await user.click(screen.getByLabelText(/also send upgrade notices/i));
    await user.type(screen.getByLabelText(/URL/), s.url);
    await user.click(screen.getByRole('button', { name: /add target/i }));
    await waitFor(() => expect(stub.callsTo('POST', /subscribers$/)).toHaveLength(1));
    const body = stub.callsTo('POST', /subscribers$/)[0]!.body;
    cleanup();
    return body;
}

describe('the warnings', () => {
    it('names the job nothing is watching, as the desktop does', async () => {
        renderPhone({ subscribers: [TARGET], coverage: { backup: false } });

        expect(await screen.findByText('Nothing is watching for: backup.')).toBeInTheDocument();
    });

    it('stays quiet once a heartbeat target watches the job', async () => {
        renderPhone({
            subscribers: [{ ...TARGET, id: 't2', subscriberKey: 'healthchecks', displayName: 'Checker A', monitors: 'backup' }],
            coverage: { backup: true },
        });

        await screen.findByText(/Checker A/);
        expect(screen.queryByText(/nothing is watching for/i)).toBeNull();
    });

    it('says the coverage is unknown, not covered, when the targets could not be read', async () => {
        renderPhone({ subscribersAnswer: problem(500, 'Down.') });

        expect(await screen.findByText('Could not load delivery targets.')).toBeInTheDocument();
        expect(screen.queryByText(/nothing is watching for/i)).toBeNull();
    });
});

describe('the delivery targets', () => {
    it('describes each target in the desktop\'s words and draws no URL for any', async () => {
        renderPhone({
            subscribers: [
                TARGET,
                { ...TARGET, id: 't2', displayName: 'Chat B', topics: ALL_TOPICS },
                { ...TARGET, id: 't3', displayName: 'Chat C', topics: ['backup', 'upgrade'] },
                { ...TARGET, id: 't4', subscriberKey: 'healthchecks', displayName: 'Checker A', monitors: 'backup', lastSuccessAt: '2026-03-01T00:00:00Z' },
                { ...TARGET, id: 't5', displayName: 'Chat D', topics: ['sync'], consecutiveFailures: 4, lastError: '401 Unauthorized' },
            ],
            coverage: { backup: true },
        });

        expect(await screen.findByText('at warning and above · all topics')).toBeInTheDocument();
        expect(screen.getByText('at warning and above · all topics, upgrade notices included')).toBeInTheDocument();
        expect(screen.getByText('at warning and above · backup, upgrade')).toBeInTheDocument();
        expect(screen.getByText('watches backup · pings on success, /fail on failure')).toBeInTheDocument();
        expect(screen.getByText('delivering')).toBeInTheDocument();
        expect(screen.getByText(/4 consecutive failures/)).toBeInTheDocument();
        expect(screen.getByText(/401 Unauthorized/)).toBeInTheDocument();
        expect(screen.getAllByText(/\(webhook\)/).length).toBeGreaterThan(0);
        // The URL is write-only on the server: nothing on a card could be one.
        expect(screen.queryByText(/https?:\/\//)).toBeNull();
    });

    it('removes a target at once, with no confirmation, by the same request as the desktop', async () => {
        const user = userEvent.setup();
        const { stub } = renderPhone({ subscribers: [TARGET] });

        await user.click(await screen.findByRole('button', { name: 'Remove' }));

        await waitFor(() => expect(stub.callsTo('DELETE', /subscribers\/t1$/)).toHaveLength(1));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says so when there are none', async () => {
        renderPhone();
        expect(await screen.findByText('No targets configured — nothing is being told anything.')).toBeInTheDocument();
    });
});

describe('the recent events', () => {
    it('lists them as two-line rows, and says so when the list could not be read', async () => {
        const { unmount } = renderPhone({
            events: [{ id: 'e1', occurredAt: '2026-03-01T12:00:00Z', severity: 'warning', topic: 'backup', summary: 'Backup A did not finish.' }],
        });
        expect(await screen.findByText('Backup A did not finish.')).toBeInTheDocument();
        expect(screen.getByText('backup')).toBeInTheDocument();
        unmount();

        const { stub } = renderSystem({ entries: ['/system?tab=notifications'], component: SystemPhone });
        answer(stub);
        stub.on('GET', /^\/api\/admin\/notifications\/events$/, problem(500, 'Down.'));
        expect(await screen.findByText(/Could not load recent events/)).toBeInTheDocument();
    });

    it('says nothing is recorded when the list is empty', async () => {
        renderPhone();
        expect(await screen.findByText('Nothing recorded yet.')).toBeInTheDocument();
    });
});

describe('the Add target sheet', () => {
    it('opens full height with Cancel and an Add target that waits for a provider and a URL', async () => {
        const user = userEvent.setup();
        renderPhone();
        const form = await openSheet(user);

        expect(form).toHaveClass('h-full');
        const add = within(form).getByRole('button', { name: 'Add target' });
        expect(add).toBeDisabled();
        expect(within(form).getByRole('button', { name: 'Cancel' })).toBeEnabled();

        // A URL alone is not enough, and neither is a provider alone.
        await user.type(within(form).getByLabelText(/^URL/), 'https://hook.invalid/a');
        expect(add).toBeDisabled();
        await choose(user, form, /^Provider/, 'Webhook');
        expect(add).toBeEnabled();
        await user.clear(within(form).getByLabelText(/^URL/));
        expect(add).toBeDisabled();
    });

    it('asks for the URL as a write-only field the phone keyboard leaves alone', async () => {
        const user = userEvent.setup();
        renderPhone();
        const form = await openSheet(user);
        await choose(user, form, /^Provider/, 'Webhook');

        const url = within(form).getByLabelText('URL (the webhook)');
        expect(url).toHaveAttribute('type', 'url');
        expect(url).toHaveAttribute('autocapitalize', 'off');
        expect(url).toHaveAttribute('autocorrect', 'off');
        expect(url).toHaveAttribute('placeholder', 'https://…');
        expect(within(form).getByText(/Stored encrypted and never shown again/)).toBeInTheDocument();
    });

    it('warns at the point of choosing a message provider, and offers its own fields only', async () => {
        const user = userEvent.setup();
        renderPhone();
        const form = await openSheet(user);

        await choose(user, form, /^Provider/, 'Webhook');
        expect(within(form).getByText(/cannot tell you when something fails to happen/i)).toBeInTheDocument();
        expect(within(form).getByRole('button', { name: /^Send at/ })).toBeInTheDocument();
        expect(within(form).getByRole('checkbox', { name: /also send upgrade notices/i })).not.toBeChecked();
        expect(within(form).queryByRole('button', { name: /^Watches/ })).toBeNull();

        await choose(user, form, /^Provider/, 'Healthchecks — detects silence');
        expect(within(form).queryByText(/cannot tell you when something fails to happen/i)).toBeNull();
        expect(within(form).getByRole('button', { name: /^Watches/ })).toBeInTheDocument();
        expect(within(form).queryByRole('button', { name: /^Send at/ })).toBeNull();
        expect(within(form).queryByRole('checkbox', { name: /also send upgrade notices/i })).toBeNull();
        expect(within(form).getByText('/fail')).toBeInTheDocument();
    });

    it('captions every field of Add a target in one style: sentence case, none in capitals', async () => {
        const user = userEvent.setup();
        renderPhone();
        const form = await openSheet(user);
        await choose(user, form, /^Provider/, 'Webhook');

        const captions = ['Provider', 'URL (the webhook)', 'Send at'].map((name) => within(form).getByText(name));
        for (const caption of captions) {
            expect(caption.tagName).toBe('LABEL');
            expect(caption).toHaveClass('font-medium', 'text-text-muted');
            expect(caption).not.toHaveClass('uppercase');
        }
        expect(captions[0]!.className).toBe(captions[1]!.className);
        expect(captions[2]!.className).toBe(captions[1]!.className);
    });

    it('marks a job already watched in the Watches list, as the desktop\'s select does', async () => {
        const user = userEvent.setup();
        const { stub } = renderSystem({ entries: ['/system?tab=notifications'], component: SystemPhone });
        answer(stub, { coverage: { backup: true, snapshot: false } });
        const form = await openSheet(user);
        await choose(user, form, /^Provider/, 'Healthchecks — detects silence');

        await user.click(within(form).getByRole('button', { name: /^Watches/ }));
        const picker = await screen.findByRole('dialog', { name: 'Watches' });
        expect(within(picker).getByRole('button', { name: 'backup (already watched)' })).toBeInTheDocument();
        expect(within(picker).getByRole('button', { name: 'snapshot' })).toBeInTheDocument();
    });

    it('closes when the add has gone through, and asks for the targets again', async () => {
        const user = userEvent.setup();
        const { stub } = renderPhone();
        const form = await openSheet(user);
        await choose(user, form, /^Provider/, 'Webhook');
        await user.type(within(form).getByLabelText(/^URL/), 'https://hook.invalid/a');
        const before = stub.callsTo('GET', /subscribers$/).length;

        await user.click(within(form).getByRole('button', { name: 'Add target' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a target' })).toBeNull());
        await waitFor(() => expect(stub.callsTo('GET', /subscribers$/).length).toBeGreaterThan(before));
    });

    it('keeps the sheet and what was typed, and prints the refusal, when the add is refused', async () => {
        const user = userEvent.setup();
        const { stub } = renderPhone();
        stub.on('POST', /^\/api\/admin\/notifications\/subscribers$/, problem(422, 'That URL was refused.'));
        const form = await openSheet(user);
        await choose(user, form, /^Provider/, 'Webhook');
        await user.type(within(form).getByLabelText(/^URL/), 'https://hook.invalid/a');

        await user.click(within(form).getByRole('button', { name: 'Add target' }));

        expect(await within(form).findByRole('alert')).toHaveTextContent('That URL was refused.');
        expect(screen.getByRole('dialog', { name: 'Add a target' })).toBeInTheDocument();
        expect(within(form).getByLabelText(/^URL/)).toHaveValue('https://hook.invalid/a');
        expect(within(form).getByRole('button', { name: 'Add target' })).toBeEnabled();
    });

    it('keeps the job picked for a heartbeat provider while another provider is looked at, as the desktop\'s form does', async () => {
        const user = userEvent.setup();
        renderPhone();
        const form = await openSheet(user);
        await choose(user, form, /^Provider/, 'Healthchecks — detects silence');
        await choose(user, form, /^Watches/, 'backup');

        await choose(user, form, /^Provider/, 'Webhook');
        await choose(user, form, /^Provider/, 'Healthchecks — detects silence');

        // A captioned picker row is named by its caption; the value it shows is its description.
        expect(within(form).getByRole('button', { name: /^Watches/ })).toHaveAccessibleDescription(/backup/);
    });
});

describe('what an add sends', () => {
    it('is, for a heartbeat target, what the desktop sends: the job and the default floor', async () => {
        const scenario: Scenario = { provider: 'healthchecks', url: 'https://hc.invalid/abc', watches: 'backup' };

        const phone = await phoneBody(scenario);
        const desktop = await desktopBody(scenario);

        expect(phone).toEqual({
            subscriberKey: 'healthchecks', url: 'https://hc.invalid/abc', minSeverity: 'warning', monitors: 'backup',
        });
        expect(phone).toEqual(desktop);
    });

    it('is, for a heartbeat target whose provider was switched away and back, what the desktop sends: the job kept', async () => {
        const scenario: Scenario = {
            provider: 'healthchecks', url: 'https://hc.invalid/abc', watches: 'backup', switchAwayAndBack: true,
        };

        const phone = await phoneBody(scenario);
        const desktop = await desktopBody(scenario);

        expect(phone).toEqual({
            subscriberKey: 'healthchecks', url: 'https://hc.invalid/abc', minSeverity: 'warning', monitors: 'backup',
        });
        expect(phone).toEqual(desktop);
    });

    it('is, for a message target, what the desktop sends: no topic filter unless upgrade notices are ticked', async () => {
        const scenario: Scenario = { provider: 'webhook', url: 'https://hook.invalid/abc', sendAt: 'critical' };

        const phone = await phoneBody(scenario);
        const desktop = await desktopBody(scenario);

        expect(phone).toEqual({ subscriberKey: 'webhook', url: 'https://hook.invalid/abc', minSeverity: 'critical' });
        expect(phone).toEqual(desktop);
    });

    it('sends the whole topic list, upgrade included, when upgrade notices are ticked, as the desktop does', async () => {
        const scenario: Scenario = { provider: 'webhook', url: 'https://hook.invalid/abc', sendAt: 'info', upgradeNotices: true };

        const phone = await phoneBody(scenario) as { topics: string[] };
        const desktop = await desktopBody(scenario);

        expect(phone.topics).toHaveLength(7);
        expect(phone.topics).toEqual(expect.arrayContaining(ALL_TOPICS));
        expect(phone).toEqual(desktop);
    });

    it('sends the default floor for a heartbeat target even after a stricter one was picked for a message provider', async () => {
        const user = userEvent.setup();
        const { stub } = renderPhone();
        const form = await openSheet(user);
        await choose(user, form, /^Provider/, 'Webhook');
        await choose(user, form, /^Send at/, 'Only problems needing attention');
        await choose(user, form, /^Provider/, 'Healthchecks — detects silence');
        await choose(user, form, /^Watches/, 'backup');
        await user.type(within(form).getByLabelText(/^URL/), 'https://hc.invalid/abc');

        await user.click(within(form).getByRole('button', { name: 'Add target' }));

        await waitFor(() => expect(stub.callsTo('POST', /subscribers$/)).toHaveLength(1));
        expect(stub.callsTo('POST', /subscribers$/)[0]!.body).toMatchObject({ minSeverity: 'warning', monitors: 'backup' });
    });
});
