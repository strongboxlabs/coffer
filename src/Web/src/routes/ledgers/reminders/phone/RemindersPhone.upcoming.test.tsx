import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatSignedAmount } from '@/lib/money';

import type { OccurrenceHostProps, RemindersPhoneHosts, SeriesEditorHostProps } from './hosts';
import {
    installRemindersHarness, isSheet, LEDGER_ID, occ, renderReminders, serve, series, SERIES_ROUTES,
    settledPhone,
} from './remindersPhoneTestKit';

installRemindersHarness();

/**
 * The Upcoming tab on a phone (ADR-0134 D4 (a)): the month as a grid of glyph dots, a day list
 * under it, the legend, the notice line, and the writes a row's button sends. Mocked at fetch,
 * with the clock at Thu Dec 24, 2026.
 */

/** The post-or-skip host the page is given: it names the occurrence and reports a notice. */
function OccurrenceStub({ occ: o, onClose, onActed }: OccurrenceHostProps) {
    return (
        <div role="dialog" aria-label="Occurrence host">
            <span>{`occurrence:${o.reminderId}:${o.date}`}</span>
            <button type="button" onClick={() => { onActed('Posted. Also marked 2 earlier occurrences as skipped (back to Oct 1, 2026).'); onClose(); }}>
                Act
            </button>
            <button type="button" onClick={onClose}>Close occurrence</button>
        </div>
    );
}
function SeriesEditorStub({ reminderId, onClose }: SeriesEditorHostProps) {
    return (
        <div role="dialog" aria-label="Series editor">
            <span>{`editing:${reminderId ?? 'new'}`}</span>
            <button type="button" onClick={onClose}>Close editor</button>
        </div>
    );
}
const HOSTS: RemindersPhoneHosts = { occurrence: OccurrenceStub, seriesEditor: SeriesEditorStub };

async function openUpcoming(
    role: 'owner' | 'editor' | 'viewer' = 'owner',
    opts: Parameters<typeof renderReminders>[1] = {},
) {
    renderReminders('phone', opts);
    await settledPhone(role);
    await screen.findByRole('group', { name: 'Reminders in December 2026' });
}

const cell = (name: string) => screen.getByRole('button', { name });
const dayHeading = () => screen.getByRole('heading', { level: 3 });
const dayRows = () => within(screen.getByRole('region', { name: /^Reminders on / })).queryAllByRole('listitem');

describe('the month grid', () => {
    it('draws the month in seven columns headed Sun to Sat, padded to whole weeks', async () => {
        serve();
        await openUpcoming();

        const month = screen.getByRole('group', { name: 'Reminders in December 2026' });
        expect(screen.getByRole('heading', { level: 2, name: 'December 2026' })).toBeInTheDocument();
        for (const d of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) expect(within(month).getByText(d)).toBeInTheDocument();
        // Dec 1, 2026 is a Tuesday and Dec 31 a Thursday: Nov 29 to Jan 2, five weeks.
        expect(within(month).getAllByRole('button')).toHaveLength(35);
        expect(within(month).getByRole('button', { name: 'Nov 29, 2026' })).toBeInTheDocument();
        expect(within(month).getByRole('button', { name: 'Jan 2, 2027' })).toBeInTheDocument();
        expect(month.querySelector('.grid-cols-7.gap-px')).not.toBeNull();
    });

    it('draws a glyph per occurrence in a cell: ● due, ✓ posted, ⊘ skipped, in the API\'s order', async () => {
        serve();
        await openUpcoming();

        expect(cell('Dec 1, 2026, 2 due').textContent).toBe('1●●');
        expect(cell('Dec 11, 2026, 1 due').textContent).toBe('11●');
        expect(cell('Dec 15, 2026, 1 posted').textContent).toBe('15✓');
        expect(cell('Dec 20, 2026, 1 skipped').textContent).toBe('20⊘');
        expect(cell('Dec 24, 2026, 1 due, 1 posted').textContent).toBe('24●✓');
        expect(cell('Dec 2, 2026').textContent).toBe('2');
    });

    it('draws at most three glyphs and a "+" for the rest, and still names every occurrence', async () => {
        serve({
            occurrences: [
                occ('series-1', '2026-12-09'), occ('series-2', '2026-12-09', { kind: 'scheduled' }),
                occ('series-3', '2026-12-09', { kind: 'skipped' }), occ('series-4', '2026-12-09'),
                occ('series-5', '2026-12-09'),
            ],
        });
        await openUpcoming();

        const busy = cell('Dec 9, 2026, 3 due, 1 posted, 1 skipped');
        expect(busy.textContent).toBe('9●✓⊘+');
    });

    it('lets the days that only pad the weeks keep the desktop\'s faded look, and carries their glyphs', async () => {
        serve();
        await openUpcoming();

        const jan1 = cell('Jan 1, 2027, 1 due');
        expect(jan1).toHaveClass('opacity-40');
        expect(jan1.textContent).toBe('1●');
        expect(cell('Dec 24, 2026, 1 due, 1 posted')).not.toHaveClass('opacity-40');
    });

    it('selects today to begin with, marks it as today, and gives every cell a target of at least 44px', async () => {
        serve();
        await openUpcoming();

        const today = cell('Dec 24, 2026, 1 due, 1 posted');
        expect(today).toHaveAttribute('aria-pressed', 'true');
        expect(today).toHaveAttribute('aria-current', 'date');
        expect(today.querySelector('span')).toHaveClass('font-bold', 'text-accent');
        expect(cell('Dec 25, 2026, 1 due')).toHaveAttribute('aria-pressed', 'false');
        expect(cell('Dec 25, 2026, 1 due')).not.toHaveAttribute('aria-current');
        for (const b of within(screen.getByRole('group', { name: 'Reminders in December 2026' })).getAllByRole('button')) {
            expect(b).toHaveClass('min-h-fixed-52px');
        }
    });
});

