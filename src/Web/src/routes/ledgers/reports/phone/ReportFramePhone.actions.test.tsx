import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { triggerDownload } from '@/lib/download';

import {
    MEMBER, OPENED, historyIndex, installFrameHarness, renderFrame, savedReport, settle, type FrameOptions,
} from './frameTestKit';

vi.mock('@/lib/download', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/download')>()),
    triggerDownload: vi.fn(),
}));

/**
 * The report's ⋯ sheet and what it runs: Revert, Save, Save as…, Edit details… and the CSV items. Each write is
 * performed on the phone and on the desktop's header and the two requests compared. The server mocked at fetch;
 * every name and figure is invented.
 */

installFrameHarness();

type Layout = 'phone' | 'desktop';
const LAYOUTS: readonly Layout[] = ['phone', 'desktop'];

/** The saved report opened and then changed: six months where it saved twelve. */
const EDITED = OPENED.replace('windowCount=12', 'windowCount=6');

const user = () => userEvent.setup();

async function openActions(u: ReturnType<typeof userEvent.setup>, title = 'Report A') {
    await screen.findByRole('heading', { level: 1 });
    await u.click(screen.getByRole('button', { name: 'More' }));
    return within(await screen.findByRole('dialog', { name: title }));
}

/** The sheet's actions, as their rows read (its Close is the title bar's). */
const labelsOf = (sheet: { getAllByRole: (role: string) => HTMLElement[] }) =>
    sheet.getAllByRole('button').filter((b) => b.getAttribute('aria-label') !== 'Close').map((b) => b.textContent ?? '');

/** Reads a blob's text, as a browser does when it saves it. */
function textOf(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
    });
}

const TABLE = { fileName: 'report-a.csv', build: () => 'Group,Total\r\nGroup 1,12.34' };
const SERVER = { label: 'Lines A as CSV', fileName: 'lines-a.csv', fetch: async () => new Blob(['a,b\r\n1,2'], { type: 'text/csv' }), count: 3 };

describe('the actions sheet lists what the reader may do', () => {
    it('the owner of an edited saved report: Revert, Save, Save as…, Edit details…, then the CSV items, and never Print', async () => {
        const u = user();
        renderFrame({
            search: EDITED, reports: [savedReport()],
            exports: { question: 'q', table: TABLE, serverCsv: SERVER },
        });
        const sheet = await openActions(u);
        // Settled content first: the CSV items arrive with the sheet, so "no Print" is read of a full list.
        expect(await sheet.findByRole('button', { name: /Table as CSV/ })).toBeInTheDocument();
        await waitFor(() => expect(sheet.getByRole('button', { name: 'Save' })).toBeInTheDocument());

        expect(labelsOf(sheet)).toEqual([
            'Revert', 'Save', 'Save as…', 'Edit details…', 'Table as CSVas shown', 'Lines A as CSVall 3',
        ]);
        expect(sheet.queryByRole('button', { name: /Print/ })).toBeNull();
    });

    it('a report another member owns: Save as… only, no Save and no Edit details…', async () => {
        const u = user();
        renderFrame({
            search: OPENED, reader: MEMBER, reports: [savedReport()],
            exports: { question: 'q', table: TABLE },
        });
        const sheet = await openActions(u);
        expect(await sheet.findByRole('button', { name: /Table as CSV/ })).toBeInTheDocument();
        // The reports have been read by now: the owner's list would hold Save.
        await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Report A'));
        await settle();
        expect(labelsOf(sheet)).toEqual(['Save as…', 'Table as CSVas shown']);
    });

    it('a report that was never saved: Save as… only', async () => {
        const u = user();
        renderFrame({ search: 'measure=Spending&groupBy=Category&bucket=Month&dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true' });
        const sheet = await openActions(u, 'Income and Expenses');
        expect(labelsOf(sheet)).toEqual(['Save as…']);
    });
});

