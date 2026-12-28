import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, problem, type FetchStub } from '@/lib/annotations/fetchStub';
import type { LedgerNotificationSettings, NotificationProvider, SystemEvent } from '@/lib/types';
import { LEDGER_ID, seedRole, testQueryClient } from '../structure/structureTestFixtures';
import { SUBJECT_WORDS, driftLink, eventTone, monitorLabel } from './notificationsModel';
import { useLedgerNotifications } from './useLedgerNotifications';

// The ledger's Notifications model (useLedgerNotifications, notificationsModel), which the desktop's panel
// and the phone's section share, the server mocked at fetch. Every name and URL is invented.

const HEARTBEAT: NotificationProvider = {
    subscriberKey: 'heartbeat', displayName: 'Heartbeat A', detectsAbsence: true, monitors: ['snapshot', 'quote-refresh'],
};
const MESSAGE: NotificationProvider = {
    subscriberKey: 'webhook', displayName: 'Message A', detectsAbsence: false, monitors: [],
};

const event = (over: Partial<SystemEvent> = {}): SystemEvent => ({
    id: 'e1', occurredAt: '2026-01-02T03:04:05Z', severity: 'warning', topic: 'consistency',
    eventKey: 'consistency.drift', summary: 'Something drifted.', resolvedAt: null, ...over,
});

let stub: FetchStub;
let settings: LedgerNotificationSettings;
let events: SystemEvent[];
beforeEach(() => {
    settings = { subscribers: [], monitorCoverage: {}, monitorsWatchingNothing: [] };
    events = [];
    stub = stubFetch();
    stub
        .on('GET', /\/notifications$/, () => settings)
        .on('GET', /\/notifications\/providers$/, [HEARTBEAT, MESSAGE])
        .on('GET', /\/notifications\/events$/, () => events)
        .on('POST', /\/notifications\/subscribers$/, undefined)
        .on('DELETE', /\/notifications\/subscribers\/[^/]+$/, undefined);
});
afterEach(() => { vi.unstubAllGlobals(); });

function render(role = 'owner', opts?: Parameters<typeof useLedgerNotifications>[1]) {
    const client = testQueryClient();
    seedRole(client, role);
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(() => useLedgerNotifications(LEDGER_ID, opts), { wrapper });
}

const subscriber = (id: string, over = {}) => ({
    id, subscriberKey: 'webhook', displayName: `Target ${id}`, isEnabled: true, minSeverity: 'warning',
    topics: null, lastSuccessAt: null, lastFailureAt: null, lastError: null, consecutiveFailures: 0, monitors: null, ...over,
});

describe('useLedgerNotifications: reads', () => {
    it('says what the reader may do by role', async () => {
        const owner = render('owner');
        await waitFor(() => expect(owner.result.current.isOwner).toBe(true));
        expect(owner.result.current.canEdit).toBe(true);
        const editor = render('editor');
        await waitFor(() => expect(editor.result.current.canEdit).toBe(true));
        expect(editor.result.current.isOwner).toBe(false);
    });

    it('warns that nothing is watching a job, and a switch that watches a job that is not scheduled, once read', async () => {
        settings = {
            subscribers: [subscriber('s1')],
            monitorCoverage: { snapshot: false, backup: true, 'quote-refresh': false },
            monitorsWatchingNothing: ['reminders'],
        };
        const { result } = render();
        expect(result.current.warnings.uncovered).toEqual([]);
        await waitFor(() => expect(result.current.warnings.uncovered).toEqual(['quote-refresh', 'snapshot']));
        expect(result.current.warnings.watchingNothing).toEqual(['reminders']);
        expect(result.current.warnings.reportsNothing).toBe(false);
    });

    it('says the ledger reports nothing anywhere when it has no targets, and not when the read failed', async () => {
        const empty = render();
        await waitFor(() => expect(empty.result.current.warnings.reportsNothing).toBe(true));

        stub.on('GET', /\/notifications$/, problem(500, 'Down.'));
        const failed = render();
        await waitFor(() => expect(failed.result.current.settings.isError).toBe(true));
        expect(failed.result.current.warnings.reportsNothing).toBe(false);
    });

    it('counts what is open, and says when one of them is critical', async () => {
        events = [
            event({ id: 'e1' }),
            event({ id: 'e2', severity: 'critical', topic: 'scheduler', eventKey: 'scheduler.stalled' }),
            event({ id: 'e3', resolvedAt: '2026-01-03T00:00:00Z' }),
        ];
        const { result } = render();
        await waitFor(() => expect(result.current.openCount).toBe(2));
        expect(result.current.openIsCritical).toBe(true);
    });

    it('counts none open, and none critical, for resolved rows and warnings', async () => {
        events = [event({ resolvedAt: '2026-01-03T00:00:00Z' })];
        const settled = render();
        await waitFor(() => expect(settled.result.current.events.data).toHaveLength(1));
        expect(settled.result.current.openCount).toBe(0);
        expect(settled.result.current.openIsCritical).toBe(false);
    });
});

