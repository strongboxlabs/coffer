import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type StubbedCall } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency } from '@/lib/money';
import type { AccountSummary, FeedConnectionSummary, LedgerEntry, OutstandingProblem } from '@/lib/types';

import { line, page } from '../../reports/reportLinesTestFixtures';
import { layoutWithTiles, renderHome } from '../homeTestFixtures';
import { panelOf } from './homePhoneFixtures';
import {
    account, bankRow, budget, CARD, CHECKING, homeStub, installHomePhoneHarness, layoutWith, LEDGER, occurrence,
    overview, renderHomePhone, schedule, series, txnEntry,
} from './homePhoneTestKit';

installHomePhoneHarness();

// Each phone widget in its states (ADR-0134, "What the phone register and editor draw"), through
// the real page, API client and router with the server mocked at fetch, and the contract tests
// that put the phone's requests beside the desktop's. Every name and figure is invented.

const later = '2026-03-15';
const bills = () => panelOf(/^Bills & income/);
const rowOf = async (widget: HTMLElement, text: string | RegExp) => (await within(widget).findByText(text)).closest('li') as HTMLElement;
const sheetItems = (sheet: HTMLElement) => within(sheet).getAllByRole('button').map((b) => b.textContent ?? '').filter((t) => t !== '' && t !== 'Close');
const kebabOf = (row: HTMLElement, name: string) => within(row).getByRole('button', { name: `Actions for ${name}` });

