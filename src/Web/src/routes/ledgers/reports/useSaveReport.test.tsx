import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { problem, stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import { POSITIONS } from '@/lib/boundaryTestFixtures';
import type { ReportSpec, SavedReport } from '@/types/report';

import { REPORT_OTHER, REPORT_OWNER, mountReportHook, savedReportFixture } from './reportHookTestKit';
import { useReportSpec } from './useReportSpec';
import { useSaveReport } from './useSaveReport';

// Save and Save as, shared by the desktop control and the phone's Save as sheet: Save only for the
// owner of the loaded report, Save as always, the name-taken refusal as the field's own, and the
// spec written exactly as the view holds it. The server mocked at fetch. Every name is invented.

// The layout hold is recorded, not applied: the Save as form holds the layout while it is open.
const held = vi.hoisted(() => ({ args: [] as boolean[] }));
vi.mock('@/lib/layoutMode', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/layoutMode')>()),
    useLayoutHold: (active = true) => { held.args.push(active); },
}));

const lastHold = () => held.args[held.args.length - 1];

beforeEach(() => {
    held.args = [];
});

afterEach(() => {
    vi.unstubAllGlobals();
});

const OPENED = 'saved=rep-1&name=Report%20A&measure=Spending&groupBy=Category&bucket=Month';

function serve(reports: SavedReport[], opts: { reader?: typeof REPORT_OWNER; taken?: string } = {}) {
    return stubFetch()
        .on('GET', /^\/api\/auth\/me$/, opts.reader ?? REPORT_OWNER)
        .on('GET', /\/reports\/saved$/, () => reports)
        .on('GET', /\/reports\/pins$/, [])
        .on('PATCH', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => ({ ...reports[0]!, spec: (call.body as { spec: ReportSpec }).spec }))
        .on('POST', /\/reports\/saved$/, (call: StubbedCall) => {
            const body = call.body as { name: string };
            if (opts.taken !== undefined && body.name === opts.taken) {
                return problem(422, `You already have a report named ${opts.taken}.`, 'saved-report-name-taken');
            }
            return savedReportFixture({ id: 'rep-2', name: body.name });
        });
}

function mount(search: string, onSaved: (r: SavedReport) => void = () => undefined, specOver?: Partial<ReportSpec>) {
    return mountReportHook(() => {
        const s = useReportSpec(undefined, 'Income and Expenses');
        return useSaveReport({
            ledgerId: s.ledgerId,
            spec: specOver ? { ...s.spec, ...specOver } : s.spec,
            savedId: s.search.saved,
            savedName: s.search.name,
            onSaved,
        });
    }, { search });
}

describe('useSaveReport: who may save over what', () => {
    it('offers Save to the owner of the loaded report, and only once both are known', async () => {
        serve([savedReportFixture()]);
        const mounted = await mount(OPENED);

        expect(mounted.current().canOverwrite).toBe(false);
        await waitFor(() => expect(mounted.current().canOverwrite).toBe(true));
    });

    it('offers Save as alone for a report someone else owns, and for a view that is no saved report', async () => {
        serve([savedReportFixture()], { reader: REPORT_OTHER });
        const shared = await mount(OPENED);
        await waitFor(() => expect(shared.queryClient.isFetching()).toBe(0));
        expect(shared.current().canOverwrite).toBe(false);

        const fresh = await mount('groupBy=Payee');
        expect(fresh.current().canOverwrite).toBe(false);
    });
});

describe('useSaveReport: Save', () => {
    it('overwrites the loaded report with the spec on screen, says it at once, and reports it saved', async () => {
        const stub = serve([savedReportFixture()]);
        const onSaved = vi.fn();
        const mounted = await mount(OPENED, onSaved);
        await waitFor(() => expect(mounted.current().canOverwrite).toBe(true));

        act(() => mounted.current().save());

        await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
        const [call] = stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/);
        expect(Object.keys(call!.body as object)).toEqual(['spec']);
        expect((call!.body as { spec: ReportSpec }).spec).toMatchObject({ measure: 'Spending', groupBy: 'Category', bucket: 'Month' });
        expect(mounted.current().busy).toBe(false);
    });

    // A bound is a plain number in the spec and carries no currency, so the matrix's currency
    // dimension collapses here: the body is the same for JPY, USD and KWD (the filter rounds a
    // typed bound at its currency's places before it is in the spec, not the save).
    it.each(POSITIONS)('sends the amount bounds exactly as the spec holds them: $name position', async (position) => {
        const minAmount = Number(position.quantity);
        // An inexact float product for the large fractional shape.
        const maxAmount = Number(position.buyPrice) * Number(position.quantity);
        const stub = serve([savedReportFixture()]);
        const mounted = await mount(OPENED, () => undefined, { minAmount, maxAmount });
        await waitFor(() => expect(mounted.current().canOverwrite).toBe(true));

        act(() => mounted.current().save());

        await waitFor(() => expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)).toHaveLength(1));
        const sent = (stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)[0]!.body as { spec: ReportSpec }).spec;
        expect(sent.minAmount).toBe(minAmount);
        expect(sent.maxAmount).toBe(maxAmount);
    });

    it.each([12.345, 1.005, 1234.5, 1.2345])('sends a bound of %s as it was typed, never rounded by the save', async (bound) => {
        const stub = serve([savedReportFixture()]);
        const mounted = await mount(OPENED, () => undefined, { minAmount: bound });
        await waitFor(() => expect(mounted.current().canOverwrite).toBe(true));

        act(() => mounted.current().save());

        await waitFor(() => expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)).toHaveLength(1));
        expect((stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)[0]!.body as { spec: ReportSpec }).spec.minAmount).toBe(bound);
    });
});

