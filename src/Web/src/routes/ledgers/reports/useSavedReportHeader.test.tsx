import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { stubFetch } from '@/lib/annotations/fetchStub';
import type { SavedReport } from '@/types/report';

import {
    REPORT_LEDGER, REPORT_OTHER, REPORT_OWNER, mountReportHook, savedReportFixture,
} from './reportHookTestKit';
import { useReportSpec } from './useReportSpec';
import { useSavedReportHeader } from './useSavedReportHeader';

// The header's Edited / Revert state, which the desktop header and the phone frame share: whether
// the open report differs from the saved one, putting the saved question back whole, and landing
// on a report just saved or renamed. The server mocked at fetch. Every name is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

/** The saved report opened as its card opens it, every default spelled out as a control writes them. */
const OPENED = 'saved=rep-1&name=Report%20A&measure=Spending&groupBy=Category&bucket=Month&dateMode=Sliding'
    + '&windowCount=12&windowUnit=Month&windowAlign=true&rollup=true&view=table&chartStack=stacked';

function serve(reports: SavedReport[], reader = REPORT_OWNER) {
    stubFetch()
        .on('GET', /^\/api\/auth\/me$/, reader)
        .on('GET', /\/reports\/saved$/, () => reports);
}

function mount(search: string) {
    return mountReportHook(() => {
        const s = useReportSpec(undefined, 'Income and Expenses');
        return useSavedReportHeader({ ledgerId: s.ledgerId, search: s.search, spec: s.spec });
    }, { search });
}

describe('useSavedReportHeader', () => {
    it('knows no saved report for a view that is none, and is not Edited', async () => {
        serve([savedReportFixture()]);
        const mounted = await mount('groupBy=Payee');

        expect(mounted.current().report).toBeUndefined();
        expect(mounted.current().mine).toBe(false);
        expect(mounted.current().edited).toBe(false);
    });

    it('is not Edited when the saved report\'s sparse spec and the link\'s spelled-out defaults ask the same', async () => {
        serve([savedReportFixture()]);
        const mounted = await mount(OPENED);

        await waitFor(() => expect(mounted.current().report?.id).toBe('rep-1'));
        await waitFor(() => expect(mounted.current().mine).toBe(true));
        expect(mounted.current().edited).toBe(false);
    });

    it('is Edited once a control has moved, and not owned by a reader who is not the owner', async () => {
        serve([savedReportFixture()], REPORT_OTHER);
        const mounted = await mount(OPENED.replace('groupBy=Category', 'groupBy=Payee'));

        await waitFor(() => expect(mounted.current().report?.id).toBe('rep-1'));
        expect(mounted.current().edited).toBe(true);
        await waitFor(() => expect(mounted.queryClient.isFetching()).toBe(0));
        expect(mounted.current().mine).toBe(false);
    });

    it('Revert puts the stored spec back whole, keeping where the report was opened from', async () => {
        serve([savedReportFixture()]);
        const mounted = await mount(`${OPENED.replace('groupBy=Category', 'groupBy=Payee')}&accountIds=acct-a`);
        await waitFor(() => expect(mounted.current().edited).toBe(true));
        const before = mounted.historyLength();

        act(() => mounted.current().revert());

        await waitFor(() => expect(mounted.location().search.groupBy).toBe('Category'));
        expect(mounted.location().search.accountIds).toBeUndefined();
        expect(mounted.location().search.saved).toBe('rep-1');
        expect(mounted.location().search.name).toBe('Report A');
        expect(mounted.historyLength()).toBe(before);
        await waitFor(() => expect(mounted.current().edited).toBe(false));
    });

    it('lands on the report just saved, so a second Save updates it, and on a rename without losing the spec', async () => {
        serve([savedReportFixture()]);
        const mounted = await mount('groupBy=Payee&name=Figure%20A');
        const saved = savedReportFixture({ id: 'rep-9', name: 'Report Z' });

        act(() => mounted.current().onSaved(saved));
        await waitFor(() => expect(mounted.location().search.saved).toBe('rep-9'));
        expect(mounted.location().search.name).toBe('Report Z');
        expect(mounted.location().search.groupBy).toBe('Payee');

        act(() => mounted.current().onRenamed(savedReportFixture({ id: 'rep-9', name: 'Report Y' })));
        await waitFor(() => expect(mounted.location().search.name).toBe('Report Y'));
        expect(mounted.location().search.saved).toBe('rep-9');
        expect(mounted.location().pathname).toBe(`/ledgers/${REPORT_LEDGER}/reports/view`);
    });
});
