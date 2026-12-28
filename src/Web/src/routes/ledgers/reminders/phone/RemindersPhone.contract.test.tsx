import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { FetchStub, StubbedCall } from '@/lib/annotations/fetchStub';

import {
    currentStub, installRemindersHarness, renderReminders, serve, series, SERIES_ROUTES, settledPhone, type Layout,
} from './remindersPhoneTestKit';

installRemindersHarness();

/**
 * What the phone Reminders page writes is what the desktop page writes: each case is done on both
 * layouts against the same server answers, and the requests (method, path, query, body and the
 * If-Match a restore carries) are held equal whole. The page's writes are the hooks' and
 * `ScheduleControl`'s, so the phone sends them differently reached, never differently made.
 * The writes carry no figure (an id, a version, a date, a time), so the figures' boundary matrix is
 * run where they are printed (the list and upcoming suites). Mocked at `fetch`.
 */

const SERIES = [
    series('series-1', { nextDueDate: '2026-10-01', version: 4 }),
    series('series-4', { isActive: false, nextDueDate: '2027-03-10', version: 2 }),
];

/** A request as it went out, in the parts a layout could change. */
const wire = (c: StubbedCall) => ({
    method: c.method,
    path: c.path,
    query: c.search.toString(),
    body: c.body,
    ifMatch: c.headers.get('If-Match'),
});

function sent(stub: FetchStub, method: string, route: RegExp) {
    return stub.callsTo(method, route).map(wire);
}

/** Runs `act` on one layout and hands back the writes of `method` on `route` it sent. */
async function writes(
    layout: Layout,
    method: string,
    route: RegExp,
    act: (layout: Layout) => Promise<void>,
    expectedCount = 1,
) {
    const stub = currentStub();
    stub.calls.length = 0;
    renderReminders(layout);
    if (layout === 'phone') await settledPhone();
    else await screen.findByRole('heading', { level: 1, name: 'Reminders' });
    await act(layout);
    await waitFor(() => expect(stub.callsTo(method, route)).toHaveLength(expectedCount));
    const out = sent(stub, method, route);
    expect(stub.unrouted).toEqual([]);
    cleanup();
    return out;
}

/** Both layouts, desktop first, and the check that they wrote the same. */
async function sameOnBoth(
    method: string,
    route: RegExp,
    act: (layout: Layout) => Promise<void>,
) {
    const desktop = await writes('desktop', method, route, act);
    const phone = await writes('phone', method, route, act);
    expect(phone).toEqual(desktop);
    return phone[0]!;
}

async function openList(layout: Layout) {
    await userEvent.click(layout === 'phone'
        ? screen.getByRole('button', { name: 'List' })
        : screen.getByRole('tab', { name: 'List' }));
}

