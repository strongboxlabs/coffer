import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { LayoutNameDialog } from '@/components/imports/LayoutNameDialog';
import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { CsvMapping } from '@/lib/types';
import { LAYOUT_NAME_TAKEN, layoutUpdatedOn, useImportLayouts } from './useImportLayouts';

// The saved layouts' state and writes (useImportLayouts), which the desktop's panel and the phone's Import
// layouts share, the server mocked at fetch; and the name dialog's sheet placement. A layout's name is
// written, never an amount, so no money is written: the cases hold the request line and body, which both
// drawings send. Every name is invented.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const MAPPINGS_URL = `/api/ledgers/${LEDGER_ID}/csv-mappings`;

function layout(id: string, name: string): CsvMapping {
    return {
        id, name, definitionYaml: `# Layout ${name}\nversion: 1\ndateColumn: 0\n`, schemaVersion: 1,
        createdAt: '2026-02-01T10:00:00Z', updatedAt: '2026-03-04T10:00:00Z',
    };
}
const LAYOUT_A = layout('m1', 'Card statement A');
const LAYOUT_B = layout('m2', 'Bank export B');

let stub: FetchStub;
let queryClient: QueryClient;
beforeEach(() => {
    stub = stubFetch();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => { vi.unstubAllGlobals(); });

const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

function seed(role: string, layouts: CsvMapping[] = [LAYOUT_A, LAYOUT_B]) {
    stub
        .on('GET', /\/api\/ledgers$/, () => [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', /\/csv-mappings$/, () => layouts);
}

describe('useImportLayouts: the list', () => {
    it('reads the layouts, and who may rename or delete them', async () => {
        seed('viewer');
        const { result } = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        expect(result.current.loading).toBe(true);
        await waitFor(() => expect(result.current.layouts).toHaveLength(2));
        expect(result.current.loading).toBe(false);
        expect(result.current.loadError).toBeNull();
        expect(result.current.canEdit).toBe(false);

        queryClient.clear();
        seed('editor');
        const editor = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        await waitFor(() => expect(editor.result.current.canEdit).toBe(true));
    });

    it('says why the layouts could not be read', async () => {
        seed('owner');
        stub.on('GET', /\/csv-mappings$/, () => problem(500, 'The layouts could not be read.'));
        const { result } = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.loadError).toBe('The layouts could not be read.'));
    });

    it('prints the date a layout was last changed as every layout line does', () => {
        expect(layoutUpdatedOn(LAYOUT_A)).toBe(new Date('2026-03-04T10:00:00Z').toLocaleDateString());
    });
});

describe('useImportLayouts: rename', () => {
    it('puts the new name with the stored document back unchanged, then closes and reads the list again', async () => {
        seed('owner');
        stub.on('PUT', /\/csv-mappings\/[^/]+$/, () => layout('m1', 'Card statement A2'));
        const { result } = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.layouts).toHaveLength(2));

        act(() => result.current.setRenaming(LAYOUT_A));
        const before = stub.callsTo('GET', /\/csv-mappings$/).length;
        act(() => result.current.rename('Card statement A2'));
        await waitFor(() => expect(result.current.renaming).toBeNull());
        const calls = stub.callsTo('PUT', /\/csv-mappings\/[^/]+$/);
        expect(calls).toHaveLength(1);
        expect(calls[0].path).toBe(`${MAPPINGS_URL}/m1`);
        // The update replaces the whole row, so the document goes back as it was stored.
        expect(calls[0].body).toEqual({ name: 'Card statement A2', definitionYaml: LAYOUT_A.definitionYaml });
        await waitFor(() => expect(stub.callsTo('GET', /\/csv-mappings$/).length).toBeGreaterThan(before));
    });

    it('allows the layout\'s own name, and refuses another layout\'s in any case', async () => {
        seed('owner');
        const { result } = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.layouts).toHaveLength(2));

        // Nothing picked: nothing to clash with.
        expect(result.current.renameProblem('Bank export B')).toBeNull();
        act(() => result.current.setRenaming(LAYOUT_A));
        expect(result.current.renameProblem('Card statement A')).toBeNull();
        expect(result.current.renameProblem('CARD STATEMENT A')).toBeNull();
        expect(result.current.renameProblem('bank EXPORT b')).toBe(LAYOUT_NAME_TAKEN);
        expect(result.current.renameProblem('Layout C')).toBeNull();
        expect(LAYOUT_NAME_TAKEN).toBe('A layout is already called that.');
    });

    it('says why a refused rename failed, and forgets it when the rename is closed', async () => {
        seed('owner');
        stub.on('PUT', /\/csv-mappings\/[^/]+$/, () => problem(409, 'That name is taken.'));
        const { result } = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.layouts).toHaveLength(2));

        act(() => result.current.setRenaming(LAYOUT_A));
        act(() => result.current.rename('Bank export B'));
        await waitFor(() => expect(result.current.renameError).toBe('That name is taken.'));
        expect(result.current.renaming).toEqual(LAYOUT_A);

        act(() => result.current.closeRename());
        expect(result.current.renaming).toBeNull();
        await waitFor(() => expect(result.current.renameError).toBeNull());
    });
});