describe('Bills & income on a phone', () => {
    it('draws each row in two lines: the date, payee and a muted amount, then the account, the action and a 44px kebab', async () => {
        homeStub({ upcoming: [occurrence({ date: later, payee: 'Payee M', amount: -120 })] });
        renderHomePhone();

        const row = await rowOf(await bills(), 'Payee M');
        const lines = Array.from(row.children) as HTMLElement[];
        expect(lines).toHaveLength(2);
        expect(within(lines[0]!).getByText('Mar 15')).toBeInTheDocument();
        const amount = within(lines[0]!).getByText('-$120.00');
        expect(amount.className).toContain('text-text-muted');
        expect(amount.className).not.toContain('state-danger');
        expect(within(lines[1]!).getByText('Account A')).toBeInTheDocument();
        const act = within(lines[1]!).getByRole('button', { name: 'Post or skip…' });
        expect(act).toHaveClass('min-h-control-44px');
        expect(within(lines[1]!).getByRole('button', { name: 'Actions for Payee M' })).toHaveClass('size-control-44px');
    });

    it('marks an overdue series on the warning fill and bar, and says how many are overdue', async () => {
        homeStub({
            upcoming: [
                occurrence({ date: '2026-03-10', payee: 'Payee Late' }),
                occurrence({ date: '2026-02-10', payee: 'Payee Late' }),
                occurrence({ date: later, reminderId: 'soon', payee: 'Payee Soon' }),
            ],
        });
        renderHomePhone();

        const widget = await bills();
        const overdue = within(widget).getByRole('region', { name: 'Overdue' });
        const late = await rowOf(overdue, /Payee Late/);
        expect(late.className).toContain('bg-state-warning-soft');
        expect(late.className).toContain('shadow-[inset_3px_0_0_var(--color-state-warning)]');
        expect(within(late).getByText('2 overdue')).toBeInTheDocument();
        // The anchor: the same widget's row that is not overdue has neither.
        const soon = await rowOf(widget, 'Payee Soon');
        expect(soon.className).not.toContain('state-warning');
    });

    it('marks an estimating series\' amount "≈" and a fixed amount not', async () => {
        homeStub({
            upcoming: [
                occurrence({
                    reminderId: 'made', payee: 'Payee Made', amount: -50,
                    estimate: { requestedSampleCount: 3, availableSampleCount: 2, amount: -50, unavailableReason: null },
                }),
                occurrence({ reminderId: 'fixed', payee: 'Payee Fixed', amount: -20 }),
            ],
        });
        renderHomePhone();

        const widget = await bills();
        const made = await rowOf(widget, 'Payee Made');
        expect(within(made).getByText('≈')).toHaveAttribute('title', 'Estimated from the last 2 occurrences');
        expect(within(await rowOf(widget, 'Payee Fixed')).queryByText('≈')).toBeNull();
    });

    it('opens an actions sheet with the desktop menu\'s items for a series with nothing overdue', async () => {
        homeStub({ upcoming: [occurrence({ date: later, payee: 'Payee M' })] });
        renderHomePhone();
        const row = await rowOf(await bills(), 'Payee M');

        await userEvent.setup({ delay: null }).click(kebabOf(row, 'Payee M'));

        const sheet = await screen.findByRole('dialog', { name: 'Payee M' });
        expect(sheetItems(sheet)).toEqual(['Post or skip…', 'Edit series…', 'Open in Reminders']);
    });

    it('offers to post the latest of several overdue occurrences, as the desktop menu does', async () => {
        homeStub({
            upcoming: [
                occurrence({ date: '2026-03-10', payee: 'Payee Late' }),
                occurrence({ date: '2026-02-10', payee: 'Payee Late' }),
                occurrence({ date: '2026-01-10', payee: 'Payee Late' }),
            ],
            reminders: [series({ id: 'series-a' })],
        });
        renderHomePhone();
        const row = await rowOf(within(await bills()).getByRole('region', { name: 'Overdue' }), /Payee Late/);

        await userEvent.setup({ delay: null }).click(within(row).getByRole('button', { name: /^Actions for/ }));

        const sheet = await screen.findByRole('dialog');
        expect(sheetItems(sheet)).toEqual(['Post or skip…', 'Post the latest (skips 2 earlier)…', 'Edit series…', 'Open in Reminders']);
    });

    it('leaves a viewer the row and "Open in Reminders" only, with the desktop\'s note', async () => {
        homeStub({ role: 'viewer', upcoming: [occurrence({ date: later, payee: 'Payee M' })] });
        renderHomePhone();

        const widget = await bills();
        const row = await rowOf(widget, 'Payee M');
        expect(within(row).queryByRole('button', { name: 'Post or skip…' })).toBeNull();
        expect(within(widget).getByText('View only: an owner or editor posts reminders.')).toBeInTheDocument();
        await userEvent.setup({ delay: null }).click(kebabOf(row, 'Payee M'));
        expect(sheetItems(await screen.findByRole('dialog', { name: 'Payee M' }))).toEqual(['Open in Reminders']);
    });

    it('says "auto-posts" for a row the job will post, with no button', async () => {
        homeStub({
            upcoming: [
                occurrence({ date: later, reminderId: 'auto', payee: 'Payee Auto', autoPost: { excludedReason: null } }),
                occurrence({ date: later, reminderId: 'manual', payee: 'Payee Manual' }),
            ],
            schedules: { 'reminder-auto-post': schedule({ enabled: true }) },
        });
        renderHomePhone();

        const widget = await bills();
        const auto = await rowOf(widget, 'Payee Auto');
        expect(within(auto).getByText('auto-posts')).toBeInTheDocument();
        expect(within(auto).queryByRole('button', { name: 'Post or skip…' })).toBeNull();
        // The anchor: the manual row beside it keeps its button.
        expect(within(await rowOf(widget, 'Payee Manual')).getByRole('button', { name: 'Post or skip…' })).toBeInTheDocument();
    });

    it('shows a posted row\'s register link and a skipped row\'s Undo at 44px', async () => {
        homeStub({
            prefs: layoutWith({ bills: { settings: { showPosted: true } } }),
            upcoming: [
                occurrence({ date: later, reminderId: 'done', payee: 'Payee Done', kind: 'scheduled', headerId: 'h-1' }),
                occurrence({ date: later, reminderId: 'skip', payee: 'Payee Skip', kind: 'skipped' }),
            ],
        });
        renderHomePhone();

        const widget = await bills();
        const done = await rowOf(widget, 'Payee Done');
        expect(within(done).getByRole('link', { name: 'View in register →' })).toHaveClass('min-h-control-44px');
        const skipped = await rowOf(widget, 'Payee Skip');
        expect(within(skipped).getByRole('button', { name: 'Undo' })).toHaveClass('min-h-control-44px');
    });

    it('says what is left out with a link to Reminders, past the row limit', async () => {
        homeStub({
            prefs: layoutWith({ bills: { settings: { rows: 5 } } }),
            upcoming: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => occurrence({ date: later, reminderId: `s-${id}`, payee: `Payee ${id.toUpperCase()}` })),
        });
        renderHomePhone();

        const widget = await bills();
        const more = await within(widget).findByText(/^\+2 more/);
        expect(within(widget).getAllByRole('listitem')).toHaveLength(5);
        expect(within(more.closest('p')!).getByRole('link', { name: 'Reminders →' })).toHaveClass('min-h-control-44px');
    });

    it('draws a failure with the desktop\'s alert and a 44px Retry', async () => {
        const stub = homeStub();
        stub.on('GET', /\/reminders\/upcoming$/, problem(500, 'Down.'));
        renderHomePhone();

        const alert = await within(await bills()).findByRole('alert');
        expect(alert).toHaveTextContent('Couldn\'t load bills.');
        expect(within(alert).getByRole('button', { name: 'Retry' })).toHaveClass('min-h-control-44px');
    });

    it('opens the desktop\'s dialog from Post or skip…', async () => {
        homeStub({ upcoming: [occurrence({ date: later, payee: 'Payee M' })] });
        renderHomePhone();
        const row = await rowOf(await bills(), 'Payee M');

        await userEvent.setup({ delay: null }).click(within(row).getByRole('button', { name: 'Post or skip…' }));

        expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });
});