describe('the series writes: a phone sends the desktop\'s requests', () => {
    it('Disable', async () => {
        const stub = serve({ reminders: SERIES });
        stub.on('PATCH', SERIES_ROUTES.active, undefined);

        const body = await sameOnBoth('PATCH', SERIES_ROUTES.active, async (layout) => {
            await openList(layout);
            if (layout === 'desktop') {
                const row = (await screen.findByText('Payee 1', { selector: 'span' })).closest('li')!;
                await userEvent.click(within(row).getByRole('button', { name: 'Disable' }));
            } else {
                await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));
                await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Disable' }));
            }
        });

        expect(body).toMatchObject({ path: expect.stringMatching(/\/reminders\/series-1\/active$/), body: { version: 4, active: false } });
    });

    it('Enable', async () => {
        const stub = serve({ reminders: SERIES });
        stub.on('PATCH', SERIES_ROUTES.active, undefined);

        const body = await sameOnBoth('PATCH', SERIES_ROUTES.active, async (layout) => {
            await openList(layout);
            if (layout === 'desktop') {
                const row = (await screen.findByText('Payee 4', { selector: 'span' })).closest('li')!;
                await userEvent.click(within(row).getByRole('button', { name: 'Enable' }));
            } else {
                await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 4' }));
                await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 4' })).getByRole('button', { name: 'Enable' }));
            }
        });

        expect(body.body).toEqual({ version: 2, active: true });
    });

    it('Skip next, after its confirmation', async () => {
        const stub = serve({ reminders: SERIES });
        stub.on('POST', SERIES_ROUTES.skip, { occurrenceDate: '2026-10-01', nextDueDate: '2026-11-01', skippedEarlierCount: 0, skippedEarlierFrom: null });

        const body = await sameOnBoth('POST', SERIES_ROUTES.skip, async (layout) => {
            await openList(layout);
            if (layout === 'desktop') {
                const row = (await screen.findByText('Payee 1', { selector: 'span' })).closest('li')!;
                await userEvent.click(within(row).getByRole('button', { name: 'Skip next' }));
            } else {
                await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));
                await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Skip next' }));
            }
            await userEvent.click(within(await screen.findByRole('dialog', { name: 'Skip the next occurrence?' }))
                .getByRole('button', { name: 'Skip occurrence' }));
        });

        expect(body.body).toEqual({ version: 4, occurrenceDate: '2026-10-01' });
    });

    it('Keep mine after a stale version sends the current one, on both layouts', async () => {
        const stub = serve({ reminders: SERIES });
        // The series has moved to version 9: a write at version 4 is refused with it, one at 9 goes
        // through. The refusal is a ProblemDetails with the series' current version, written whole.
        stub.on('PATCH', SERIES_ROUTES.active, ({ body }: StubbedCall) => {
            const version = (body as { version: number }).version;
            if (version === 4) {
                return new Response(JSON.stringify({
                    title: 'Refused', status: 409, detail: 'This reminder was changed by someone else.',
                    code: 'reminders-version-conflict', entity: 'reminders', entityId: 'series-1', currentVersion: 9,
                    current: { id: 'series-1', version: 9, kind: 'bank', payee: 'Payee 1', isActive: true },
                }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } });
            }
            return undefined;
        });

        const desktop = await writes('desktop', 'PATCH', SERIES_ROUTES.active, async (layout) => {
            await openList(layout);
            const row = (await screen.findByText('Payee 1', { selector: 'span' })).closest('li')!;
            await userEvent.click(within(row).getByRole('button', { name: 'Disable' }));
            await userEvent.click(await screen.findByRole('button', { name: 'Keep mine' }));
        }, 2);
        const phone = await writes('phone', 'PATCH', SERIES_ROUTES.active, async (layout) => {
            await openList(layout);
            await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));
            await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Disable' }));
            await userEvent.click(await screen.findByRole('button', { name: 'Keep mine' }));
        }, 2);

        expect(phone).toEqual(desktop);
        expect(phone.map((w) => (w.body as { version: number }).version)).toEqual([4, 9]);
    });
});

describe('the calendar write: a phone sends the desktop\'s restore', () => {
    it('Restore of a skipped occurrence names the date and the series\' version from the server', async () => {
        const stub = serve();
        stub.on('DELETE', SERIES_ROUTES.skip, { discarded: false });

        const body = await sameOnBoth('DELETE', SERIES_ROUTES.skip, async (layout) => {
            if (layout === 'desktop') {
                const calendar = await screen.findByRole('group', { name: /^Reminders in / });
                await userEvent.click(await within(calendar).findByRole('button', { name: /Payee 6/ }));
            } else {
                await screen.findByRole('group', { name: 'Reminders in December 2026' });
                await userEvent.click(screen.getByRole('button', { name: 'Dec 20, 2026, 1 skipped' }));
                await userEvent.click(within(await screen.findByRole('region', { name: /^Reminders on / })).getByRole('button', { name: /Restore/ }));
            }
        });

        expect(body).toMatchObject({
            path: expect.stringMatching(/\/reminders\/series-6\/skip$/),
            query: 'occurrenceDate=2026-12-20',
            ifMatch: '"7"',
        });
    });
});

describe('the auto-post schedule: a phone writes it on change, as the desktop does', () => {
    it('a new daily run time is one PUT of the same body', async () => {
        serve();

        const body = await sameOnBoth('PUT', SERIES_ROUTES.schedule, async () => {
            const time = await screen.findByLabelText('Daily run time');
            fireEvent.change(time, { target: { value: '06:30' } });
        });

        expect(body.body).toMatchObject({ enabled: true, hourLocal: 6, minuteLocal: 30 });
        expect(typeof (body.body as { timezone: unknown }).timezone).toBe('string');
    });

    it('is not sent for a viewer, who is offered no time field', async () => {
        const stub = serve({ role: 'viewer' });
        renderReminders('phone');
        await settledPhone('viewer');
        await screen.findByRole('group', { name: 'Reminders in December 2026' });

        expect(screen.queryByLabelText('Daily run time')).toBeNull();
        expect(stub.callsTo('PUT', SERIES_ROUTES.schedule)).toHaveLength(0);
        expect(stub.callsTo('GET', SERIES_ROUTES.schedule)).toHaveLength(0);
    });
});
