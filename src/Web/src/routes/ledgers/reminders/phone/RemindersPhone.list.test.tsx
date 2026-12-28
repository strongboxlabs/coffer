import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatSignedAmount } from '@/lib/money';

import type { RemindersPhoneHosts, SeriesEditorHostProps } from './hosts';
import {
    installRemindersHarness, isSheet, LEDGER_ID, renderReminders, serve, series, SERIES_ROUTES, settledPhone,
} from './remindersPhoneTestKit';

installRemindersHarness();

/**
 * The List tab on a phone (ADR-0134 C17 and C18): a card per series in the API's order, a tap
 * that opens the actions sheet, and the writes it sends. Mocked at fetch.
 */

const OWNER_SERIES = [
    series('series-1', { nextDueDate: '2026-10-01', amount: -1234.56 }),
    series('series-2', {
        rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', nextDueDate: '2026-12-11', amount: 2345.67, origin: 'import',
    }),
    series('series-3', {
        nextDueDate: '2027-01-15',
        estimate: { requestedSampleCount: 3, availableSampleCount: 2, amount: -123.45, unavailableReason: null },
    }),
    series('series-4', { isActive: false, rrule: 'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=10', nextDueDate: '2027-03-10', origin: 'import' }),
    series('series-6', { rrule: 'FREQ=YEARLY', nextDueDate: '2027-06-01', currencyCode: null }),
];

async function openList(opts: Parameters<typeof renderReminders>[1] = {}) {
    renderReminders('phone', opts);
    await settledPhone();
    await userEvent.click(screen.getByRole('button', { name: 'List' }));
}

/** The editor host the page is given: it names what it was opened for and reports Saved. */
function SeriesEditorStub({ reminderId, onClose, onSaved }: SeriesEditorHostProps) {
    return (
        <div role="dialog" aria-label="Series editor">
            <span>{`editing:${reminderId ?? 'new'}`}</span>
            <button type="button" onClick={onSaved}>Saved</button>
            <button type="button" onClick={onClose}>Close editor</button>
        </div>
    );
}
const HOSTS: RemindersPhoneHosts = { seriesEditor: SeriesEditorStub };

describe('the series cards', () => {
    it('draws one card per series in the API\'s order, with the rule line and the muted amount', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList();

        const cards = await screen.findAllByRole('button', { name: /^Actions for / });
        expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual([
            'Actions for Payee 1', 'Actions for Payee 2', 'Actions for Payee 3', 'Actions for Payee 4', 'Actions for Payee 6',
        ]);
        expect(cards[0]).toHaveTextContent('Monthly on the 1st · next Oct 1, 2026 · Manual');
        expect(cards[1]).toHaveTextContent('Every 2 weeks on Fri · next Dec 11, 2026 · Imported');

        // An unposted amount is not news: muted, never red or green (ADR-0023 §H); a credit has no sign.
        const debit = within(cards[0]!).getByText('-$1,234.56');
        const credit = within(cards[1]!).getByText('$2,345.67');
        for (const figure of [debit, credit]) {
            expect(figure).toHaveClass('text-text-muted');
            expect(figure.className).not.toContain('state-');
        }
    });

    it('marks a paused series with a Paused chip and a quieter card', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList();

        const paused = await screen.findByRole('button', { name: 'Actions for Payee 4' });
        expect(within(paused).getByText('Paused')).toBeInTheDocument();
        expect(paused.closest('li')).toHaveClass('opacity-70');
        expect(within(screen.getByRole('button', { name: 'Actions for Payee 1' })).queryByText('Paused')).toBeNull();
    });

    it('marks an estimating series\' amount with ≈ that says what it rests on, and a fixed one not', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList();

        const estimating = await screen.findByRole('button', { name: 'Actions for Payee 3' });
        expect(within(estimating).getByRole('img', { name: 'Estimated from the last 2 occurrences' })).toHaveTextContent('≈');
        expect(estimating).toHaveTextContent('≈-$123.45');
        expect(screen.getByRole('button', { name: 'Actions for Payee 1' }).textContent).not.toContain('≈');
    });

    it('prints a dash, never dollars, for a series with no single source account', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList();

        const none = await screen.findByRole('button', { name: 'Actions for Payee 6' });
        expect(none).toHaveTextContent('—');
        expect(none.textContent).not.toContain('$');
    });

    it('is at least 64px tall, a target far over 44px', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList();

        expect(await screen.findByRole('button', { name: 'Actions for Payee 1' })).toHaveClass('min-h-fixed-64px');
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
            serve({ reminders: [series('series-1', { amount, currencyCode: currency })] });
            await openList();

            const card = await screen.findByRole('button', { name: 'Actions for Payee 1' });
            // A currency's code is set off from its figure by a no-break space.
            const plain = (t: string | null) => (t ?? '').replace(/\u00a0/g, ' ');
            expect(plain(card.textContent)).toContain(plain(formatSignedAmount(amount, currency)));
        },
    );
});