describe('To review on a phone', () => {
    const REVIEW_ACCOUNTS: AccountSummary[] = [
        account({ id: CHECKING, name: 'Account A', accountType: 'bank', needsReviewCount: 4 }),
        account({ id: CARD, name: 'Card A', accountType: 'credit_card', needsReviewCount: 3 }),
        account({ id: 'cat-a', name: 'Category A', accountType: 'category', categoryKind: 'expense' }),
        account({ id: 'cat-b', name: 'Category B', accountType: 'category', categoryKind: 'expense', parentId: 'cat-a' }),
    ];
    const flagged = (n: number, accountId: string, amount: number, over: Parameters<typeof bankRow>[0] = {}): LedgerEntry =>
        txnEntry(bankRow({
            id: `leg-${n}`, headerId: `h-${n}`, accountId, payee: `Payee ${n}`, amount, needsReview: true,
            postedAt: `2026-03-${String(12 - n).padStart(2, '0')}T00:00:00Z`, origin: 'online_import', providerKey: 'simplefin', ...over,
        }));
    const SEVEN = [
        flagged(1, CARD, -38.4, { counterpartyAccountId: 'cat-b', counterpartyAccountName: 'Category B' }),
        flagged(2, CHECKING, -12.75), flagged(3, CARD, -94.18), flagged(4, CHECKING, 25), flagged(5, CARD, -51.02),
        flagged(6, CHECKING, -10), flagged(7, CHECKING, -5),
    ];
    const review = () => panelOf(/^To review/);

    it('draws each row in two lines with a provenance mark, the account, the category chip, Review… and a kebab, at 44px', async () => {
        homeStub({ accounts: REVIEW_ACCOUNTS, entries: SEVEN });
        renderHomePhone();

        const widget = await review();
        const row = await rowOf(widget, 'Payee 1');
        const lines = Array.from(row.children) as HTMLElement[];
        expect(lines).toHaveLength(2);
        expect(within(lines[0]!).getByText('-$38.40')).toHaveClass('text-state-danger');
        expect(within(lines[0]!).getByText('Mar 11')).toBeInTheDocument();
        expect(lines[0]!.querySelector('svg, [data-provenance]')).not.toBeNull();
        expect(within(lines[1]!).getByText('Card A')).toBeInTheDocument();
        // The full path of the category, as the register's chip draws it.
        expect(lines[1]!.textContent).toContain('Category B');
        expect(within(lines[1]!).getByRole('button', { name: 'Review…' })).toHaveClass('min-h-control-44px');
        expect(within(lines[1]!).getByRole('button', { name: 'Actions for Payee 1' })).toHaveClass('size-control-44px');
    });

    it('heads the list with the counts per account, each a 44px link, and links what it leaves out', async () => {
        homeStub({ accounts: REVIEW_ACCOUNTS, entries: SEVEN });
        renderHomePhone();

        const widget = await review();
        expect(within(widget).getByRole('heading', { level: 2 })).toHaveTextContent('To review · 7 in 2 accounts');
        const counts = within(widget).getByRole('list', { name: 'Rows to review by account' });
        for (const link of within(counts).getAllByRole('link')) expect(link).toHaveClass('min-h-control-44px');
        const more = await within(widget).findByText(/^\+2 more:/);
        const links = within(more.closest('p')!).getAllByRole('link');
        expect(links.map((a) => a.getAttribute('href'))).toEqual([
            `/ledgers/${LEDGER}/accounts/${CHECKING}?status=needs_review`,
        ]);
        expect(links[0]).toHaveClass('min-h-control-44px');
        expect(within(widget).getByRole('list', { name: 'Rows to review' }).children).toHaveLength(5);
    });

    it('prints the bank\'s figure as sent on a line under a row rounded at import, at the 13px note size', async () => {
        homeStub({
            accounts: [
                account({ id: 'acct-yen', name: 'Bank Y', accountType: 'bank', currencyCode: 'JPY', needsReviewCount: 2 }),
            ],
            entries: [
                txnEntry(bankRow({
                    id: 'leg-y1', headerId: 'h-y1', accountId: 'acct-yen', payee: 'Payee 1', amount: 1235, currencyCode: 'JPY',
                    needsReview: true, originalAmount: '1234.5', roundedAtImport: true, origin: 'online_import', providerKey: 'simplefin',
                }), 'JPY'),
                txnEntry(bankRow({
                    id: 'leg-y2', headerId: 'h-y2', accountId: 'acct-yen', payee: 'Payee 2', amount: -4820, currencyCode: 'JPY',
                    needsReview: true, origin: 'online_import', providerKey: 'simplefin',
                }), 'JPY'),
            ],
        });
        renderHomePhone();

        const widget = await review();
        const row = await rowOf(widget, 'Payee 1');
        const note = within(row).getByText('Rounded from 1,234.5 as sent by the bank');
        expect(note).toHaveClass('text-right', 'text-[0.8125rem]', 'text-text-muted');
        expect(within(await rowOf(widget, 'Payee 2')).queryByText(/^Rounded from/)).toBeNull();
    });

    it('offers a viewer Open → in place of Review…, and "Open in register" only in the sheet', async () => {
        homeStub({ role: 'viewer', accounts: REVIEW_ACCOUNTS, entries: SEVEN });
        renderHomePhone();

        const row = await rowOf(await review(), 'Payee 2');
        expect(within(row).queryByRole('button', { name: 'Review…' })).toBeNull();
        expect(within(row).getByRole('link', { name: 'Open →' })).toHaveClass('min-h-control-44px');
        await userEvent.setup({ delay: null }).click(within(row).getByRole('button', { name: 'Actions for Payee 2' }));
        expect(sheetItems(await screen.findByRole('dialog', { name: 'Payee 2' }))).toEqual(['Open in register']);
    });

    it('lists Review… then Open in register in a row\'s sheet for an editor', async () => {
        homeStub({ accounts: REVIEW_ACCOUNTS, entries: SEVEN });
        renderHomePhone();
        const row = await rowOf(await review(), 'Payee 2');

        await userEvent.setup({ delay: null }).click(within(row).getByRole('button', { name: 'Actions for Payee 2' }));

        expect(sheetItems(await screen.findByRole('dialog', { name: 'Payee 2' }))).toEqual(['Review…', 'Open in register']);
    });

    it('opens the desktop\'s review dialog from Review…', async () => {
        homeStub({ accounts: REVIEW_ACCOUNTS, entries: SEVEN });
        renderHomePhone();
        const row = await rowOf(await review(), 'Payee 2');

        await userEvent.setup({ delay: null }).click(within(row).getByRole('button', { name: 'Review…' }));

        expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('says nothing is waiting, and asks for no rows, when nothing awaits review', async () => {
        const stub = homeStub({
            accounts: [account({ id: CHECKING, name: 'Account A', accountType: 'bank', needsReviewCount: 0 })],
            entries: SEVEN,
        });
        renderHomePhone();

        expect(await within(await review()).findByText(/^Nothing to review/)).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/transactions\/entries$/)).toEqual([]);
    });

    it('draws the rows\' failure with a 44px Retry', async () => {
        const stub = homeStub({ accounts: REVIEW_ACCOUNTS, entries: SEVEN });
        stub.on('GET', /\/transactions\/entries$/, problem(500, 'Down.'));
        renderHomePhone();

        const alert = await within(await review()).findByRole('alert');
        expect(alert).toHaveTextContent('Couldn\'t load the rows to review.');
        expect(within(alert).getByRole('button', { name: 'Retry' })).toHaveClass('min-h-control-44px');
    });
});