describe('the legend', () => {
    it('is the desktop\'s words with "click" read as "tap", for an owner or editor', async () => {
        serve();
        await openUpcoming();

        const legend = screen.getByText(/Scheduled/).closest('p')!;
        expect(legend.textContent).toBe('● Reminder (tap to edit + post) · ✓ Scheduled (posted) · ⊘ Skipped');
        expect(legend).toHaveClass('text-[0.8125rem]');
    });

    it('sits inside the month\'s bordered panel under the last week, as the desktop draws it', async () => {
        serve();
        await openUpcoming();

        const month = screen.getByRole('group', { name: 'Reminders in December 2026' });
        const legend = within(month).getByText(/Scheduled/).closest('p')!;
        const lastCell = cell('Jan 2, 2027');
        expect(month).toContainElement(legend);
        expect(lastCell.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // Under the grid, not beside it: the legend is the panel's child after the grid's own box.
        expect(legend.previousElementSibling).toBe(lastCell.parentElement);
        // The day's list is the next thing after the panel: nothing floats between them.
        expect(month.nextElementSibling).toBe(screen.getByRole('region', { name: /^Reminders on / }));
    });

    it('drops "(tap to edit + post)" for a viewer, who edits and posts nothing', async () => {
        serve({ role: 'viewer' });
        await openUpcoming('viewer');

        const legend = screen.getByText(/Scheduled/).closest('p')!;
        expect(legend.textContent).toBe('● Reminder · ✓ Scheduled (posted) · ⊘ Skipped');
    });
});

describe('the selected day\'s rows', () => {
    it('heads today\'s list "Today · Dec 24, 2026" and lists its occurrences as rows with the glyph\'s action', async () => {
        serve();
        await openUpcoming();

        expect(dayHeading()).toHaveTextContent('Today · Dec 24, 2026');
        expect(within(dayHeading()).getByText('Today')).toHaveClass('text-accent');
        const [due, posted] = dayRows();
        expect(within(due!).getByRole('button')).toHaveTextContent('Payee 8-$12.34Post or skip…');
        expect(due!.querySelector('button')).toHaveClass('min-h-fixed-56px');
        expect(posted).toHaveTextContent('Payee 9-$123.45Posted');
        expect(within(posted!).queryByRole('button')).toBeNull();
    });

    it('selects a day by a tap on its cell, and heads another day by its weekday', async () => {
        serve();
        await openUpcoming();

        await userEvent.click(cell('Dec 25, 2026, 1 due'));

        expect(dayHeading()).toHaveTextContent('Fri · Dec 25, 2026');
        expect(within(dayHeading()).getByText('Fri')).not.toHaveClass('text-accent');
        expect(cell('Dec 25, 2026, 1 due')).toHaveAttribute('aria-pressed', 'true');
        expect(cell('Dec 24, 2026, 1 due, 1 posted')).toHaveAttribute('aria-pressed', 'false');
        expect(dayRows()).toHaveLength(1);
        expect(dayRows()[0]).toHaveTextContent('Payee 2$2,345.67Post or skip…');
    });

    it('says a day with nothing on it has none', async () => {
        serve();
        await openUpcoming();

        await userEvent.click(cell('Dec 2, 2026'));

        expect(dayHeading()).toHaveTextContent('Wed · Dec 2, 2026');
        expect(screen.getByText('No reminders on this day.')).toBeInTheDocument();
        expect(dayRows()).toHaveLength(0);
    });

    it('says a month with nothing in it has none', async () => {
        serve({ occurrences: [] });
        await openUpcoming();

        expect(screen.getByText('No reminders in December 2026.')).toBeInTheDocument();
        expect(screen.queryByText('No reminders on this day.')).toBeNull();
    });

    it('marks an estimate with ≈, and prints no figure for a series with no single source account', async () => {
        serve({
            occurrences: [
                occ('series-1', '2026-12-24', {
                    estimate: { requestedSampleCount: 3, availableSampleCount: 2, amount: -50, unavailableReason: null }, amount: -50,
                }),
                occ('series-2', '2026-12-24', { currencyCode: null, amount: 0 }),
            ],
        });
        await openUpcoming();

        const [estimating, noSource] = dayRows();
        expect(within(estimating!).getByRole('img', { name: 'Estimated from the last 2 occurrences' })).toHaveTextContent('≈');
        expect(estimating).toHaveTextContent('≈-$50.00');
        expect(noSource!.textContent).not.toContain('$');
        expect(noSource).toHaveTextContent('Payee 2Post or skip…');
    });

    const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number]> = [
        [TYPICAL, 'JPY', -1800],
        [TYPICAL, 'USD', -1800],
        [TYPICAL, 'KWD', -1800],
        [LARGE_FRACTIONAL, 'JPY', -1000000],
        [LARGE_FRACTIONAL, 'USD', -999999.99],
        [LARGE_FRACTIONAL, 'KWD', -999999.991],
    ];
    it.each(CASES.map(([p, c, a]) => [p.name, c, a] as const))(
        'a %s amount in %s is printed at the currency\'s places',
        async (_name, currency, amount) => {
            serve({ occurrences: [occ('series-1', '2026-12-24', { amount, currencyCode: currency })] });
            await openUpcoming();

            const plain = (t: string | null) => (t ?? '').replace(/\u00a0/g, ' ');
            expect(plain(dayRows()[0]!.textContent)).toContain(plain(formatSignedAmount(amount, currency)));
        },
    );
});

