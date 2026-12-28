import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type StubbedCall } from '@/lib/annotations/fetchStub';

import { toDocument, defaultLayout } from '../dashboardLayout';
import {
    account, CHECKING, homeStub, installHomePhoneHarness, layoutWith, LEDGER, occurrence, renderHomePhone,
} from './homePhoneTestKit';
import { panelOf } from './homePhoneFixtures';

installHomePhoneHarness();

// The phone Overview's frame (ADR-0134 D2 and D3 (design decisions), C14 and C15): the page,
// mocked at fetch, through the real router. Every name and figure is invented.

const PUT = /\/preferences\/dashboard$/;
const saved = (call: StubbedCall) => ({ ...(call.body as object), updatedAt: '2026-03-12T15:00:00Z' });

describe('the frame', () => {
    it('hides the rail while it is on screen and gives it back when it goes', async () => {
        homeStub();
        const give = vi.fn();
        const hideRail = vi.fn(() => give);
        const view = renderHomePhone({ chrome: { hideRail } });
        await screen.findByRole('heading', { level: 1, name: 'Overview' });
        expect(hideRail).toHaveBeenCalledTimes(1);
        expect(give).not.toHaveBeenCalled();
        view.unmount();
        expect(give).toHaveBeenCalledTimes(1);
    });

    it('draws the ledger name in the title bar, a Menu button for the Go to sheet, and the h1 under them', async () => {
        homeStub();
        renderHomePhone();
        expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
        // The ledger's name is drawn in the bar, as plain text: it is not a second heading.
        expect(await screen.findByText('Synthetic')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Synthetic' })).toBeNull();
        const menu = screen.getByRole('button', { name: 'Menu' });
        expect(menu).toHaveClass('size-control-44px');
        expect(screen.queryByRole('dialog')).toBeNull();

        await userEvent.setup({ delay: null }).click(menu);

        expect(await screen.findByRole('dialog', { name: /go to/i })).toBeInTheDocument();
    });

    it('has exactly one level-1 heading, Overview, as the desktop page has', async () => {
        homeStub();
        renderHomePhone();
        // Anchored on the settled page: the widgets and the ledger's name have drawn.
        await panelOf(/^Cash flow/);
        await screen.findByText('Synthetic');

        const h1 = screen.getAllByRole('heading', { level: 1 });
        expect(h1.map((h) => h.textContent)).toEqual(['Overview']);
    });

    it('offers no Customise, and says where Customise is', async () => {
        homeStub();
        renderHomePhone();
        await panelOf(/^Cash flow/);
        expect(screen.queryByRole('button', { name: 'Customise' })).toBeNull();
        expect(screen.getByText('Customise the Overview on the desktop layout.')).toBeInTheDocument();
    });

    it('shows no "View only" chip to an owner, and one to a viewer', async () => {
        homeStub();
        const owner = renderHomePhone();
        await panelOf(/^Cash flow/);
        expect(screen.queryByText('View only')).toBeNull();
        owner.unmount();

        homeStub({ role: 'viewer' });
        renderHomePhone();
        await panelOf(/^Cash flow/);
        expect(await screen.findByText('View only')).toBeInTheDocument();
    });

    it('lists the visible widgets in one column, main then side, in the stored order', async () => {
        // The stored order puts the side widgets first and reverses the rest: a phone draws the
        // main column's widgets, then the side column's, each in its stored order.
        const doc = toDocument(defaultLayout());
        const reversed = { ...doc, widgets: [...doc.widgets].reverse(), updatedAt: '2026-03-01T00:00:00Z' };
        homeStub({ prefs: reversed });
        renderHomePhone();

        await panelOf(/^Cash flow/);
        const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => (h.textContent ?? '').split(' ·')[0]!.trim());
        expect(titles).toEqual(['Cash flow', 'This month', 'To review', 'Bills & income', 'Problems', 'Net worth', 'Feeds & checks']);
        expect(document.querySelectorAll('[data-column]')).toHaveLength(1);
    });

    it('leaves a hidden widget out', async () => {
        homeStub({ prefs: layoutWith({ 'cash-flow': { visible: false } }) });
        renderHomePhone();
        await panelOf(/^Net worth/);
        expect(screen.getByRole('heading', { level: 2, name: /^Net worth/ })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { level: 2, name: /^Cash flow/ })).toBeNull();
    });

    it('draws placeholders until the stored layout is read, then the widgets', async () => {
        homeStub();
        renderHomePhone();
        expect(await screen.findByLabelText('Loading the Overview')).toHaveAttribute('aria-busy', 'true');
        await panelOf(/^Cash flow/);
        expect(screen.queryByLabelText('Loading the Overview')).toBeNull();
    });

    it('shows the default with an alert and a 44px Retry when the stored layout cannot load, and writes nothing', async () => {
        const stub = homeStub({ prefs: problem(500, 'The layout could not be read.') });
        renderHomePhone();

        const alert = await screen.findByText('Your Overview layout couldn\'t load; showing the default.').then((e) => e.closest('[role="alert"]') as HTMLElement);
        expect(alert).toHaveTextContent('Your Overview layout couldn\'t load; showing the default.');
        const retry = within(alert).getByRole('button', { name: 'Retry' });
        expect(retry).toHaveClass('min-h-control-44px');
        expect(retry).toHaveClass('min-w-control-44px');
        // The default layout is drawn behind it, and a hide from there is refused.
        await panelOf(/^Cash flow/);
        await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Cash flow actions' }));
        const hide = await screen.findByRole('button', { name: /^Hide/ });
        expect(hide).toHaveAttribute('aria-disabled', 'true');
        expect(stub.callsTo('PUT', PUT)).toHaveLength(0);
    });

    it('draws the checklist in place of the widgets for a ledger with no account', async () => {
        homeStub({ accounts: [] });
        renderHomePhone();
        expect(await screen.findByRole('heading', { level: 2, name: 'Get this ledger going' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Add an account' })).toHaveClass('min-h-control-44px');
        expect(screen.queryByRole('heading', { level: 2, name: /^Cash flow/ })).toBeNull();
    });
});

describe('the attention sentence', () => {
    it('is a day line and a 44px tap row with an arrow for each thing that needs the reader', async () => {
        homeStub({
            accounts: [account({ id: CHECKING, name: 'Account A', accountType: 'bank', needsReviewCount: 3 })],
            attention: [{ ledgerId: LEDGER, severity: 'warning', count: 2 }],
            upcoming: [
                occurrence({ date: '2026-03-10', reminderId: 'late', payee: 'Payee Late' }),
                occurrence({ date: '2026-03-15', reminderId: 'soon', payee: 'Payee Soon' }),
            ],
        });
        renderHomePhone();

        const region = await screen.findByRole('region', { name: 'Overview' });
        const problems = await within(region).findByRole('button', { name: /2 problems/ });
        const review = within(region).getByRole('button', { name: '3 to review' });
        const overdue = within(region).getByRole('button', { name: '1 overdue' });
        const toPost = within(region).getByRole('button', { name: /^1 to post by/ });
        for (const row of [problems, review, overdue, toPost]) {
            expect(row).toHaveClass('h-control-44px');
            expect(within(row).getByText('→')).toHaveAttribute('aria-hidden', 'true');
        }
        expect(within(region).getByText('Thu, Mar 12')).toBeInTheDocument();
        expect(within(region).queryByText(/Nothing needs you today/)).toBeNull();
    });

    it('draws one phrase, not the desktop\'s wide sentence, at a landscape width', async () => {
        // A landscape phone is 900px wide: past the container query that makes the desktop header
        // switch to its sentence. The phone page never draws it, so each phrase appears once.
        vi.stubGlobal('innerWidth', 900);
        homeStub({ upcoming: [occurrence({ date: '2026-03-10', reminderId: 'late', payee: 'Payee Late' })] });
        renderHomePhone();

        await screen.findByRole('button', { name: '1 overdue' });
        expect(screen.getAllByRole('button', { name: '1 overdue' })).toHaveLength(1);
        expect(screen.getAllByText('Thu, Mar 12')).toHaveLength(1);
    });

    it('says a quiet day in one line with the casing of the narrow form, and what was checked', async () => {
        homeStub();
        renderHomePhone();
        expect(await screen.findByText(/^Nothing needs you today\. Consistency not checked yet\.$/)).toBeInTheDocument();
    });

    it('names when the consistency check last ran', async () => {
        homeStub({ consistency: { lastCheckedAt: new Date(2026, 2, 12, 13, 0, 0).toISOString(), healthy: true, failingProjections: [], lastRepairedAt: null } });
        renderHomePhone();
        expect(await screen.findByText(/^Nothing needs you today\. Consistency checked 2h ago\.$/)).toBeInTheDocument();
    });

    it('names each check that could not be made with a 44x44 Retry, and no count beside it', async () => {
        const stub = homeStub();
        stub.on('GET', /\/api\/ledgers\/attention$/, problem(500, 'Down.'));
        stub.on('GET', /\/accounts$/, problem(500, 'Down.'));
        stub.on('GET', /\/reminders\/upcoming$/, problem(500, 'Down.'));
        renderHomePhone();

        const region = await screen.findByRole('region', { name: 'Overview' });
        const rows = await waitFor(() => {
            const found = within(region).getAllByText(/^Couldn't check/);
            expect(found.length).toBeGreaterThanOrEqual(3);
            return found;
        });
        expect(rows.map((r) => r.textContent?.replace('Retry', '').trim()).sort()).toEqual(
            ["Couldn't check bills", "Couldn't check for problems", "Couldn't check the review queue"]);
        for (const row of rows) {
            const retry = within(row).getByRole('button', { name: 'Retry' });
            expect(retry).toHaveClass('min-h-control-44px');
            expect(retry).toHaveClass('min-w-control-44px');
        }
        // A failure never reads as "nothing needs you".
        expect(within(region).queryByText(/Nothing needs you today/)).toBeNull();
        expect(within(region).queryByRole('button', { name: /problems?$/ })).toBeNull();
    });

    it('runs the failed read again from its Retry', async () => {
        let attentionCalls = 0;
        const stub = homeStub();
        stub.on('GET', /\/api\/ledgers\/attention$/, () => {
            attentionCalls += 1;
            return attentionCalls === 1 ? problem(500, 'Down.') : [{ ledgerId: LEDGER, severity: 'warning', count: 1 }];
        });
        renderHomePhone();

        const row = (await screen.findByText(/^Couldn't check for problems/));
        await userEvent.setup({ delay: null }).click(within(row).getByRole('button', { name: 'Retry' }));

        expect(await screen.findByRole('button', { name: /1 problem$/ })).toBeInTheDocument();
        expect(attentionCalls).toBe(2);
    });
});

describe('a widget\'s head', () => {
    it('opens a sheet with the desktop menu\'s items in its words and order, and no Customise layout…', async () => {
        homeStub();
        renderHomePhone();
        await panelOf(/^Cash flow/);
        const kebab = screen.getByRole('button', { name: 'Cash flow actions' });
        expect(kebab).toHaveClass('size-control-44px');

        await userEvent.setup({ delay: null }).click(kebab);

        const sheet = await screen.findByRole('dialog', { name: 'Cash flow' });
        const items = within(sheet).getAllByRole('button').map((b) => b.textContent).filter((t) => t !== '');
        expect(items).toEqual(['Settings…', 'Hide', 'Move to other column']);
        expect(within(sheet).queryByText('Customise layout…')).toBeNull();
    });

    it('hides the widget with the PUT the desktop sends', async () => {
        const stub = homeStub();
        stub.on('PUT', PUT, saved);
        renderHomePhone();
        await panelOf(/^Cash flow/);
        const user = userEvent.setup({ delay: null });

        await user.click(screen.getByRole('button', { name: 'Cash flow actions' }));
        await user.click(await screen.findByRole('button', { name: 'Hide' }));

        await waitFor(() => expect(stub.callsTo('PUT', PUT)).toHaveLength(1));
        const body = stub.callsTo('PUT', PUT)[0]!.body as { widgets: { key: string; visible: boolean }[]; updatedAt: null };
        expect(body.widgets.find((w) => w.key === 'cash-flow')?.visible).toBe(false);
        expect(body.updatedAt).toBeNull();
        await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: /^Cash flow/ })).toBeNull());
    });

    it('moves the widget to the other column with the PUT the desktop sends', async () => {
        const stub = homeStub();
        stub.on('PUT', PUT, saved);
        renderHomePhone();
        await panelOf(/^Cash flow/);
        const user = userEvent.setup({ delay: null });

        await user.click(screen.getByRole('button', { name: 'Cash flow actions' }));
        await user.click(await screen.findByRole('button', { name: 'Move to other column' }));

        await waitFor(() => expect(stub.callsTo('PUT', PUT)).toHaveLength(1));
        const body = stub.callsTo('PUT', PUT)[0]!.body as { widgets: { key: string; column: string }[] };
        expect(body.widgets.find((w) => w.key === 'cash-flow')?.column).toBe('side');
    });

    it('opens the widget\'s settings from its sheet', async () => {
        homeStub();
        renderHomePhone();
        await panelOf(/^Cash flow/);
        const user = userEvent.setup({ delay: null });

        await user.click(screen.getByRole('button', { name: 'Cash flow actions' }));
        await user.click(await screen.findByRole('button', { name: 'Settings…' }));

        expect(await screen.findByRole('group', { name: /settings/i })).toBeInTheDocument();
    });

    it('draws the widget\'s own load failure with a 44px Retry that reads again', async () => {
        let summaries = 0;
        homeStub({
            summary: () => {
                summaries += 1;
                return problem(500, 'The report is down.');
            },
        });
        renderHomePhone();

        const widget = await panelOf(/^Cash flow/);
        const alert = await within(widget).findByRole('alert');
        expect(alert).toHaveTextContent('Couldn\'t load cash flow.');
        const retry = within(alert).getByRole('button', { name: 'Retry' });
        expect(retry).toHaveClass('min-h-control-44px');
        const before = summaries;

        await userEvent.setup({ delay: null }).click(retry);

        await waitFor(() => expect(summaries).toBeGreaterThan(before));
    });
});