describe('the series actions sheet', () => {
    it('opens on a tap with the payee for its title and the desktop row\'s buttons as items, in its order', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList();

        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));

        const sheet = await screen.findByRole('dialog', { name: 'Payee 1' });
        expect(isSheet(sheet)).toBe(true);
        expect(sheet.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        const items = within(sheet).getAllByRole('button').filter((b) => b.textContent !== '');
        expect(items.map((b) => b.textContent)).toEqual(['Edit', 'Skip next', 'Disable']);
        for (const b of items) expect(b).toHaveClass('min-h-fixed-52px');
    });

    it('offers Enable and no Skip next for a paused series', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList();

        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 4' }));

        const sheet = await screen.findByRole('dialog', { name: 'Payee 4' });
        expect(within(sheet).getAllByRole('button').filter((b) => b.textContent !== '').map((b) => b.textContent))
            .toEqual(['Edit', 'Enable']);
    });

    it('offers no Skip next for an active series that has no next due date', async () => {
        serve({ reminders: [series('series-1', { nextDueDate: null })] });
        await openList();

        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));

        const sheet = await screen.findByRole('dialog', { name: 'Payee 1' });
        expect(within(sheet).queryByRole('button', { name: 'Skip next' })).toBeNull();
    });

    it('titles the sheet for a series with no payee as the desktop row is', async () => {
        serve({ reminders: [series('series-1', { payee: null })] });
        await openList();

        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Untitled reminder' }));

        expect(await screen.findByRole('dialog', { name: 'Untitled reminder' })).toBeInTheDocument();
    });

    it('Edit closes the sheet and opens the series editor host for that series', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList({ hosts: HOSTS });

        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 2' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 2' })).getByRole('button', { name: 'Edit' }));

        expect(await screen.findByText('editing:series-2')).toBeInTheDocument();
        expect(screen.queryByRole('dialog', { name: 'Payee 2' })).toBeNull();
    });

    it('Disable sends the version the list holds, and the series is read again', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        stub.on('PATCH', SERIES_ROUTES.active, undefined);
        await openList();
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));

        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Disable' }));

        await waitFor(() => expect(stub.callsTo('PATCH', SERIES_ROUTES.active)).toHaveLength(1));
        const sent = stub.callsTo('PATCH', SERIES_ROUTES.active)[0]!;
        expect(sent.path).toBe(`/api/ledgers/${LEDGER_ID}/reminders/series-1/active`);
        expect(sent.body).toEqual({ version: 1, active: false });
        await waitFor(() => expect(stub.callsTo('GET', /\/reminders$/).length).toBeGreaterThan(1));
        expect(stub.unrouted).toEqual([]);
    });

    it('Enable sends active true', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        stub.on('PATCH', SERIES_ROUTES.active, undefined);
        await openList();
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 4' }));

        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 4' })).getByRole('button', { name: 'Enable' }));

        await waitFor(() => expect(stub.callsTo('PATCH', SERIES_ROUTES.active)).toHaveLength(1));
        expect(stub.callsTo('PATCH', SERIES_ROUTES.active)[0]!.body).toEqual({ version: 1, active: true });
    });

    it('Skip next asks first, in a sheet, in the desktop\'s words, and sends nothing until Skip occurrence', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        stub.on('POST', SERIES_ROUTES.skip, { occurrenceDate: '2026-10-01', nextDueDate: '2026-11-01', skippedEarlierCount: 0, skippedEarlierFrom: null });
        await openList();
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));

        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Skip next' }));

        const confirm = await screen.findByRole('dialog', { name: 'Skip the next occurrence?' });
        expect(isSheet(confirm)).toBe(true);
        expect(confirm).toHaveTextContent('Skip the Oct 1, 2026 occurrence of "Payee 1"? The cursor advances to the next due date.');
        expect(stub.callsTo('POST', SERIES_ROUTES.skip)).toHaveLength(0);

        await userEvent.click(within(confirm).getByRole('button', { name: 'Skip occurrence' }));

        await waitFor(() => expect(stub.callsTo('POST', SERIES_ROUTES.skip)).toHaveLength(1));
        expect(stub.callsTo('POST', SERIES_ROUTES.skip)[0]!.body).toEqual({ version: 1, occurrenceDate: '2026-10-01' });
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Skip the next occurrence?' })).toBeNull());
    });

    it('Cancel on the skip confirmation sends nothing and closes it', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        await openList();
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Skip next' }));

        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Skip the next occurrence?' })).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Skip the next occurrence?' })).toBeNull());
        expect(stub.callsTo('POST', SERIES_ROUTES.skip)).toHaveLength(0);
    });

    it('a write refused for a stale version asks in a sheet, as the desktop asks in a dialog (FU-100)', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        stub.on('PATCH', SERIES_ROUTES.active, problem(
            409, 'This reminder was changed by someone else.', 'reminders-version-conflict',
            { entity: 'reminders', entityId: 'series-1', currentVersion: 9, current: null },
        ));
        await openList();
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));

        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Disable' }));

        const asked = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        expect(isSheet(asked)).toBe(true);
    });

    it('holds every card while a change is in flight: a tap opens nothing until it settles (pending.ts)', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        let finish: () => void = () => {};
        stub.on('PATCH', SERIES_ROUTES.active, () => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
        await openList();
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Disable' }));

        const other = await screen.findByRole('button', { name: 'Actions for Payee 2' });
        await waitFor(() => expect(other).toHaveAttribute('aria-busy', 'true'));
        expect(other).toHaveAttribute('aria-disabled', 'true');
        await userEvent.click(other);
        expect(screen.queryByRole('dialog')).toBeNull();

        finish();
        await waitFor(() => expect(other).not.toHaveAttribute('aria-busy'));
        await userEvent.click(other);
        expect(await screen.findByRole('dialog', { name: 'Payee 2' })).toBeInTheDocument();
    });

    it('prints the server\'s refusal of an action above the cards, with no Retry', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        stub.on('PATCH', SERIES_ROUTES.active, problem(422, 'That reminder cannot be changed.'));
        await openList();
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));

        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Disable' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('That reminder cannot be changed.');
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    });
});