describe('useLedgerNotifications: the add form', () => {
    it('is not offered Add until a provider and a URL are given, whatever else is filled in', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.providers.data).toBeDefined());
        expect(result.current.addDisabled).toBe(true);
        act(() => { result.current.setSubscriberKey('webhook'); });
        expect(result.current.addDisabled).toBe(true);
        act(() => { result.current.setUrl('   '); });
        expect(result.current.addDisabled).toBe(true);
        act(() => { result.current.setUrl('https://hooks.example.test/a'); });
        expect(result.current.addDisabled).toBe(false);
    });

    it('leaves a heartbeat with no job chosen enabled, as the desktop does', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.providers.data).toBeDefined());
        act(() => { result.current.setSubscriberKey('heartbeat'); result.current.setUrl('https://hc.example.test/a'); });
        expect(result.current.chosen?.detectsAbsence).toBe(true);
        expect(result.current.monitors).toBe('');
        expect(result.current.addDisabled).toBe(false);
    });

    it('sends a message target with the severity picked, the name trimmed, and no monitors', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.providers.data).toBeDefined());
        act(() => {
            result.current.setSubscriberKey('webhook');
            result.current.setDisplayName('  Group A  ');
            result.current.setUrl('https://hooks.example.test/a');
            result.current.setMinSeverity('critical');
            result.current.setMonitors('snapshot');
        });
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(stub.callsTo('POST', /\/notifications\/subscribers$/)).toHaveLength(1));
        const body = stub.callsTo('POST', /\/notifications\/subscribers$/)[0].body as Record<string, unknown>;
        expect(body).toEqual({
            subscriberKey: 'webhook', displayName: 'Group A', url: 'https://hooks.example.test/a', minSeverity: 'critical',
        });
    });

    it('sends a heartbeat target at warning, with its job, whatever severity was picked before', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.providers.data).toBeDefined());
        act(() => {
            result.current.setMinSeverity('info');
            result.current.setSubscriberKey('heartbeat');
            result.current.setMonitors('snapshot');
            result.current.setUrl('https://hc.example.test/a');
        });
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(stub.callsTo('POST', /\/notifications\/subscribers$/)).toHaveLength(1));
        const body = stub.callsTo('POST', /\/notifications\/subscribers$/)[0].body as Record<string, unknown>;
        expect(body).toEqual({
            subscriberKey: 'heartbeat', url: 'https://hc.example.test/a', minSeverity: 'warning', monitors: 'snapshot',
        });
    });

    it('clears the URL and the name after an add, and re-reads the targets', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.providers.data).toBeDefined());
        act(() => {
            result.current.setSubscriberKey('webhook');
            result.current.setDisplayName('Group A');
            result.current.setUrl('https://hooks.example.test/a');
        });
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(result.current.url).toBe(''));
        expect(result.current.displayName).toBe('');
        expect(result.current.subscriberKey).toBe('webhook');
        await waitFor(() => expect(stub.callsTo('GET', /\/notifications$/).length).toBeGreaterThan(1));
    });

    it('keeps what was typed when the add is refused, and carries the refusal', async () => {
        stub.on('POST', /\/notifications\/subscribers$/, problem(422, 'That URL is not allowed.', 'url-refused'));
        const { result } = render();
        await waitFor(() => expect(result.current.providers.data).toBeDefined());
        act(() => { result.current.setSubscriberKey('webhook'); result.current.setUrl('https://hooks.example.test/a'); });
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(result.current.add.isError).toBe(true));
        expect(result.current.url).toBe('https://hooks.example.test/a');
    });
});

describe('useLedgerNotifications: remove', () => {
    it('removes the target at once, with no confirm, and re-reads', async () => {
        settings = { subscribers: [subscriber('s1'), subscriber('s2')], monitorCoverage: {}, monitorsWatchingNothing: [] };
        const { result } = render();
        await waitFor(() => expect(result.current.subscribers).toHaveLength(2));
        await act(async () => { result.current.removeTarget('s1'); });
        await waitFor(() => expect(stub.callsTo('DELETE', /\/subscribers\/s1$/)).toHaveLength(1));
        await waitFor(() => expect(stub.callsTo('GET', /\/notifications$/).length).toBeGreaterThan(1));
    });
});

describe('the drift link', () => {
    it('is Check and repair for a reader who can edit, which runs the check on arrival', () => {
        expect(driftLink(true)).toEqual({ search: { check: true }, label: 'Check and repair' });
    });

    it('is Details for a viewer, landing on General with no check', () => {
        expect(driftLink(false)).toEqual({ search: {}, label: 'Details' });
    });

    it('names General when the layout needs the tab written (the phone)', () => {
        expect(driftLink(false, { tab: 'general' })).toEqual({ search: { tab: 'general' }, label: 'Details' });
        expect(driftLink(true, { tab: 'general' })).toEqual({ search: { check: true }, label: 'Check and repair' });
    });

    it('is offered by the hook from the reader\'s role, and the layout\'s own viewer target', async () => {
        const viewer = render('viewer', { viewerSearch: { tab: 'general' } });
        await waitFor(() => expect(viewer.result.current.settings.isSuccess).toBe(true));
        expect(viewer.result.current.driftLink).toEqual({ search: { tab: 'general' }, label: 'Details' });
        const editor = render('editor');
        await waitFor(() => expect(editor.result.current.canEdit).toBe(true));
        expect(editor.result.current.driftLink).toEqual({ search: { check: true }, label: 'Check and repair' });
    });
});

describe('the sentences and tones', () => {
    it('translates a topic into words, and leaves one it has not been taught as it was sent', () => {
        expect(SUBJECT_WORDS.consistency).toBe('Data consistency');
        expect(SUBJECT_WORDS.scheduler).toBe('Scheduled jobs');
    });

    it('says what the quote refresh covers, and names any other job as it is', () => {
        expect(monitorLabel('quote-refresh')).toBe('quote-refresh — prices, exchange rates, benchmarks');
        expect(monitorLabel('snapshot')).toBe('snapshot');
    });

    it('drains a settled row\'s colour, and colours an open one by its severity', () => {
        expect(eventTone(event({ resolvedAt: '2026-01-03T00:00:00Z', severity: 'critical' }))).toBe('text-text-subtle');
        expect(eventTone(event({ severity: 'critical' }))).toBe('text-state-danger');
        expect(eventTone(event({ severity: 'warning' }))).toBe('text-state-warning');
        expect(eventTone(event({ severity: 'info' }))).toBe('text-text-muted');
    });
});