describe('useSaveReport: Save as', () => {
    it('starts the name from the loaded report\'s, as a copy, or from the figure\'s name for an unsaved report', async () => {
        serve([savedReportFixture()]);
        const loaded = await mount(OPENED);
        act(() => loaded.current().toggleSaveAs());
        expect(loaded.current().naming).toBe(true);
        expect(loaded.current().name).toBe('Report A (copy)');

        const unsaved = await mount('name=Category%20A%20%C2%B7%202026-Q3');
        act(() => unsaved.current().toggleSaveAs());
        expect(unsaved.current().name).toBe('Category A · 2026-Q3');

        const blank = await mount('groupBy=Payee');
        act(() => blank.current().toggleSaveAs());
        expect(blank.current().name).toBe('');
        act(() => blank.current().toggleSaveAs());
        expect(blank.current().naming).toBe(false);
    });

    it('creates a private copy with the loaded report\'s description, then clears its form and reports it saved', async () => {
        const stub = serve([savedReportFixture()]);
        const onSaved = vi.fn();
        const mounted = await mount(OPENED, onSaved);
        await waitFor(() => expect(mounted.current().canOverwrite).toBe(true));
        act(() => mounted.current().toggleSaveAs());
        act(() => mounted.current().setName('  Report B  '));

        act(() => mounted.current().saveAs());

        await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
        const [call] = stub.callsTo('POST', /\/reports\/saved$/);
        expect(call!.body).toMatchObject({
            name: 'Report B', visibility: 'private', description: 'What report A is for.',
            spec: { measure: 'Spending', groupBy: 'Category' },
        });
        await waitFor(() => expect(mounted.current().naming).toBe(false));
        expect(mounted.current().name).toBe('');
        expect(mounted.current().shared).toBe(false);
    });

    it('shares with the ledger when asked, and with no description for a report that was never saved', async () => {
        const stub = serve([savedReportFixture()]);
        const mounted = await mount('groupBy=Payee');
        act(() => mounted.current().toggleSaveAs());
        act(() => mounted.current().setName('Report C'));
        act(() => mounted.current().setShared(true));

        act(() => mounted.current().saveAs());

        await waitFor(() => expect(stub.callsTo('POST', /\/reports\/saved$/)).toHaveLength(1));
        expect(stub.callsTo('POST', /\/reports\/saved$/)[0]!.body).toMatchObject({ visibility: 'ledger', description: null });
    });

    it('sends nothing for a blank name', async () => {
        const stub = serve([savedReportFixture()]);
        const mounted = await mount('groupBy=Payee');
        act(() => mounted.current().toggleSaveAs());
        act(() => mounted.current().setName('   '));

        expect(mounted.current().canSubmit).toBe(false);
        act(() => mounted.current().saveAs());

        expect(stub.callsTo('POST', /\/reports\/saved$/)).toHaveLength(0);
    });

    it('marks a name the owner already uses while the field holds it, and lets it go when the name changes', async () => {
        serve([savedReportFixture()], { taken: 'Report A' });
        const mounted = await mount('groupBy=Payee');
        act(() => mounted.current().toggleSaveAs());
        act(() => mounted.current().setName('Report A'));

        act(() => mounted.current().saveAs());

        await waitFor(() => expect(mounted.current().nameTaken).toBe(true));
        expect(mounted.current().error?.message).toBe('You already have a report named Report A.');
        // Still open, and still pressable: changing a word is the fix.
        expect(mounted.current().naming).toBe(true);
        expect(mounted.current().canSubmit).toBe(true);
        act(() => mounted.current().setName('Report A2'));
        expect(mounted.current().nameTaken).toBe(false);
    });

    it('says a refusal that is no clash of names without marking the field', async () => {
        stubFetch()
            .on('GET', /^\/api\/auth\/me$/, REPORT_OWNER)
            .on('GET', /\/reports\/saved$/, [])
            .on('POST', /\/reports\/saved$/, problem(400, 'A benchmark must be a symbol.', 'bad-benchmark'));
        const mounted = await mount('groupBy=Payee');
        act(() => mounted.current().toggleSaveAs());
        act(() => mounted.current().setName('Report D'));

        act(() => mounted.current().saveAs());

        await waitFor(() => expect(mounted.current().error).toBeDefined());
        expect(mounted.current().nameTaken).toBe(false);
        expect(mounted.current().error?.message).toBe('A benchmark must be a symbol.');
    });
});

describe('useSaveReport: the layout hold', () => {
    it('holds the layout while the Save as form is open, so a typed name survives a window flip, and lets go when it closes', async () => {
        stubFetch()
            .on('GET', /^\/api\/auth\/me$/, REPORT_OWNER)
            .on('GET', /\/reports\/saved$/, [])
            .on('GET', /\/reports\/pins$/, []);
        const mounted = await mount('groupBy=Payee');
        expect(held.args.length).toBeGreaterThan(0);
        expect(lastHold()).toBe(false);

        act(() => mounted.current().openSaveAs());
        act(() => mounted.current().setName('Report E'));
        expect(lastHold()).toBe(true);

        act(() => mounted.current().closeSaveAs());
        expect(lastHold()).toBe(false);

        act(() => mounted.current().toggleSaveAs());
        expect(lastHold()).toBe(true);
        act(() => mounted.current().toggleSaveAs());
        expect(lastHold()).toBe(false);
    });
});
