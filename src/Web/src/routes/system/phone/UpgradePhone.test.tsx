import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import { UPGRADE_QUERY_KEY } from '@/lib/api';
import { useSystemAttention } from '@/lib/useSystemAttention';
import type { UpgradeAttempt, UpgradeStatus } from '@/lib/types';

import { UpgradePanel } from '../UpgradePanel';
import { UpgradePhone } from './UpgradePhone';
import { HOST_COMMANDS_NOTE } from './upgradeNotes';
import { grabBarOf, locationOf, newQueryClient, renderSection, settleHistory } from './sysCTestKit';

// The phone's Upgrade page (ADR-0135 D1, D6): what it reads and shows of an upgrade, and the fact that
// it starts nothing and prints no host command. Its one write, Check now, is held against the desktop
// panel's request at `fetch`. Every name and address is synthetic.

const INSTALL_DIR = '/srv/coffer-a';
const HOST_NOTE = 'Run it from the host shell of Host A.';
const STATUS_ROUTE = /^\/api\/admin\/upgrade$/;
const CHECK_ROUTE = /^\/api\/admin\/upgrade\/check$/;
const ME_ROUTE = /^\/api\/auth\/me$/;
const ATTENTION_ROUTE = /^\/api\/admin\/notifications\/attention$/;
const DESK_ONLY_FOOT = 'Start an upgrade, and change its settings, on the desktop layout.';

function status(over: Partial<UpgradeStatus> = {}): UpgradeStatus {
    return {
        installed: '0.128.1',
        inAppEnabled: true,
        autoCheck: false,
        privateRepo: false,
        tokenStored: false,
        repository: 'example/coffer-a',
        installDir: INSTALL_DIR,
        hostNote: HOST_NOTE,
        host: { state: 'running', at: '2026-10-31T12:00:00Z' },
        latest: {
            version: '0.129.0',
            notes: 'Example note.',
            url: 'https://github.com/example/coffer-a/releases/tag/v0.129.0',
            publishedAt: '2026-10-28T09:00:00Z',
        },
        checkedAt: '2026-10-31T10:00:00Z',
        checkError: null,
        updateAvailable: true,
        canStart: true,
        cannotStartReason: null,
        attempt: null,
        ...over,
    };
}

function attempt(over: Partial<UpgradeAttempt> = {}): UpgradeAttempt {
    return {
        from: '0.128.1', to: '0.129.0', phase: 'started', startedAtUtc: '2026-10-31T11:55:00Z',
        message: null, changed: false, ...over,
    };
}

const ACTIVE = status({ attempt: attempt({ phase: 'started' }) });

function stubUpgrade(answer: UpgradeStatus | (() => unknown) = status()): FetchStub {
    return stubFetch().on('GET', STATUS_ROUTE, typeof answer === 'function' ? answer : () => answer);
}

beforeEach(() => {
    sessionStorage.clear();
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    cleanup();
    // A closed sheet gives its history entry back a moment later.
    await settleHistory();
    window.history.replaceState(null, '', '/');
});

async function openPage(answer?: UpgradeStatus | (() => unknown)) {
    const stub = stubUpgrade(answer);
    const rendered = await renderSection(<UpgradePhone />);
    return { stub, ...rendered };
}

/** Whatever of the page's text could be a host command: the install directory or the host's own note. */
function hostCommandText() {
    return screen.queryByText(new RegExp(`${INSTALL_DIR}|${HOST_NOTE}|docker compose|upgrade\\.sh`, 'i'));
}

const writes = (stub: FetchStub) => stub.calls.filter((c) => c.method !== 'GET');

/** Hands the open page a new answer, as a poll would. */
async function answerWith(queryClient: QueryClient, next: UpgradeStatus) {
    await act(async () => { queryClient.setQueryData(UPGRADE_QUERY_KEY, next); });
}