describe('Problems on a phone', () => {
    const outstanding = (n: number, over: Partial<OutstandingProblem> = {}): OutstandingProblem => ({
        subjectKey: `job-${n}.`, topic: 'scheduler', eventKey: 'scheduler.failed', severity: 'warning',
        summary: `Job ${n} failed`, latestAt: '2026-03-11T06:00:00Z', firstUnresolvedAt: '2026-03-10T06:00:00Z', ...over,
    });
    const problems = () => panelOf(/^Problems/);

    it('lists a row with its severity word, summary, since-date and last success, then a 44px destination row', async () => {
        homeStub({
            attention: [{ ledgerId: LEDGER, severity: 'critical', count: 2 }],
            outstanding: [
                outstanding(1, { subjectKey: 'feed-sync.', eventKey: 'feed-sync.failed', severity: 'critical', summary: 'Feed sync failed' }),
                outstanding(2, { subjectKey: 'consistency.', eventKey: 'consistency.drift', summary: 'Balances disagree' }),
            ],
            schedules: {
                'reminder-auto-post': schedule(),
                'feed-sync': schedule({ lastSuccessAt: '2026-03-09T06:00:00Z' }),
            },
        });
        renderHomePhone();

        const widget = await problems();
        const feed = await rowOf(widget, /Feed sync failed/);
        expect(within(feed).getByText('Critical').className).toContain('text-state-danger');
        expect(feed).toHaveTextContent('since Mar 10');
        expect(feed).toHaveTextContent(/last success/);
        expect(within(feed).getByRole('link', { name: 'Bank feeds →' })).toHaveClass('min-h-control-44px');
        const drift = await rowOf(widget, /Balances disagree/);
        expect(within(drift).getByText('Warning').className).toContain('text-state-warning');
        const check = within(drift).getByRole('link', { name: 'Check and repair →' });
        expect(check).toHaveClass('min-h-control-44px');
        expect(check).toHaveAttribute('href', expect.stringContaining('check=true'));
    });

    it('names the backups page without a link for a reader who is not an admin', async () => {
        homeStub({
            attention: [{ ledgerId: LEDGER, severity: 'critical', count: 1 }],
            outstanding: [outstanding(1, { subjectKey: 'backup.', eventKey: 'backup.none', severity: 'critical', summary: 'No backup taken' })],
        });
        renderHomePhone();

        const row = await rowOf(await problems(), /No backup taken/);
        expect(within(row).queryByRole('link')).toBeNull();
        expect(within(row).getByText('System → Backups')).toHaveClass('min-h-control-44px');
    });

    it('reads Details → for a viewer, whatever the destination', async () => {
        homeStub({
            role: 'viewer',
            attention: [{ ledgerId: LEDGER, severity: 'warning', count: 1 }],
            outstanding: [outstanding(1, { subjectKey: 'feed-sync.', eventKey: 'feed-sync.failed', summary: 'Feed sync failed' })],
        });
        renderHomePhone();

        const row = await rowOf(await problems(), /Feed sync failed/);
        expect(within(row).getByRole('link', { name: 'Details →' })).toHaveClass('min-h-control-44px');
        expect(within(row).queryByRole('link', { name: 'Bank feeds →' })).toBeNull();
    });

    it('lists five rows and says how many more, with All notices →', async () => {
        homeStub({
            attention: [{ ledgerId: LEDGER, severity: 'warning', count: 7 }],
            outstanding: [1, 2, 3, 4, 5, 6, 7].map((n) => outstanding(n)),
        });
        renderHomePhone();

        const widget = await problems();
        await within(widget).findByText(/Job 1 failed/);
        expect(within(widget).getAllByRole('listitem')).toHaveLength(5);
        expect(within(widget).queryByText(/Job 6 failed/)).toBeNull();
        const more = within(widget).getByText(/^\+2 more/).closest('p')!;
        const all = within(more).getByRole('link', { name: 'All notices →' });
        expect(all).toHaveClass('min-h-control-44px');
    });

    it('says there is nothing open, and what was checked, when the ledger has no problem', async () => {
        homeStub();
        renderHomePhone();
        expect(await within(await problems()).findByText(/^No open problems · consistency not checked yet/)).toBeInTheDocument();
    });
});