describe('Save', () => {
    async function save(layout: Layout, opts: FrameOptions) {
        const u = user();
        const frame = renderFrame({ ...opts, desktop: layout === 'desktop' });
        if (layout === 'desktop') {
            await u.click(await screen.findByRole('button', { name: 'Save' }));
        } else {
            const sheet = await openActions(u);
            await waitFor(() => expect(sheet.getByRole('button', { name: 'Save' })).toBeInTheDocument());
            await u.click(sheet.getByRole('button', { name: 'Save' }));
        }
        await waitFor(() => expect(frame.stub.callsTo('PATCH', /\/reports\/saved\//)).toHaveLength(1));
        return frame;
    }

    it('overwrites the saved report with the spec on screen, the same request on both layouts', async () => {
        const sent: unknown[] = [];
        for (const layout of LAYOUTS) {
            const { stub } = await save(layout, { search: EDITED, reports: [savedReport()] });
            const [call] = stub.callsTo('PATCH', /\/reports\/saved\//);
            expect(call!.path).toMatch(/\/reports\/saved\/rep-1$/);
            sent.push(call!.body);
            expect(stub.callsTo('POST', /\/reports\/saved$/)).toHaveLength(0);
            // Phone and desktop in one file: each starts from a clean page.
            document.body.innerHTML = '';
        }
        expect(sent[0]).toEqual(sent[1]);
        expect(sent[0]).toMatchObject({ spec: { windowCount: 6 } });
    });

    it('the report is no longer Edited once saved, and the URL is not moved by it', async () => {
        const { searchOf } = await save('phone', { search: EDITED, reports: [savedReport()] });
        await waitFor(() => expect(screen.queryByText('Edited')).toBeNull());
        await settle();
        expect(searchOf().windowCount).toBe(6);
        expect(searchOf().saved).toBe('rep-1');
    });
});

describe('Save as…', () => {
    async function saveAs(layout: Layout, opts: FrameOptions, name: string, share: boolean) {
        const u = user();
        const frame = renderFrame({ ...opts, desktop: layout === 'desktop' });
        await screen.findByRole('heading', { level: 1 });
        const page = historyIndex();
        if (layout === 'desktop') {
            await u.click(await screen.findByRole('button', { name: 'Save as…' }));
        } else {
            const sheet = await openActions(u);
            await u.click(sheet.getByRole('button', { name: 'Save as…' }));
        }
        const field = await screen.findByLabelText('Name');
        await u.clear(field);
        await u.type(field, name);
        if (share) await u.click(screen.getByRole('checkbox', { name: /share with this ledger/i }));
        // The desktop's header holds its own Save; the form's is the last.
        await u.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!);
        return { ...frame, page };
    }

    it('creates a copy with the description carried, private unless shared: the same request on both layouts', async () => {
        for (const share of [false, true]) {
            const bodies: unknown[] = [];
            for (const layout of LAYOUTS) {
                const { stub } = await saveAs(layout, { search: EDITED, reports: [savedReport()] }, 'Report B', share);
                await waitFor(() => expect(stub.callsTo('POST', /\/reports\/saved$/)).toHaveLength(1));
                bodies.push(stub.callsTo('POST', /\/reports\/saved$/)[0]!.body);
                document.body.innerHTML = '';
            }
            expect(bodies[0]).toEqual(bodies[1]);
            expect(bodies[0]).toMatchObject({
                name: 'Report B', visibility: share ? 'ledger' : 'private', description: 'What report A is for.',
            });
        }
    });

    it('lands on the new report: the address names it, and the page is still the report', async () => {
        const { router, searchOf, page } = await saveAs('phone', { search: EDITED, reports: [savedReport()] }, 'Report B', false);
        await waitFor(() => expect(searchOf().saved).toBe('rep-new'));
        await settle();
        expect(searchOf().name).toBe('Report B');
        expect(searchOf().windowCount).toBe(6);
        // The sheet's history entry was given back without taking the page with it.
        expect(router.state.location.pathname).toBe('/ledgers/ledger-1/reports/view');
        expect(screen.queryByRole('dialog', { name: 'Save as…' })).toBeNull();
        // And it left no entry of the sheet behind: Back from the report leaves it.
        expect(historyIndex()).toBe(page);
    });

    it('says a name the owner already uses under the field, in the server\'s words, and Save stays pressable', async () => {
        const u = user();
        await saveAs('phone', { search: EDITED, reports: [savedReport()], taken: 'Report B' }, 'Report B', false);

        const sheet = within(await screen.findByRole('dialog', { name: 'Save as…' }));
        const message = await sheet.findByRole('alert');
        expect(message).toHaveTextContent('You already have a report named Report B.');
        const field = sheet.getByLabelText('Name');
        expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(field).toHaveAccessibleDescription('You already have a report named Report B.');
        expect(sheet.getByRole('button', { name: 'Save' })).toBeEnabled();

        await u.clear(field);
        await u.type(field, 'Report C');
        await u.click(sheet.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save as…' })).toBeNull());
    });

    it('cannot be pressed without a name', async () => {
        const u = user();
        renderFrame({ search: EDITED, reports: [savedReport()] });
        const sheet = await openActions(u);
        await u.click(sheet.getByRole('button', { name: 'Save as…' }));
        const field = await screen.findByLabelText('Name');
        await u.clear(field);
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
});

describe('Revert', () => {
    it('puts the saved question back in the address, once, and it stays', async () => {
        const u = user();
        const { navigate, searchOf } = renderFrame({ search: EDITED, reports: [savedReport()] });
        await screen.findByRole('heading', { level: 1 });
        const page = historyIndex();
        const sheet = await openActions(u);
        await u.click(await sheet.findByRole('button', { name: 'Revert' }));

        // The saved question, whole: the stored spec spells no window, so the address spells none either.
        await waitFor(() => expect(searchOf().windowCount).toBeUndefined());
        await settle();
        expect(searchOf()).toMatchObject({ saved: 'rep-1', name: 'Report A', measure: 'Spending', groupBy: 'Category' });
        expect(searchOf().windowCount).toBeUndefined();
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(historyIndex()).toBe(page);
        expect(screen.queryByText('Edited')).toBeNull();
        expect(screen.queryByRole('dialog', { name: 'Report A' })).toBeNull();
    });
});

describe('Edit details…', () => {
    async function edit(layout: Layout) {
        const u = user();
        const frame = renderFrame({ search: OPENED, reports: [savedReport()], desktop: layout === 'desktop' });
        await screen.findByRole('heading', { level: 1 });
        const page = historyIndex();
        if (layout === 'desktop') {
            await u.click(await screen.findByRole('button', { name: 'More actions' }));
            await u.click(await screen.findByRole('menuitem', { name: 'Edit details…' }));
        } else {
            const sheet = await openActions(u);
            await waitFor(() => expect(sheet.getByRole('button', { name: 'Edit details…' })).toBeInTheDocument());
            await u.click(sheet.getByRole('button', { name: 'Edit details…' }));
        }
        const name = await screen.findByLabelText('Name');
        await u.clear(name);
        await u.type(name, 'Report B');
        const description = screen.getByLabelText('Description');
        await u.clear(description);
        await u.type(description, 'A new purpose.');
        await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(frame.stub.callsTo('PATCH', /\/reports\/saved\//)).toHaveLength(1));
        return { ...frame, page };
    }

    it('writes the same details on both layouts, and the rename reaches the address on the phone', async () => {
        const bodies: unknown[] = [];
        for (const layout of LAYOUTS) {
            const frame = await edit(layout);
            bodies.push(frame.stub.callsTo('PATCH', /\/reports\/saved\//)[0]!.body);
            if (layout === 'phone') {
                await waitFor(() => expect(frame.searchOf().name).toBe('Report B'));
                await settle();
                expect(frame.searchOf().saved).toBe('rep-1');
                expect(frame.router.state.location.pathname).toBe('/ledgers/ledger-1/reports/view');
                expect(historyIndex()).toBe(frame.page);
            }
            document.body.innerHTML = '';
        }
        expect(bodies[0]).toEqual(bodies[1]);
        expect(bodies[0]).toMatchObject({ name: 'Report B', description: 'A new purpose.' });
    });
});

describe('the CSV items', () => {
    beforeEach(() => { vi.mocked(triggerDownload).mockClear(); });

    /** The files the layout saves for its export, as name and text. */
    async function filesOf(layout: Layout, item: RegExp): Promise<Array<[string, string]>> {
        vi.mocked(triggerDownload).mockClear();
        const u = user();
        renderFrame({
            search: OPENED, reports: [savedReport()], desktop: layout === 'desktop',
            exports: { question: 'q', table: TABLE, serverCsv: SERVER },
        });
        if (layout === 'desktop') {
            await u.click(await screen.findByRole('button', { name: 'Export' }));
            await u.click(await screen.findByRole('menuitem', { name: item }));
        } else {
            const sheet = await openActions(u);
            await u.click(await sheet.findByRole('button', { name: item }));
        }
        await waitFor(() => expect(triggerDownload).toHaveBeenCalledTimes(1));
        const [blob, name] = vi.mocked(triggerDownload).mock.calls[0]!;
        document.body.innerHTML = '';
        return [[name, await textOf(blob)]];
    }

    it.each([/Table as CSV/, /Lines A as CSV/])('%s saves the same file, byte for byte, as the desktop\'s Export menu', async (item) => {
        const phone = await filesOf('phone', item);
        const desktop = await filesOf('desktop', item);
        expect(phone).toEqual(desktop);
        expect(phone[0]![1]).toContain(item.source.startsWith('Table') ? 'Group 1,12.34' : '1,2');
    });

    it('says a failed export in the export\'s own words, on the page', async () => {
        const u = user();
        renderFrame({
            search: OPENED, reports: [savedReport()],
            exports: { question: 'q', table: { fileName: 'x.csv', build: () => { throw new Error('The table is too large.'); } } },
        });
        const sheet = await openActions(u);
        await u.click(await sheet.findByRole('button', { name: /Table as CSV/ }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The table is too large.');
        expect(triggerDownload).not.toHaveBeenCalled();
    });
});
