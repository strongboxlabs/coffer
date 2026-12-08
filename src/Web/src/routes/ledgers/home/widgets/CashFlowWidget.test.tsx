import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import type { ReportRow } from '@/types/report';

import { emptyReport, homeStub, renderHome } from '../homeTestFixtures';

// The Cash flow widget through the real page, API client and router, with the server
// mocked at fetch. Every name and figure is invented.

let thrown: unknown[] = [];
const onError = (e: ErrorEvent) => { thrown.push(e.error ?? e.message); };

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 12, 15, 0, 0));
    thrown = [];
    window.addEventListener('error', onError);
});
afterEach(() => {
    window.removeEventListener('error', onError);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const panel = () => screen.findByRole('heading', { level: 2, name: /^Cash flow/ })
    .then((h) => h.closest('[id^="home-widget-"]') as HTMLElement);

const kindRow = (period: string, kind: 'Income' | 'Expense', amount: number): ReportRow => ({
    period, groupId: null, groupName: kind.toLowerCase(), groupPath: [kind.toLowerCase()], parentId: null, amount, currencyCode: 'USD', kind,
});

describe('Cash flow with no month to draw', () => {
    it('says so in the chart\'s place, and draws and throws nothing', async () => {
        // The server fills every month of a bounded window, so this is a shape it never
        // sends; the chart still must not fail on it.
        homeStub({
            summary: (call: StubbedCall) => (call.search.get('groupBy') === 'CategoryKind'
                ? { ...emptyReport(), rows: [kindRow('2026-03', 'Income', 100), kindRow('2026-03', 'Expense', -60)], total: 40 }
                : emptyReport()),
        });
        renderHome();

        const widget = await panel();
        expect(await within(widget).findByText('No months to chart in this window.')).toBeInTheDocument();
        expect(within(widget).queryByRole('img')).toBeNull();
        expect(thrown).toEqual([]);
    });
});