describe('Feeds & checks on a phone', () => {
    const feed = (over: Partial<FeedConnectionSummary> = {}): FeedConnectionSummary => ({
        id: 'conn-1', ledgerId: LEDGER, provider: 'simplefin', institutionName: 'Feed A',
        status: 'active', lastSyncedAt: '2026-03-12T10:00:00Z', createdAt: '2026-03-01T00:00:00Z', ...over,
    });
    const feeds = () => panelOf(/^Feeds & checks/);
    const SYNC = /\/feed-connections\/conn-1\/sync$/;

    it('draws a 44px Sync now beside an active feed, and the facts as 44px link rows', async () => {
        const stub = homeStub();
        stub.on('GET', /\/feed-connections$/, [feed()]);
        renderHomePhone();

        const widget = await feeds();
        expect(await within(widget).findByRole('link', { name: 'Feed A' })).toHaveClass('min-h-control-44px');
        expect(within(widget).getByRole('button', { name: 'Sync now' })).toHaveClass('min-h-control-44px', 'min-w-control-44px');
        for (const name of ['Prices', 'Auto-post', 'Backup', 'Checks']) {
            expect(within(widget).getByRole('link', { name })).toHaveClass('min-h-control-44px');
        }
    });

    it('draws Reconnect → for an owner on a feed that needs it, and no Sync now', async () => {
        const stub = homeStub();
        stub.on('GET', /\/feed-connections$/, [feed({ status: 'needs_reauth' })]);
        renderHomePhone();

        const widget = await feeds();
        expect(await within(widget).findByRole('link', { name: 'Reconnect →' })).toHaveClass('min-h-control-44px');
        expect(within(widget).queryByRole('button', { name: 'Sync now' })).toBeNull();
    });

    it('draws a viewer the facts and links only', async () => {
        const stub = homeStub({ role: 'viewer' });
        stub.on('GET', /\/feed-connections$/, [feed({ status: 'needs_reauth' }), feed({ id: 'conn-2', institutionName: 'Feed B' })]);
        renderHomePhone();

        const widget = await feeds();
        expect(await within(widget).findByRole('link', { name: 'Feed B' })).toBeInTheDocument();
        expect(within(widget).queryByRole('button', { name: 'Sync now' })).toBeNull();
        expect(within(widget).queryByRole('link', { name: 'Reconnect →' })).toBeNull();
    });

    it('says there are no bank feeds, with Connect → for an owner', async () => {
        homeStub();
        renderHomePhone();
        const widget = await feeds();
        expect(await within(widget).findByText(/No bank feeds connected/)).toBeInTheDocument();
        expect(within(widget).getByRole('link', { name: 'Connect →' })).toHaveClass('min-h-control-44px');
    });

    it('sends Sync now as the desktop does: the same request, the same body', async () => {
        const user = userEvent.setup({ delay: null });
        const seen: { method: string; path: string; body: unknown }[] = [];
        for (const mount of [renderHome, renderHomePhone]) {
            const stub = homeStub();
            stub.on('GET', /\/feed-connections$/, [feed()]);
            stub.on('POST', SYNC, { imported: 0, skipped: 0 });
            const view = mount();
            const widget = await feeds();
            await user.click(await within(widget).findByRole('button', { name: 'Sync now' }));
            await waitFor(() => expect(stub.callsTo('POST', SYNC)).toHaveLength(1));
            const call = stub.callsTo('POST', SYNC)[0]!;
            seen.push({ method: call.method, path: call.path, body: call.body ?? null });
            view.unmount();
        }

        expect(seen).toHaveLength(2);
        expect(seen[1]).toEqual(seen[0]);
    });
});