describe('a due row', () => {
    it('opens the post-or-skip host for that occurrence, and the host\'s notice prints under the month header', async () => {
        serve();
        await openUpcoming('owner', { hosts: HOSTS });

        await userEvent.click(within(dayRows()[0]!).getByRole('button'));

        expect(await screen.findByText('occurrence:series-8:2026-12-24')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Act' }));

        const notice = await screen.findByRole('status');
        expect(notice).toHaveTextContent('Posted. Also marked 2 earlier occurrences as skipped (back to Oct 1, 2026).');
        expect(screen.queryByRole('dialog', { name: 'Occurrence host' })).toBeNull();
        // Under the month header, above the grid.
        const header = screen.getByRole('heading', { level: 2, name: 'December 2026' });
        const grid = screen.getByRole('group', { name: 'Reminders in December 2026' });
        expect(Boolean(header.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
        expect(Boolean(notice.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    });

    it('opens a due occurrence from another day by its own date', async () => {
        serve();
        await openUpcoming('owner', { hosts: HOSTS });

        await userEvent.click(cell('Dec 11, 2026, 1 due'));
        await userEvent.click(within(dayRows()[0]!).getByRole('button'));

        expect(await screen.findByText('occurrence:series-2:2026-12-11')).toBeInTheDocument();
    });

    it('closes the host without a notice', async () => {
        serve();
        await openUpcoming('owner', { hosts: HOSTS });
        await userEvent.click(within(dayRows()[0]!).getByRole('button'));

        await userEvent.click(await screen.findByRole('button', { name: 'Close occurrence' }));

        expect(screen.queryByRole('dialog', { name: 'Occurrence host' })).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
    });
});

describe('a skipped row', () => {
    it('restores that one occurrence with the series\' version from the server, and says so', async () => {
        const stub = serve();
        stub.on('DELETE', SERIES_ROUTES.skip, { discarded: false });
        await openUpcoming();
        await userEvent.click(cell('Dec 20, 2026, 1 skipped'));

        const row = dayRows()[0]!;
        expect(row).toHaveTextContent('Payee 6-$45.67Restore');
        expect(within(row).getByText('Payee 6')).toHaveClass('line-through');
        await userEvent.click(within(row).getByRole('button'));

        await waitFor(() => expect(stub.callsTo('DELETE', SERIES_ROUTES.skip)).toHaveLength(1));
        const sent = stub.callsTo('DELETE', SERIES_ROUTES.skip)[0]!;
        expect(sent.path).toBe(`/api/ledgers/${LEDGER_ID}/reminders/series-6/skip`);
        expect(sent.search.get('occurrenceDate')).toBe('2026-12-20');
        expect(sent.headers.get('If-Match')).toBe('"7"');
        expect(await screen.findByRole('status')).toHaveTextContent('Restored the 2026-12-20 occurrence — it can be posted again.');
    });

    it('says so when the restore fails', async () => {
        const stub = serve();
        stub.on('DELETE', SERIES_ROUTES.skip, problem(422, 'Nothing to restore.'));
        await openUpcoming();
        await userEvent.click(cell('Dec 20, 2026, 1 skipped'));

        await userEvent.click(within(dayRows()[0]!).getByRole('button'));

        expect(await screen.findByRole('status')).toHaveTextContent('Could not restore that occurrence.');
    });

    it('asks in a sheet when the series has moved on (FU-100)', async () => {
        const stub = serve();
        stub.on('DELETE', SERIES_ROUTES.skip, problem(
            409, 'This reminder was changed by someone else.', 'reminders-version-conflict',
            { entity: 'reminders', entityId: 'series-6', currentVersion: 9, current: null },
        ));
        await openUpcoming();
        await userEvent.click(cell('Dec 20, 2026, 1 skipped'));

        await userEvent.click(within(dayRows()[0]!).getByRole('button'));

        expect(isSheet(await screen.findByRole('dialog', { name: /changed while you were editing/ }))).toBe(true);
    });
});

describe('a posted row', () => {
    it('is read-only: undoing a post is deleting a real transaction, which belongs in the register', async () => {
        serve();
        await openUpcoming();
        await userEvent.click(cell('Dec 15, 2026, 1 posted'));

        const row = dayRows()[0]!;
        expect(row).toHaveTextContent('Payee 3-$123.45Posted');
        expect(within(row).queryByRole('button')).toBeNull();
    });
});

describe('the month header', () => {
    it('steps to the next month, selecting the 1st when today is not in it, and reads that month\'s window', async () => {
        const stub = serve();
        await openUpcoming();

        await userEvent.click(screen.getByRole('button', { name: 'Next ›' }));

        expect(await screen.findByRole('group', { name: 'Reminders in January 2027' })).toBeInTheDocument();
        const asked = stub.callsTo('GET', SERIES_ROUTES.upcoming).map((c) => [c.search.get('from'), c.search.get('to')]);
        // Jan 1, 2027 is a Friday, so the window runs from Sun Dec 27 to Sat Feb 6.
        expect(asked).toContainEqual(['2026-12-27', '2027-02-06']);
        expect(dayHeading()).toHaveTextContent('Fri · Jan 1, 2027');
        await waitFor(() => expect(dayRows()).toHaveLength(1));
        expect(dayRows()[0]).toHaveTextContent('Payee 1-$1,234.56Post or skip…');
    });

    it('steps to the previous month, selecting its 1st', async () => {
        serve();
        await openUpcoming();

        await userEvent.click(screen.getByRole('button', { name: '‹ Prev' }));

        expect(await screen.findByRole('group', { name: 'Reminders in November 2026' })).toBeInTheDocument();
        expect(dayHeading()).toHaveTextContent('Sun · Nov 1, 2026');
    });

    it('returns to this month with today selected', async () => {
        serve();
        await openUpcoming();
        await userEvent.click(screen.getByRole('button', { name: 'Next ›' }));
        await screen.findByRole('group', { name: 'Reminders in January 2027' });

        await userEvent.click(screen.getByRole('button', { name: 'Today' }));

        expect(await screen.findByRole('group', { name: 'Reminders in December 2026' })).toBeInTheDocument();
        expect(dayHeading()).toHaveTextContent('Today · Dec 24, 2026');
        expect(cell('Dec 24, 2026, 1 due, 1 posted')).toHaveAttribute('aria-pressed', 'true');
    });

    it('selects today when a step lands back on its month', async () => {
        serve();
        await openUpcoming();
        await userEvent.click(screen.getByRole('button', { name: 'Next ›' }));
        await screen.findByRole('group', { name: 'Reminders in January 2027' });

        await userEvent.click(screen.getByRole('button', { name: '‹ Prev' }));

        expect(await screen.findByRole('group', { name: 'Reminders in December 2026' })).toBeInTheDocument();
        expect(dayHeading()).toHaveTextContent('Today · Dec 24, 2026');
    });

    it('moves to the month of a padding day that is tapped, and selects that day', async () => {
        serve();
        await openUpcoming();

        await userEvent.click(cell('Jan 1, 2027, 1 due'));

        expect(await screen.findByRole('group', { name: 'Reminders in January 2027' })).toBeInTheDocument();
        expect(dayHeading()).toHaveTextContent('Fri · Jan 1, 2027');
        expect(cell('Jan 1, 2027, 1 due')).toHaveAttribute('aria-pressed', 'true');
        expect(cell('Jan 1, 2027, 1 due')).not.toHaveClass('opacity-40');
    });

    it('draws Prev, Today and Next as 44px buttons in the desktop\'s words', async () => {
        serve();
        await openUpcoming();

        for (const name of ['‹ Prev', 'Today', 'Next ›']) {
            expect(screen.getByRole('button', { name })).toHaveClass('h-control-44px');
        }
    });

    it('clears the notice when the month changes, as the desktop does', async () => {
        const stub = serve();
        stub.on('DELETE', SERIES_ROUTES.skip, { discarded: false });
        await openUpcoming();
        await userEvent.click(cell('Dec 20, 2026, 1 skipped'));
        await userEvent.click(within(dayRows()[0]!).getByRole('button'));
        await screen.findByRole('status');

        await userEvent.click(screen.getByRole('button', { name: 'Next ›' }));

        await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    });
});

describe('a failed read', () => {
    it('says the server\'s detail in an alert with no Retry, and draws no grid', async () => {
        const stub = serve();
        stub.on('GET', SERIES_ROUTES.upcoming, problem(500, 'The calendar is unavailable.'));
        renderReminders('phone');
        await settledPhone();

        expect(await screen.findByRole('alert')).toHaveTextContent('The calendar is unavailable.');
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(screen.queryByRole('group', { name: /^Reminders in / })).toBeNull();
        expect(screen.queryByRole('region', { name: /^Reminders on / })).toBeNull();
    });
});

describe('a viewer on the Upcoming tab', () => {
    it('reads every row: Due, Posted and Skipped as words, nothing opens or restores', async () => {
        serve({ role: 'viewer' });
        await openUpcoming('viewer', { hosts: HOSTS });

        expect(dayRows()[0]).toHaveTextContent('Payee 8-$12.34Due');
        expect(within(dayRows()[0]!).queryByRole('button')).toBeNull();
        await userEvent.click(cell('Dec 20, 2026, 1 skipped'));
        expect(dayRows()[0]).toHaveTextContent('Payee 6-$45.67Skipped');
        expect(within(dayRows()[0]!).queryByRole('button')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('still selects a day by its cell', async () => {
        serve({ role: 'viewer' });
        await openUpcoming('viewer');

        await userEvent.click(cell('Dec 25, 2026, 1 due'));

        expect(dayHeading()).toHaveTextContent('Fri · Dec 25, 2026');
    });
});

describe('the ?reminder= link', () => {
    it('opens that series\' editor host for an owner, and clearing it is the host closing', async () => {
        serve({ reminders: [series('series-1'), series('series-2')] });
        await openUpcoming('owner', { hosts: HOSTS, search: '?reminder=series-2' });

        expect(await screen.findByText('editing:series-2')).toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', { name: 'Close editor' }));

        await waitFor(() => expect(screen.queryByText('editing:series-2')).toBeNull());
    });

    it('opens nothing, and says nothing, for an id that names no series', async () => {
        const stub = serve({ reminders: [series('series-1')] });
        await openUpcoming('owner', { hosts: HOSTS, search: '?reminder=nope' });
        // Anchored on the settled page; the link's own read is made, answered, and opens nothing.
        expect(screen.getByRole('heading', { level: 2, name: 'December 2026' })).toBeInTheDocument();
        await waitFor(() => expect(stub.callsTo('GET', /\/reminders$/)).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(screen.queryByText(/^editing:/)).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('is not read for a viewer', async () => {
        const stub = serve({ role: 'viewer', reminders: [series('series-2')] });
        await openUpcoming('viewer', { hosts: HOSTS, search: '?reminder=series-2' });

        expect(screen.getByRole('heading', { level: 2, name: 'December 2026' })).toBeInTheDocument();
        expect(screen.queryByText(/^editing:/)).toBeNull();
        expect(stub.callsTo('GET', /\/reminders$/)).toHaveLength(0);
    });
});
