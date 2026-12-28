import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { problem, stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { SavedReport } from '@/types/report';

import { mountReportHook, savedReportFixture } from './reportHookTestKit';
import { DESCRIPTION_MAX, useEditDetails } from './useEditDetails';

// Edit details, shared by the desktop dialog and the phone sheet: a saved report's name,
// description and sharing, the name-taken refusal as the field's own, the saved reports and the
// pins read again before it closes. The server mocked at fetch. Every name is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

function serve(taken?: string) {
    const reports = [savedReportFixture()];
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: 'ledger-1', name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /\/reports\/saved$/, () => reports)
        .on('GET', /\/reports\/pins$/, [])
        .on('PATCH', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => {
            const body = call.body as Partial<SavedReport>;
            if (taken !== undefined && body.name === taken) {
                return problem(422, `You already have a report named ${taken}.`, 'saved-report-name-taken');
            }
            reports[0] = { ...reports[0]!, ...body };
            return reports[0];
        });
}

async function mount(report: SavedReport, onClose = vi.fn(), onSaved = vi.fn()) {
    return {
        onClose, onSaved,
        mounted: await mountReportHook(() => useEditDetails({ ledgerId: 'ledger-1', report, onClose, onSaved }), { path: '/ledgers/$ledgerId/reports' }),
    };
}

describe('useEditDetails', () => {
    it('starts from the report\'s own name, description and sharing, and names the ledger it shares with', async () => {
        serve();
        const { mounted } = await mount(savedReportFixture({ visibility: 'ledger' }));

        expect(mounted.current().name).toBe('Report A');
        expect(mounted.current().description).toBe('What report A is for.');
        expect(mounted.current().shared).toBe(true);
        await waitFor(() => expect(mounted.current().ledgerName).toBe('Household A'));
        expect(DESCRIPTION_MAX).toBe(500);
    });

    it('starts a report with no description from an empty field and a private one unshared', async () => {
        serve();
        const { mounted } = await mount(savedReportFixture({ description: null }));

        expect(mounted.current().description).toBe('');
        expect(mounted.current().shared).toBe(false);
    });

    it('writes the trimmed name, the trimmed description and the sharing, then reads the reports and pins again before it closes', async () => {
        const stub = serve();
        const { mounted, onClose, onSaved } = await mount(savedReportFixture());
        const invalidated: unknown[] = [];
        const invalidate = mounted.queryClient.invalidateQueries.bind(mounted.queryClient);
        vi.spyOn(mounted.queryClient, 'invalidateQueries').mockImplementation((filters) => {
            invalidated.push(filters?.queryKey);
            return invalidate(filters);
        });
        act(() => mounted.current().setName('  Report B  '));
        act(() => mounted.current().setDescription('  Words.  '));
        act(() => mounted.current().setShared(true));

        act(() => mounted.current().submit());

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)[0]!.body)
            .toEqual({ name: 'Report B', description: 'Words.', visibility: 'ledger' });
        // Both were read again before the dialog went: the saved reports and the pins.
        expect(invalidated).toEqual(expect.arrayContaining([['saved-reports', 'ledger-1'], ['report-pins', 'ledger-1']]));
        expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'Report B' }));
    });

    it('tells the server null for a description cleared to nothing, which clears one that was there', async () => {
        const stub = serve();
        const { mounted, onClose } = await mount(savedReportFixture());
        act(() => mounted.current().setDescription('   '));

        act(() => mounted.current().submit());

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect((stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)[0]!.body as { description: unknown }).description).toBeNull();
    });

    it('sends nothing for an empty name', async () => {
        const stub = serve();
        const { mounted } = await mount(savedReportFixture());
        act(() => mounted.current().setName('   '));

        expect(mounted.current().trimmed).toBe('');
        act(() => mounted.current().submit());

        expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)).toHaveLength(0);
    });

    it('says a name already taken under the field while the field holds it, and stays open', async () => {
        serve('Report Z');
        const { mounted, onClose } = await mount(savedReportFixture());
        act(() => mounted.current().setName('Report Z'));

        act(() => mounted.current().submit());

        await waitFor(() => expect(mounted.current().nameTaken).toBe(true));
        expect(mounted.current().nameError).toBe('You already have a report named Report Z.');
        expect(mounted.current().otherError).toBeNull();
        expect(onClose).not.toHaveBeenCalled();
        act(() => mounted.current().setName('Report Z2'));
        expect(mounted.current().nameTaken).toBe(false);
        expect(mounted.current().nameError).toBeNull();
    });

    it('says any other refusal above the buttons, in the server\'s words', async () => {
        stubFetch()
            .on('GET', /^\/api\/ledgers$/, [])
            .on('PATCH', /\/reports\/saved\/[^/]+$/, problem(404, 'That report is not yours.', 'not-found'));
        const { mounted } = await mount(savedReportFixture());

        act(() => mounted.current().submit());

        await waitFor(() => expect(mounted.current().otherError).toBe('That report is not yours.'));
        expect(mounted.current().nameTaken).toBe(false);
    });
});