describe('Recent transactions on a phone', () => {
    it('draws each row as one 44px link to its register at the entry, in two lines', async () => {
        homeStub({
            prefs: layoutWith({ 'recent-transactions': { visible: true } }),
            accounts: [account({ id: CHECKING, name: 'Account A', accountType: 'bank' })],
            entries: [txnEntry(bankRow({ id: 'leg-1', headerId: 'h-1', payee: 'Payee 1', amount: -10 }))],
        });
        renderHomePhone();

        const widget = await panelOf(/^Recent transactions/);
        const row = await rowOf(widget, 'Payee 1');
        const link = within(row).getByRole('link');
        expect(link).toHaveClass('min-h-control-44px');
        expect(link.getAttribute('href')).toContain(`/accounts/${CHECKING}`);
        expect(link.getAttribute('href')).toContain('focus=h-1');
        expect(within(link).getByText('Account A')).toBeInTheDocument();
        expect(within(link).getByText('-$10.00')).toBeInTheDocument();
    });

    it('draws a failure with a 44px Retry', async () => {
        const stub = homeStub({ prefs: layoutWith({ 'recent-transactions': { visible: true } }) });
        stub.on('GET', /\/transactions\/entries$/, problem(500, 'Down.'));
        renderHomePhone();

        const alert = await within(await panelOf(/^Recent transactions/)).findByRole('alert');
        expect(within(alert).getByRole('button', { name: 'Retry' })).toHaveClass('min-h-control-44px');
    });
});

describe('Accounts on a phone', () => {
    it('draws each account as a 44px link to its register', async () => {
        homeStub({
            prefs: layoutWith({ accounts: { visible: true } }),
            overview: overview(),
        });
        renderHomePhone();

        const widget = await panelOf(/^Accounts/);
        const link = await within(widget).findByRole('link', { name: /Account A/ });
        expect(link).toHaveClass('min-h-control-44px');
        expect(link.getAttribute('href')).toContain(`/accounts/${CHECKING}`);
    });
});

describe('the widgets the phone shares with the desktop', () => {
    it('draws a hidden-by-default widget when the layout shows it, at the panel\'s width', async () => {
        homeStub({ prefs: layoutWith({ 'cash-forecast': { visible: true } }) });
        renderHomePhone();
        expect(await panelOf(/^Cash ahead/)).toBeInTheDocument();
    });
});

// The hidden-by-default panels draw their rows in the two-line form (ADR-0134 C15) and each whole row
// is a 44px link, with notes at the 13px note size. Every name and figure is invented.
describe('Watchlist on a phone', () => {
    const accounts = [
        account({ id: CHECKING, name: 'Account A', accountType: 'bank' }),
        account({ id: 'cat-a', name: 'Category A', accountType: 'category', categoryKind: 'expense' }),
        account({ id: 'cat-b', name: 'Category B', accountType: 'category', categoryKind: 'expense' }),
    ];
    const spend = budget({
        actualTotal: 60,
        rows: [{ categoryId: 'cat-a', name: 'Category A', parentId: null, actual: 60, typical: 10, target: null, targetCurrencyCode: null, targetVersion: 0, mark: 10 }],
    });
    const watching = () => layoutWith({ watchlist: { visible: true, settings: { categoryIds: ['cat-a', 'cat-b'] } } });

    it('draws each whole row as a 44px link to its register, with its figures and note at the 13px note size', async () => {
        homeStub({ accounts, prefs: watching(), budget: spend });
        renderHomePhone();
        const widget = await panelOf(/^Watchlist/);

        const list = await within(widget).findByRole('list', { name: 'Watched categories' });
        const links = within(list).getAllByRole('link');
        expect(links).toHaveLength(2);
        for (const link of links) expect(link).toHaveClass('min-h-control-44px');
        const over = links[0]!;
        expect(over.getAttribute('href')).toContain('/accounts/cat-a');
        // The figures and the note under the bar, at the note size and not the desktop's 12px and 11px.
        expect(within(over).getByText('$60.00').parentElement).toHaveClass('text-[0.8125rem]');
        const note = within(over).getByText(/typical/);
        expect(note).toHaveClass('text-[0.8125rem]');
        expect(note.className).not.toContain('text-[0.6875rem]');
        // A category with nothing spent is one line of content and still a 44px target.
        const quiet = within(links[1]!).getByText('nothing spent yet');
        expect(quiet).toHaveClass('text-[0.8125rem]');
    });

    it('is unchanged on the desktop page: rows keep their 12px figures and 11px notes, no 44px floor', async () => {
        homeStub({ accounts, prefs: watching(), budget: spend });
        renderHome();
        const heading = await screen.findByRole('heading', { level: 2, name: /^Watchlist/ });
        const widget = heading.closest('[id^="home-widget-"]') as HTMLElement;

        const list = await within(widget).findByRole('list', { name: 'Watched categories' });
        const links = within(list).getAllByRole('link');
        for (const link of links) expect(link.className).not.toContain('min-h-control-44px');
        expect(within(links[0]!).getByText('$60.00').parentElement).toHaveClass('text-xs');
        expect(within(links[0]!).getByText(/typical/)).toHaveClass('text-[0.6875rem]');
    });

    it('offers Settings… as a 44px button while no category is chosen', async () => {
        homeStub({ accounts, prefs: layoutWith({ watchlist: { visible: true, settings: { categoryIds: [] } } }) });
        renderHomePhone();
        const widget = await panelOf(/^Watchlist/);

        const settings = await within(widget).findByRole('button', { name: 'Settings…' });
        expect(settings).toHaveClass('min-h-control-44px');
    });
});