describe('UpgradePhone: the release', () => {
    it('shows the installed and the latest version, when it was checked, and the steps an upgrade takes', async () => {
        await openPage();

        expect(await screen.findByText('Update available')).toBeInTheDocument();
        expect(screen.getByText('0.128.1')).toBeInTheDocument();
        expect(screen.getByText('0.129.0')).toBeInTheDocument();
        expect(screen.getByText(/^Last checked .* · published /)).toBeInTheDocument();
        expect(screen.getByText('What happens when you upgrade')).toBeInTheDocument();
        const list = screen.getByText('What happens when you upgrade').parentElement!.querySelector('ol')!;
        expect(within(list).getAllByRole('listitem')).toHaveLength(3);
        expect(within(list).getByText(/before upgrade 0\.128\.1 to 0\.129\.0/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Release page on GitHub' }))
            .toHaveAttribute('href', 'https://github.com/example/coffer-a/releases/tag/v0.129.0');
    });

    it('draws no way to start an upgrade, no settings and no host command, and says where those are', async () => {
        const { stub } = await openPage();
        // The release card is the anchor: what would be absent would sit beside it.
        await screen.findByText('Update available');

        // Exactly two controls: the check and the notes. Neither starts anything.
        expect(screen.getAllByRole('button')).toHaveLength(2);
        expect(screen.getByRole('button', { name: 'Check now' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Release notes' })).toBeInTheDocument();
        expect(screen.queryAllByRole('textbox')).toHaveLength(0);
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
        expect(screen.queryAllByRole('switch')).toHaveLength(0);
        expect(screen.queryByText(/type the|typed|upgrade now|start the upgrade/i)).toBeNull();
        expect(hostCommandText()).toBeNull();
        expect(writes(stub)).toEqual([]);

        expect(screen.getByText(DESK_ONLY_FOOT)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /change the layout in system, appearance/i }))
            .toHaveAttribute('href', '/system?tab=appearance');
    });

    it('says an install with no check yet is not checked, and one that is current is up to date', async () => {
        await openPage(status({ latest: null, checkedAt: null, updateAvailable: false }));
        expect(await screen.findByText('Not checked yet')).toBeInTheDocument();
        expect(screen.getByText('Press Check now to look for a release.')).toBeInTheDocument();
        expect(screen.queryByText('What happens when you upgrade')).toBeNull();
        cleanup();

        await openPage(status({ updateAvailable: false }));
        expect(await screen.findByText('Up to date')).toBeInTheDocument();
        expect(screen.getByText('0.128.1')).toBeInTheDocument();
        expect(screen.queryByText('What happens when you upgrade')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Release notes' })).toBeNull();
    });

    it('links the release only when it is on GitHub', async () => {
        await openPage(status({
            latest: { ...status().latest!, url: 'https://elsewhere.example/releases/v0.129.0' },
        }));
        await screen.findByText('Update available');
        expect(screen.queryByRole('link', { name: 'Release page on GitHub' })).toBeNull();
    });

    it('reads the release notes in a sheet with a grab bar, as text and never as markup, and Back closes it', async () => {
        const notes = '<img src=x onerror=alert(1)> **bold**\n' + 'A long line of notes '.repeat(12);
        await openPage(status({ latest: { ...status().latest!, notes } }));
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Release notes' }));

        const dialog = await screen.findByRole('dialog', { name: 'Release notes' });
        expect(grabBarOf(dialog)).not.toBeNull();
        const block = within(dialog).getByRole('region', { name: 'Release notes' });
        expect(block.textContent).toBe(notes);
        expect(block.querySelector('img')).toBeNull();
        // It wraps to the width, as the desktop's notes do; there is nothing to scroll sideways.
        expect(block).toHaveClass('whitespace-pre-wrap');

        await pressBack();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('draws no Release notes row where the release has no notes', async () => {
        await openPage(status({ latest: { ...status().latest!, notes: '' } }));
        await screen.findByText('Update available');
        expect(screen.queryByRole('button', { name: 'Release notes' })).toBeNull();
    });

    it('shows what the status read says when it fails, and still says where an upgrade is started', async () => {
        await openPage(() => problem(500, 'The upgrade status is unavailable.'));
        expect(await screen.findByRole('alert')).toHaveTextContent('The upgrade status is unavailable.');
        expect(screen.getByText(DESK_ONLY_FOOT)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
    });
});

describe('UpgradePhone: Check now', () => {
    it('asks the server to look, and shows the release it answers with', async () => {
        const { stub, queryClient } = await openPage();
        stub.on('POST', CHECK_ROUTE, status({
            latest: { ...status().latest!, version: '0.130.0' },
        }));
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Check now' }));

        expect(await screen.findByText('0.130.0')).toBeInTheDocument();
        expect(writes(stub).map((c) => `${c.method} ${c.path}`)).toEqual(['POST /api/admin/upgrade/check']);
        expect(queryClient.getQueryData<UpgradeStatus>(UPGRADE_QUERY_KEY)?.latest?.version).toBe('0.130.0');
    });

    it('holds the button while the check runs, so one tap is one request', async () => {
        const { stub } = await openPage();
        let release: (s: UpgradeStatus) => void = () => {};
        stub.on('POST', CHECK_ROUTE, () => new Promise<UpgradeStatus>((resolve) => { release = resolve; }));
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Check now' }));
        const busy = await screen.findByRole('button', { name: 'Checking…' });
        expect(busy).toHaveAttribute('aria-disabled', 'true');
        await user.click(busy);
        expect(stub.callsTo('POST', CHECK_ROUTE)).toHaveLength(1);

        await act(async () => { release(status()); });
        expect(await screen.findByRole('button', { name: 'Check now' })).toBeInTheDocument();
    });

    it('says why a check failed, and what the last one said', async () => {
        const { stub } = await openPage(status({ checkError: 'The release host did not answer.' }));
        stub.on('POST', CHECK_ROUTE, problem(502, 'GitHub refused the check.'));
        const user = userEvent.setup();

        expect(await screen.findByText('The last check failed: The release host did not answer.')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Check now' }));

        expect(await screen.findByText('GitHub refused the check.')).toBeInTheDocument();
    });
});

describe('UpgradePhone: an attempt', () => {
    it('shows an upgrade under way as its steps, with no Check now and no host command', async () => {
        await openPage(status({ attempt: attempt({ phase: 'backing-up' }) }));

        expect(await screen.findByText('Upgrading')).toBeInTheDocument();
        const list = screen.getByRole('list', { name: 'Upgrade progress' });
        expect(within(list).getAllByRole('listitem')).toHaveLength(4);
        expect(within(list).getByText('Taking a backup and checking it')).toBeInTheDocument();
        expect(within(list).getByText('The host is upgrading.').tagName).toBe('STRONG');
        expect(screen.getByText(/Leaving this page does not stop the upgrade/)).toBeInTheDocument();
        expect(screen.queryAllByRole('button')).toHaveLength(0);
        expect(hostCommandText()).toBeNull();
    });

    it('reads the status every 3 seconds while it is under way, once per page, beside the index dot', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        let polls = 0;
        const stub = stubFetch()
            .on('GET', ME_ROUTE, { id: 'u-a', username: 'user-a', displayName: 'User A', isAdmin: true })
            .on('GET', ATTENTION_ROUTE, { worst: null, subjects: [], upgradeVersion: null })
            .on('GET', STATUS_ROUTE, () => {
                polls += 1;
                return polls <= 2 ? ACTIVE : status({ installed: '0.129.0', updateAvailable: false, attempt: attempt({ phase: 'done' }) });
            });
        // The System index draws its dot from the attention query; the page beside it must not double it.
        function IndexAndPage() {
            useSystemAttention();
            return <UpgradePhone />;
        }
        await renderSection(<IndexAndPage />);
        await screen.findByText('Upgrading');
        expect(stub.callsTo('GET', STATUS_ROUTE)).toHaveLength(1);

        await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
        expect(stub.callsTo('GET', STATUS_ROUTE)).toHaveLength(2);
        await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
        expect(stub.callsTo('GET', STATUS_ROUTE)).toHaveLength(3);

        // The finish stops the polling; the result is the page's.
        expect(await screen.findByRole('status')).toHaveTextContent('Coffer is now on 0.129.0.');
        await act(async () => { await vi.advanceTimersByTimeAsync(9300); });
        expect(stub.callsTo('GET', STATUS_ROUTE)).toHaveLength(3);
        // The dot's own read was made once and is not polled; the finish asked for it again, once.
        expect(stub.callsTo('GET', ATTENTION_ROUTE).length).toBeLessThanOrEqual(2);
    });

    it('does not poll an install that has no attempt under way', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const stub = stubFetch().on('GET', STATUS_ROUTE, status());
        await renderSection(<UpgradePhone />);
        await screen.findByText('Update available');

        await act(async () => { await vi.advanceTimersByTimeAsync(9300); });

        expect(stub.callsTo('GET', STATUS_ROUTE)).toHaveLength(1);
    });

    it('says it is waiting for Coffer to restart when the poll goes unanswered, and sends the host commands to the desktop', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        let polls = 0;
        stubFetch().on('GET', STATUS_ROUTE, () => {
            polls += 1;
            return polls === 1 ? ACTIVE : problem(503, 'Coffer is restarting.');
        });
        await renderSection(<UpgradePhone />);
        await screen.findByText('Upgrading');

        await act(async () => { await vi.advanceTimersByTimeAsync(3100); });

        expect(await screen.findByText('Waiting for Coffer to restart')).toBeInTheDocument();
        expect(screen.getByText(HOST_COMMANDS_NOTE)).toBeInTheDocument();
        // The last answer stays on screen through the restart.
        expect(screen.getByRole('list', { name: 'Upgrade progress' })).toBeInTheDocument();
        expect(hostCommandText()).toBeNull();
    });

    it('shows a failure after the install changed as needing attention, with the backup, and no host command', async () => {
        const failed = status({
            host: { state: 'blocked', at: '2026-10-31T12:00:00Z' },
            attempt: attempt({ phase: 'failed', changed: true, message: 'The migration stopped at step 4.' }),
        });
        await openPage(failed);

        expect(await screen.findByText('Needs attention')).toBeInTheDocument();
        expect(screen.getByText('This install was changed')).toBeInTheDocument();
        expect(screen.getByText('The migration stopped at step 4.')).toBeInTheDocument();
        expect(screen.getByText('Backup')).toBeInTheDocument();
        expect(screen.getByText('before upgrade 0.128.1 to 0.129.0 (kept)')).toBeInTheDocument();
        expect(screen.getByText(HOST_COMMANDS_NOTE)).toBeInTheDocument();
        expect(hostCommandText()).toBeNull();
        // It never hides the release card: Check now stays.
        expect(screen.getByRole('button', { name: 'Check now' })).toBeInTheDocument();
    });

    it('opens Backups in place, so Back still reaches where the page was opened from', async () => {
        const failed = status({
            host: { state: 'blocked', at: '2026-10-31T12:00:00Z' },
            attempt: attempt({ phase: 'failed', changed: true }),
        });
        const { router } = await openPage(failed);
        // The System index marks the entry it opened this page from.
        await act(async () => { router.history.replace('/here', { fromIndex: 3 }); });
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Open Backups' }));

        await waitFor(() => expect(locationOf(router)).toBe('/system?tab=backups'));
        expect((router.state.location.state as { fromIndex?: number }).fromIndex).toBe(3);
    });

    it('shows a failure that changed nothing to the page that watched it, and Dismiss puts it away', async () => {
        const { queryClient } = await openPage(ACTIVE);
        await screen.findByText('Upgrading');

        await answerWith(queryClient, status({
            attempt: attempt({ phase: 'failed', changed: false, message: 'The backup could not be read back.' }),
        }));

        expect(await screen.findByText('The upgrade to 0.129.0 did not start')).toBeInTheDocument();
        expect(screen.getByText('Nothing was changed')).toBeInTheDocument();
        expect(screen.getByText('The backup could not be read back.')).toBeInTheDocument();
        expect(screen.getByText(HOST_COMMANDS_NOTE)).toBeInTheDocument();
        expect(hostCommandText()).toBeNull();

        await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(screen.queryByText('The upgrade to 0.129.0 did not start')).toBeNull();
        expect(screen.getByRole('button', { name: 'Check now' })).toBeInTheDocument();
    });

    it('does not show a failure that changed nothing to a page that did not watch it', async () => {
        await openPage(status({ attempt: attempt({ phase: 'failed', changed: false }) }));
        await screen.findByText('Update available');
        expect(screen.queryByText(/did not start/)).toBeNull();
    });

    it('shows the result to the page that watched it, and offers a reload where it is the old version', async () => {
        const { queryClient } = await openPage(ACTIVE);
        await screen.findByText('Upgrading');
        const original = window.location;
        const reload = vi.fn();
        Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
        try {
            await answerWith(queryClient, status({
                installed: '0.129.0', updateAvailable: false, attempt: attempt({ phase: 'done', to: '0.129.0' }),
            }));

            expect(await screen.findByText('Coffer is now on 0.129.0.')).toBeInTheDocument();
            expect(screen.getByText(/Upgraded from 0\.128\.1/)).toBeInTheDocument();
            expect(screen.getByText(/Coffer is still the old version here/)).toBeInTheDocument();
            await userEvent.setup().click(screen.getByRole('button', { name: 'Reload' }));
            expect(reload).toHaveBeenCalledTimes(1);
            expect(screen.getByRole('button', { name: 'Open Backups' })).toBeInTheDocument();
        } finally {
            Object.defineProperty(window, 'location', { configurable: true, value: original });
        }
    });

    it('offers no reload where the page is already the version the upgrade installed', async () => {
        const { queryClient } = await openPage(ACTIVE);
        await screen.findByText('Upgrading');

        await answerWith(queryClient, status({
            installed: __APP_VERSION__, updateAvailable: false,
            attempt: attempt({ phase: 'done', to: __APP_VERSION__ }),
        }));

        expect(await screen.findByText(`Coffer is now on ${__APP_VERSION__}.`)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
        expect(screen.queryByText(/still the old version/)).toBeNull();
    });
});

describe('UpgradePhone: the same request as the desktop panel', () => {
    it('sends Check now exactly as the desktop panel does', async () => {
        const answer = status();
        async function checkOn(draw: () => Promise<unknown>) {
            const stub = stubFetch().on('GET', STATUS_ROUTE, answer).on('POST', CHECK_ROUTE, answer);
            await draw();
            await userEvent.setup().click(await screen.findByRole('button', { name: 'Check now' }));
            await waitFor(() => expect(stub.callsTo('POST', CHECK_ROUTE)).toHaveLength(1));
            const sent = stub.callsTo('POST', CHECK_ROUTE)[0];
            cleanup();
            vi.unstubAllGlobals();
            return { path: sent.path, body: sent.body, headers: Object.fromEntries(sent.headers) };
        }

        const desktop = await checkOn(async () => {
            const queryClient = newQueryClient();
            render(
                <QueryClientProvider client={queryClient}>
                    <UpgradePanel onOpenBackups={() => {}} />
                </QueryClientProvider>,
            );
        });
        const phone = await checkOn(() => renderSection(<UpgradePhone />));

        expect(phone).toEqual(desktop);
        expect(phone.path).toBe('/api/admin/upgrade/check');
    });
});