describe('useImportLayouts: delete', () => {
    it('deletes the picked layout, closes the question and reads the list again', async () => {
        seed('owner');
        stub.on('DELETE', /\/csv-mappings\/[^/]+$/, () => undefined);
        const { result } = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.layouts).toHaveLength(2));

        // Nothing picked: nothing is sent.
        act(() => result.current.confirmDelete());
        expect(stub.callsTo('DELETE', /\/csv-mappings\//)).toHaveLength(0);

        act(() => result.current.setDeleting(LAYOUT_B));
        const before = stub.callsTo('GET', /\/csv-mappings$/).length;
        act(() => result.current.confirmDelete());
        await waitFor(() => expect(result.current.deleting).toBeNull());
        const calls = stub.callsTo('DELETE', /\/csv-mappings\/[^/]+$/);
        expect(calls).toHaveLength(1);
        expect(calls[0].path).toBe(`${MAPPINGS_URL}/m2`);
        expect(calls[0].body).toBeUndefined();
        await waitFor(() => expect(stub.callsTo('GET', /\/csv-mappings$/).length).toBeGreaterThan(before));
    });

    it('keeps the question open and says why when the delete is refused', async () => {
        seed('owner');
        stub.on('DELETE', /\/csv-mappings\/[^/]+$/, () => problem(403, 'Only an owner or editor can delete.'));
        const { result } = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.layouts).toHaveLength(2));

        act(() => result.current.setDeleting(LAYOUT_A));
        act(() => result.current.confirmDelete());
        await waitFor(() => expect(result.current.deleteError).toBe('Only an owner or editor can delete.'));
        expect(result.current.deleting).toEqual(LAYOUT_A);
    });

    it('forgets a refused delete when the question is cancelled, so the next layout\'s question opens clean', async () => {
        seed('owner');
        stub.on('DELETE', /\/csv-mappings\/[^/]+$/, () => problem(403, 'Only an owner or editor can delete.'));
        const { result } = renderHook(() => useImportLayouts(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.layouts).toHaveLength(2));

        act(() => result.current.setDeleting(LAYOUT_A));
        act(() => result.current.confirmDelete());
        await waitFor(() => expect(result.current.deleteError).toBe('Only an owner or editor can delete.'));

        act(() => result.current.setDeleting(null));
        act(() => result.current.setDeleting(LAYOUT_B));
        expect(result.current.deleting).toEqual(LAYOUT_B);
        expect(result.current.deleteError).toBeNull();
    });
});

const sheetDepth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;

describe('LayoutNameDialog placement', () => {
    function renderDialog(placement?: 'centred' | 'sheet', over: { pending?: boolean } = {}) {
        const onSubmit = vi.fn();
        const onClose = vi.fn();
        render(
            <LayoutNameDialog
                title="Rename layout"
                label="Name"
                initialName="Card statement A"
                submitLabel="Rename"
                pending={over.pending ?? false}
                error={null}
                validateName={(n) => (n === 'Taken' ? 'A layout is already called that.' : null)}
                onSubmit={onSubmit}
                onClose={onClose}
                placement={placement}
            />,
        );
        return { onSubmit, onClose };
    }

    it('is the centred dialog by default: no grab bar, an inline footer, the desktop field', () => {
        renderDialog();
        const dialog = screen.getByRole('dialog', { name: 'Rename layout' });
        // Anchor: the dialog is drawn with its title, so the absence below is of the bar, not of the dialog.
        expect(within(dialog).getByRole('heading', { name: 'Rename layout' })).toBeInTheDocument();
        expect(dialog.querySelector('.h-fixed-6px')).toBeNull();
        expect(within(dialog).getByRole('button', { name: 'Rename' })).not.toHaveClass('h-control-48px');
        expect(dialog.className).toContain('max-w-sm');
        expect(dialog.className).not.toContain('rounded-t-lg');
        expect(dialog.querySelector('.h-control-48px')).toBeNull();
        expect(within(dialog).getByRole('textbox')).toHaveClass('h-control-40px');
    });

    it('is a bottom sheet with the phone\'s 48 px field, and the same words and rule', async () => {
        const { onSubmit } = renderDialog('sheet');
        const user = userEvent.setup();
        const dialog = screen.getByRole('dialog', { name: 'Rename layout' });
        expect(dialog.className).toContain('rounded-t-lg');
        expect(dialog.className).not.toContain('max-w-sm');
        // The partial-height sheet draws its grab bar, and its stacked footer's buttons are at the touch size.
        expect(dialog.querySelector('.h-fixed-6px')).not.toBeNull();
        expect(within(dialog).getByRole('button', { name: 'Rename' })).toHaveClass('h-control-48px');
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveClass('h-control-48px');
        const field = within(dialog).getByRole('textbox');
        expect(field).toHaveClass('h-control-48px');
        expect(field).toHaveValue('Card statement A');

        await user.clear(field);
        await user.type(field, 'Taken');
        expect(within(dialog).getByRole('alert')).toHaveTextContent('A layout is already called that.');
        expect(within(dialog).getByRole('button', { name: 'Rename' })).toBeDisabled();

        await user.clear(field);
        await user.type(field, '  Layout C  ');
        await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
        expect(onSubmit).toHaveBeenCalledWith('Layout C');
    });

    it('as a sheet, lets Back close it when nothing is being saved', async () => {
        const { onClose } = renderDialog('sheet');
        await waitFor(() => expect(sheetDepth()).toBe(1));

        await pressBack();

        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('as a sheet, refuses Back while the write is in flight, and keeps the sheet open', async () => {
        const { onClose } = renderDialog('sheet', { pending: true });
        await waitFor(() => expect(sheetDepth()).toBe(1));

        await pressBack();

        // The Back has been handled, and the sheet's entry is back under it.
        await waitFor(() => expect(sheetDepth()).toBe(1));
        expect(screen.getByRole('dialog', { name: 'Rename layout' })).toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
    });
});