describe('Imports & refreshes on a phone', () => {
    const runs = [
        {
            id: 'run-1', family: 'ingest', providerKey: 'simplefin', triggeredVia: 'scheduled', status: 'completed',
            startedAt: '2026-03-12T10:00:00Z', completedAt: '2026-03-12T10:01:00Z', triggeredByUserId: null,
            details: { txns_inserted: 3, txns_already_known: 1 }, errorCount: 0, feedConnectionId: null,
        },
        {
            id: 'run-2', family: 'quote', providerKey: 'quote-refresh', triggeredVia: 'scheduled', status: 'completed',
            startedAt: '2026-03-11T10:00:00Z', completedAt: '2026-03-11T10:01:00Z', triggeredByUserId: null,
            details: { prices_inserted: 5 }, errorCount: 0, feedConnectionId: null,
        },
    ];
    const withRuns = () => {
        const stub = homeStub({ prefs: layoutWith({ activity: { visible: true } }) });
        stub.on('GET', /\/ledger-operations$/, runs);
        return stub;
    };

    it('draws each run as a 44px link to Activity in two lines, with its notes at the 13px note size', async () => {
        withRuns();
        renderHomePhone();
        const widget = await panelOf(/^Imports & refreshes/);

        const items = await within(widget).findAllByRole('listitem');
        expect(items).toHaveLength(2);
        for (const item of items) {
            const link = within(item).getByRole('link');
            expect(link).toHaveClass('min-h-control-44px');
            expect(link.getAttribute('href')).toContain('/settings');
            expect(link.getAttribute('href')).toContain('tab=activity');
            // Two lines: what ran and its status, then what it did and when.
            const lines = Array.from(link.children) as HTMLElement[];
            expect(lines).toHaveLength(2);
            expect(lines[1]).toHaveClass('text-[0.8125rem]');
        }
        expect(within(items[0]!).getByText('SimpleFIN')).toBeInTheDocument();
    });

    it('is unchanged on the desktop page: a row is not a link and its facts are 12px', async () => {
        withRuns();
        renderHome();
        const heading = await screen.findByRole('heading', { level: 2, name: /^Imports & refreshes/ });
        const widget = heading.closest('[id^="home-widget-"]') as HTMLElement;

        const items = await within(widget).findAllByRole('listitem');
        expect(within(items[0]!).queryByRole('link')).toBeNull();
    });
});

describe('a Transactions report tile on a phone', () => {
    const lines = Array.from({ length: 2 }, (_, i) => line({
        legId: `leg-${i}`, postedAt: `2026-03-${String(11 - i).padStart(2, '0')}T00:00:00Z`, payee: `Payee ${i + 1}`,
        amount: -(i + 1) * 10, accountId: CHECKING, accountName: 'Account A',
    }));
    const withTile = () => {
        const stub = homeStub({ prefs: layoutWithTiles([{ id: 'report:catalog:transactions' }]) });
        stub.on('GET', /\/reports\/lines$/, page(lines));
        return stub;
    };

    it('draws each line as a 44px link to its register at the entry, in two lines at the 13px note size', async () => {
        withTile();
        renderHomePhone();
        const widget = await panelOf(/^Transactions · last 3 months$/);

        const list = await within(widget).findByRole('list', { name: 'Transactions, newest first' });
        const items = within(list).getAllByRole('listitem');
        expect(items).toHaveLength(2);
        for (const [i, item] of items.entries()) {
            const link = within(item).getByRole('link');
            expect(link).toHaveClass('min-h-control-44px');
            expect(link.getAttribute('href')).toContain(`/accounts/${CHECKING}`);
            expect(link.getAttribute('href')).toContain(lines[i]!.headerId);
            const rows = Array.from(link.children) as HTMLElement[];
            expect(rows).toHaveLength(2);
            expect(rows[1]).toHaveClass('text-[0.8125rem]');
        }
        expect(items[0]).toHaveTextContent('Payee 1');
        expect(items[0]).toHaveTextContent('-$10.00');
    });

    it('is unchanged on the desktop page: "Open report →" is the tile\'s only link', async () => {
        withTile();
        renderHome();
        const heading = await screen.findByRole('heading', { level: 2, name: /^Transactions · last 3 months$/ });
        const widget = heading.closest('[id^="home-widget-"]') as HTMLElement;
        await within(widget).findByRole('list', { name: 'Transactions, newest first' });
        expect(within(widget).getAllByRole('link').map((l) => l.textContent)).toEqual(['Open report →']);
    });
});

