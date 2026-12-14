import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import {
    homeStub, layoutWith, occurrence, renderHome, series,
} from '../homeTestFixtures';

// FU-100 (ADR-0126) on the Bills widget's Undo, through the real home screen with the
// server mocked at fetch. An occurrence carries no version: Undo reads the series' from the
// server when it is pressed, never from a reminders list cache that nothing keeps current
// on the home screen, and names it in If-Match.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 12, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const later = '2026-03-15';
const bills = () => screen.findByRole('heading', { level: 2, name: /Bills & income/ })
    .then((h) => h.closest('[id^="home-widget-"]') as HTMLElement);
const SKIP = /\/reminders\/series-a\/skip$/;
const DETAIL = /\/reminders\/series-a$/;

/** `listed` is the version a cached reminders list would hold; the server's own is `held`. */
function serve(held = 6, listed = 6) {
    const stub = homeStub({
        prefs: layoutWith({ bills: { settings: { showPosted: true } } }),
        upcoming: [occurrence({ date: later, payee: 'Payee S', kind: 'skipped' })],
        reminders: [series({ version: listed })],
    });
    stub.on('GET', DETAIL, () => ({ ...series({ version: held }), kind: 'bank' }));
    return stub;
}

describe('the Bills widget\'s Undo and the series\' version', () => {
    it('sends the version the server holds in If-Match, not an older one a cached list holds', async () => {
        const stub = serve(6, 4);
        stub.on('DELETE', SKIP, { occurrenceDate: later });
        renderHome();
        const user = userEvent.setup({ delay: null });

        const row = (await within(await bills()).findByText('Payee S')).closest('li')!;
        await user.click(within(row).getByRole('button', { name: 'Undo' }));

        await waitFor(() => expect(stub.callsTo('DELETE', SKIP)).toHaveLength(1));
        expect(stub.callsTo('DELETE', SKIP)[0]!.headers.get('If-Match')).toBe('"6"');
        expect(stub.callsTo('DELETE', SKIP)[0]!.search.get('occurrenceDate')).toBe(later);
    });

    it('a refusal opens the shared dialog with no field table; Keep mine undoes at the current version', async () => {
        const stub = serve();
        let refuse = true;
        stub.on('DELETE', SKIP, () => {
            if (refuse) {
                refuse = false;
                return problem(409, 'Changed.', 'reminders-version-conflict', {
                    entity: 'reminders', entityId: 'series-a', currentVersion: 9, current: { id: 'series-a', version: 9 },
                });
            }
            return { occurrenceDate: later };
        });
        renderHome();
        const user = userEvent.setup({ delay: null });

        const row = (await within(await bills()).findByText('Payee S')).closest('li')!;
        await user.click(within(row).getByRole('button', { name: 'Undo' }));

        const asked = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        expect(within(asked).queryByRole('table')).toBeNull();
        await user.click(within(asked).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('DELETE', SKIP)).toHaveLength(2));
        expect(stub.callsTo('DELETE', SKIP).map((c) => c.headers.get('If-Match'))).toEqual(['"6"', '"9"']);
    });
});