describe('the New reminder pill', () => {
    it('floats over the list and opens the series editor host to create', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList({ hosts: HOSTS });

        const pill = await screen.findByRole('button', { name: 'New reminder' });
        expect(pill).toHaveClass('rounded-full', 'h-control-48px');

        await userEvent.click(pill);

        expect(await screen.findByText('editing:new')).toBeInTheDocument();
    });

    it('is not drawn on the Upcoming tab', async () => {
        serve({ reminders: OWNER_SERIES });
        renderReminders('phone');
        await settledPhone();
        await screen.findByRole('group', { name: 'Reminders in December 2026' });

        expect(screen.queryByRole('button', { name: 'New reminder' })).toBeNull();
    });

    it('closing the editor host leaves the list, and a save reads the list again', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        await openList({ hosts: HOSTS });
        await userEvent.click(await screen.findByRole('button', { name: 'New reminder' }));
        const reads = stub.callsTo('GET', /\/reminders$/).length;

        await userEvent.click(await screen.findByRole('button', { name: 'Saved' }));

        await waitFor(() => expect(stub.callsTo('GET', /\/reminders$/).length).toBeGreaterThan(reads));
        await userEvent.click(screen.getByRole('button', { name: 'Close editor' }));
        await waitFor(() => expect(screen.queryByText('editing:new')).toBeNull());
    });
});

describe('the List tab\'s states', () => {
    it('says the desktop\'s words for an empty list and offers its New reminder button once, at 44px, with no pill beside it', async () => {
        serve({ reminders: [] });
        await openList({ hosts: HOSTS });

        expect(await screen.findByText('No reminders yet.')).toBeInTheDocument();
        expect(screen.getByText('Reminders post recurring transactions on a schedule. Import from Moneydance, or create one.'))
            .toBeInTheDocument();
        const buttons = screen.getAllByRole('button', { name: 'New reminder' });
        expect(buttons).toHaveLength(1);
        expect(buttons[0]).toHaveClass('h-control-44px');

        await userEvent.click(buttons[0]!);
        expect(await screen.findByText('editing:new')).toBeInTheDocument();
    });

    it('says the error\'s message, or "Could not load reminders.", in an alert with no Retry', async () => {
        const stub = serve({ reminders: OWNER_SERIES });
        stub.on('GET', /\/reminders$/, problem(500, 'The list is unavailable.'));
        await openList();

        expect(await screen.findByRole('alert')).toHaveTextContent('The list is unavailable.');
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Actions for / })).toBeNull();
    });

});

describe('a viewer on the List tab', () => {
    it('reads the cards, which are plain text: no actions sheet, no pill, no editor', async () => {
        serve({ role: 'viewer', reminders: OWNER_SERIES });
        renderReminders('phone', { hosts: HOSTS });
        await settledPhone('viewer');
        await userEvent.click(screen.getByRole('button', { name: 'List' }));

        const list = (await screen.findByText('Payee 1')).closest('ul')!;
        expect(within(list).queryAllByRole('button')).toEqual([]);
        expect(within(list).getAllByRole('listitem')).toHaveLength(OWNER_SERIES.length);
        expect(list).toHaveTextContent('Monthly on the 1st · next Oct 1, 2026 · Manual');
        expect(screen.queryByRole('button', { name: 'New reminder' })).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('is told the desktop\'s hint for an empty list, with no New reminder button', async () => {
        serve({ role: 'viewer', reminders: [] });
        renderReminders('phone');
        await settledPhone('viewer');
        await userEvent.click(screen.getByRole('button', { name: 'List' }));

        expect(await screen.findByText('No reminders yet.')).toBeInTheDocument();
        expect(screen.getByText('Reminders post recurring transactions on a schedule.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'New reminder' })).toBeNull();
    });
});

describe('the cards on a phone are not rows with a context menu', () => {
    it('attaches no onContextMenu: the tap is the whole vocabulary', async () => {
        serve({ reminders: OWNER_SERIES });
        await openList();
        const card = await screen.findByRole('button', { name: 'Actions for Payee 1' });

        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        card.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