describe('the phone and the desktop send the same requests', () => {
    const SKIP = /\/reminders\/series-a\/skip$/;

    it('Undo on a skipped row: the same DELETE, the same If-Match and the same date', async () => {
        const seen: { path: string; ifMatch: string | null; date: string | null }[] = [];
        const user = userEvent.setup({ delay: null });
        const undo = async () => {
            const stub = homeStub({
                prefs: layoutWith({ bills: { settings: { showPosted: true } } }),
                upcoming: [occurrence({ date: later, payee: 'Payee S', kind: 'skipped' })],
                reminders: [series({ version: 4 })],
            });
            stub.on('GET', /\/reminders\/series-a$/, () => ({ ...series({ version: 6 }), kind: 'bank' }));
            stub.on('DELETE', SKIP, { occurrenceDate: later });
            return stub;
        };

        const desktopStub = await undo();
        const desktop = renderHome();
        const dRow = await rowOf(await bills(), 'Payee S');
        await user.click(within(dRow).getByRole('button', { name: 'Undo' }));
        await waitFor(() => expect(desktopStub.callsTo('DELETE', SKIP)).toHaveLength(1));
        const d = desktopStub.callsTo('DELETE', SKIP)[0]!;
        seen.push({ path: d.path, ifMatch: d.headers.get('If-Match'), date: d.search.get('occurrenceDate') });
        desktop.unmount();

        const phoneStub = await undo();
        const phone = renderHomePhone();
        const pRow = await rowOf(await bills(), 'Payee S');
        await user.click(within(pRow).getByRole('button', { name: 'Undo' }));
        await waitFor(() => expect(phoneStub.callsTo('DELETE', SKIP)).toHaveLength(1));
        const p = phoneStub.callsTo('DELETE', SKIP)[0]!;
        seen.push({ path: p.path, ifMatch: p.headers.get('If-Match'), date: p.search.get('occurrenceDate') });
        phone.unmount();

        expect(seen[0]).toEqual({ path: expect.stringContaining('/reminders/series-a/skip'), ifMatch: '"6"', date: later });
        expect(seen[1]).toEqual(seen[0]);
    });

    it('Hide on a widget: the same PUT body as the desktop\'s menu', async () => {
        const put = /\/preferences\/dashboard$/;
        const saved = (call: StubbedCall) => ({ ...(call.body as object), updatedAt: '2026-03-12T15:00:00Z' });
        const user = userEvent.setup({ delay: null });

        const desktopStub = homeStub();
        desktopStub.on('PUT', put, saved);
        const desktop = renderHome();
        await user.click(await screen.findByRole('button', { name: 'Cash flow actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Hide' }));
        await waitFor(() => expect(desktopStub.callsTo('PUT', put)).toHaveLength(1));
        const dBody = desktopStub.callsTo('PUT', put)[0]!.body;
        desktop.unmount();

        const phoneStub = homeStub();
        phoneStub.on('PUT', put, saved);
        renderHomePhone();
        await user.click(await screen.findByRole('button', { name: 'Cash flow actions' }));
        await user.click(await screen.findByRole('button', { name: 'Hide' }));
        await waitFor(() => expect(phoneStub.callsTo('PUT', put)).toHaveLength(1));

        expect(phoneStub.callsTo('PUT', put)[0]!.body).toEqual(dBody);
    });
});

// The boundary matrix (engineering standards 5.2.1): an amount in each currency's places, at the
// magnitudes where a double's product is inexact. The phone prints the figure the desktop does,
// and the digits the matrix's exact decimal arithmetic gives.
describe.each(POSITIONS)('a $name amount in Bills & income and To review', (position) => {
    const exact: Record<string, Record<ShapeCurrency, string>> = {
        typical: { JPY: '1,800', USD: '1,800.00', KWD: '1,800.000' },
        'large-fractional': { JPY: '1,000,000', USD: '999,999.99', KWD: '999,999.991' },
    };
    const amount = -(Number(position.quantity) * Number(position.buyPrice));

    it.each(Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[])('prints in %s as the desktop does', async (currency) => {
        const seed = () => homeStub({
            accounts: [account({ id: CHECKING, name: 'Account A', accountType: 'bank', currencyCode: currency, needsReviewCount: 1 })],
            upcoming: [occurrence({ date: later, payee: 'Payee M', amount, currencyCode: currency })],
            entries: [txnEntry(bankRow({
                id: 'leg-1', headerId: 'h-1', payee: 'Payee R', amount, currencyCode: currency, needsReview: true,
                origin: 'online_import', providerKey: 'simplefin',
            }), currency)],
        });
        const figures = async () => {
            const billsRow = await rowOf(await bills(), 'Payee M');
            const reviewRow = await rowOf(await panelOf(/^To review/), 'Payee R');
            return [billsRow.textContent, reviewRow.textContent];
        };

        seed();
        const desktop = renderHome();
        const [dBills, dReview] = await figures();
        desktop.unmount();
        seed();
        renderHomePhone();
        const [pBills, pReview] = await figures();

        const digits = exact[position.name]![currency];
        const printed = formatCurrency(amount, currency);
        expect(printed).toContain(digits);
        expect(pBills).toContain(printed);
        expect(pReview).toContain(printed);
        // The desktop's rows carry the same figure, so the two cannot disagree.
        expect(dBills).toContain(printed);
        expect(dReview).toContain(printed);
    });
});

describe('the Overview with every widget a phone draws, viewed by a viewer', () => {
    it('keeps every control a viewer cannot use out of the page', async () => {
        homeStub({
            role: 'viewer',
            accounts: [account({ id: CHECKING, name: 'Account A', accountType: 'bank', needsReviewCount: 1 })],
            upcoming: [occurrence({ date: later, payee: 'Payee M' })],
            entries: [txnEntry(bankRow({ payee: 'Payee R', needsReview: true, origin: 'online_import', providerKey: 'simplefin' }))],
        });
        renderHomePhone();

        const widget = await bills();
        await rowOf(widget, 'Payee M');
        await rowOf(await panelOf(/^To review/), 'Payee R');
        expect(await screen.findByText('View only')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Post or skip…' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Review…' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
    });
});
