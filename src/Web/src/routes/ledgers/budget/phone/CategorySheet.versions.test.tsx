import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type FetchStub } from '@/lib/annotations/fetchStub';
import type { BudgetCategoryRow } from '@/lib/types';

import { installBudgetHarness, monthOf, renderBudget, row, serve, stored, TARGETS, targetOf } from './budgetPhoneTestKit';

// Edit versions on the phone Budget (ADR-0126 D3, ADR-0135 D4): a Save names the version the sheet
// opened on, a refusal for a stale cell opens the shared conflict sheet over the category sheet, and
// a refused write's line prints inside the sheet and goes when the sheet does. The server is mocked
// at fetch. Every name and figure is synthetic.

installBudgetHarness();

const CONFLICT = 'budget-targets-version-conflict';
const MONTH = '2026-12';

const cellOf = (amount: number, version: number) => ({
    categoryId: 'cat-a', month: MONTH, amount, currencyCode: 'USD', version,
});
const conflictOf = (current: unknown, currentVersion: number) => problem(
    409, 'This target was changed by someone else.', CONFLICT,
    { entity: 'budget-targets', entityId: 'cat-a', currentVersion, month: MONTH, current },
);

/** The month served from `state`, so a re-read after a write sees what a test set. */
function serveState(state: { rows: BudgetCategoryRow[] }): FetchStub {
    return serve({ month: () => monthOf(state.rows) });
}

const conflictDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/i });
const sheetOf = (name: string) => screen.findByRole('dialog', { name });

async function openCategoryA(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    await user.click(await screen.findByRole('button', { name: 'Category A' }));
    return sheetOf('Category A');
}

async function typeInto(user: ReturnType<typeof userEvent.setup>, sheet: HTMLElement, value: string) {
    const input = within(sheet).getByRole('spinbutton', { name: 'Target for Category A' });
    await user.clear(input);
    await user.type(input, value);
}

describe('the version a Save names', () => {
    it('sends the version the row shows, and 0 for a category with no cell', async () => {
        const state = { rows: [row('cat-a', 'Category A')] };
        const stub = serveState(state);
        stub.on('PUT', TARGETS, () => undefined);
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);

        await typeInto(user, sheet, '120');
        await user.click(within(sheet).getByRole('button', { name: 'Save target' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1));
        expect(stub.callsTo('PUT', TARGETS)[0]!.body).toEqual({
            categoryId: 'cat-a', month: MONTH, amount: 120, version: 0,
        });
    });

    it('sends the stored cell\'s version', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        stub.on('PUT', TARGETS, () => undefined);
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);

        await typeInto(user, sheet, '350');
        await user.click(within(sheet).getByRole('button', { name: 'Save target' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1));
        expect((stub.callsTo('PUT', TARGETS)[0]!.body as { version: number }).version).toBe(3);
    });

    it('names the version the sheet opened on, not one a refetch brought in while it was open', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        stub.on('PUT', TARGETS, () => undefined);
        const user = userEvent.setup();
        const { queryClient } = renderBudget('phone');
        const sheet = await openCategoryA(user);
        // Another writer sets the cell while the sheet is open, and the month is read again.
        state.rows = [stored('cat-a', 'Category A', 280, 5)];
        const reads = stub.callsTo('GET', /\/budget\/progress$/).length;
        await queryClient.invalidateQueries({ queryKey: ['budget-progress'] });
        await waitFor(() => expect(stub.callsTo('GET', /\/budget\/progress$/).length).toBeGreaterThan(reads));

        await typeInto(user, sheet, '350');
        await user.click(within(sheet).getByRole('button', { name: 'Save target' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1));
        expect((stub.callsTo('PUT', TARGETS)[0]!.body as { version: number }).version).toBe(3);
    });

    it('clears with the opened version in If-Match and the month in the query', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        stub.on('DELETE', targetOf('cat-a'), () => undefined);
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);

        await user.click(within(sheet).getByRole('button', { name: 'Clear target' }));

        await waitFor(() => expect(stub.callsTo('DELETE', targetOf('cat-a'))).toHaveLength(1));
        const call = stub.callsTo('DELETE', targetOf('cat-a'))[0]!;
        expect(call.headers.get('If-Match')).toBe('"3"');
        expect(call.search.get('month')).toBe(MONTH);
    });
});

describe('a write that succeeds', () => {
    it('closes the sheet and shows the re-read figure on the card', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        stub.on('PUT', TARGETS, () => { state.rows = [stored('cat-a', 'Category A', 350, 4)]; });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);

        await typeInto(user, sheet, '350');
        await user.click(within(sheet).getByRole('button', { name: 'Save target' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const card = (await screen.findByRole('button', { name: 'Category A' })).parentElement as HTMLElement;
        await waitFor(() => expect(card).toHaveTextContent('Target $350.00'));
    });
});

describe('a refusal', () => {
    it('prints the server\'s sentence in the sheet and leaves it open', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        stub.on('PUT', TARGETS, problem(400, 'A target cannot be saved right now.', 'budget-target-refused'));
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);

        await typeInto(user, sheet, '350');
        await user.click(within(sheet).getByRole('button', { name: 'Save target' }));

        const alert = await within(sheet).findByRole('alert');
        expect(alert).toHaveTextContent('A target cannot be saved right now.');
        expect(screen.getByRole('dialog', { name: 'Category A' })).toBeInTheDocument();
    });

    it('is gone from the page once the sheet is closed and the month steps (the notice belongs to its month)', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        stub.on('PUT', TARGETS, problem(400, 'A target cannot be saved right now.', 'budget-target-refused'));
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);
        await typeInto(user, sheet, '350');
        await user.click(within(sheet).getByRole('button', { name: 'Save target' }));
        await within(sheet).findByRole('alert');

        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await user.click(screen.getByRole('button', { name: 'Previous month' }));
        await user.click(await screen.findByRole('button', { name: 'Next month' }));
        const again = await openCategoryA(user);

        expect(within(again).queryByRole('alert')).toBeNull();
        expect(screen.queryByText('A target cannot be saved right now.')).toBeNull();
    });

    it('is gone when the sheet opens again on the same month', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        stub.on('PUT', TARGETS, problem(400, 'A target cannot be saved right now.', 'budget-target-refused'));
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);
        await typeInto(user, sheet, '350');
        await user.click(within(sheet).getByRole('button', { name: 'Save target' }));
        await within(sheet).findByRole('alert');
        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        const again = await openCategoryA(user);

        expect(within(again).queryByRole('alert')).toBeNull();
    });
});

describe('a cell changed meanwhile', () => {
    async function openConflict(stub: FetchStub, current: unknown, currentVersion: number) {
        stub.on('PUT', TARGETS, conflictOf(current, currentVersion));
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);
        await typeInto(user, sheet, '350');
        await user.click(within(sheet).getByRole('button', { name: 'Save target' }));
        return { user, sheet, dialog: await conflictDialog() };
    }

    it('lists only the target amount, mine beside the current one, over the category sheet', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        const { dialog } = await openConflict(stub, cellOf(280, 5), 5);

        expect(within(dialog).getAllByRole('rowheader')).toHaveLength(1);
        expect(within(dialog).getByRole('rowheader', { name: 'Target amount' })).toBeInTheDocument();
        expect(within(dialog).getByText('$350.00')).toBeInTheDocument();
        expect(within(dialog).getByText('$280.00')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Use current' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Keep mine' })).toBeInTheDocument();
    });

    it('Keep mine sends the same amount at the current version and closes both sheets', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        const { user, dialog } = await openConflict(stub, cellOf(280, 5), 5);
        stub.on('PUT', TARGETS, () => undefined);

        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(2));
        expect(stub.callsTo('PUT', TARGETS)[1]!.body).toEqual({
            categoryId: 'cat-a', month: MONTH, amount: 350, version: 5,
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('asks again when Keep mine meets another change', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        const { user, dialog } = await openConflict(stub, cellOf(280, 5), 5);
        stub.on('PUT', TARGETS, conflictOf(cellOf(270, 6), 6));

        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        const again = await waitFor(async () => {
            const d = await conflictDialog();
            expect(within(d).getByText('$270.00')).toBeInTheDocument();
            return d;
        });
        stub.on('PUT', TARGETS, () => undefined);
        await user.click(within(again).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(3));
        expect((stub.callsTo('PUT', TARGETS)[2]!.body as { version: number }).version).toBe(6);
    });

    it('Use current sends nothing more, reads the month again and closes the sheet on the current figure', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        const { user, dialog } = await openConflict(stub, cellOf(280, 5), 5);
        const reads = stub.callsTo('GET', /\/budget\/progress$/).length;
        state.rows = [stored('cat-a', 'Category A', 280, 5)];

        await user.click(within(dialog).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const card = (await screen.findByRole('button', { name: 'Category A' })).parentElement as HTMLElement;
        await waitFor(() => expect(card).toHaveTextContent('Target $280.00'));
        expect(stub.callsTo('GET', /\/budget\/progress$/).length).toBeGreaterThan(reads);
        expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1);
    });

    it('Cancel changes nothing, leaves the category sheet open and says why in it', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        const { user, sheet, dialog } = await openConflict(stub, cellOf(280, 5), 5);

        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

        expect(await within(sheet).findByText('This target was changed by someone else.')).toBeInTheDocument();
        expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1);
        expect(screen.queryByRole('dialog', { name: /changed while you were editing/i })).toBeNull();
        expect(screen.getByRole('dialog', { name: 'Category A' })).toBeInTheDocument();
    });

    it('a cell cleared meanwhile is listed against none, and Keep mine sets it again at version 0', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        const { user, dialog } = await openConflict(stub, null, 0);

        expect(within(dialog).getByText(/It was cleared since you loaded it/)).toBeInTheDocument();
        expect(within(dialog).getByText('(none)')).toBeInTheDocument();
        stub.on('PUT', TARGETS, () => undefined);

        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(2));
        expect(stub.callsTo('PUT', TARGETS)[1]!.body).toEqual({
            categoryId: 'cat-a', month: MONTH, amount: 350, version: 0,
        });
    });

    it('a clear that meets a changed cell asks with no fields to compare, and Keep mine clears at the current version', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 300, 3)] };
        const stub = serveState(state);
        stub.on('DELETE', targetOf('cat-a'), conflictOf(cellOf(280, 5), 5));
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openCategoryA(user);

        await user.click(within(sheet).getByRole('button', { name: 'Clear target' }));
        const dialog = await conflictDialog();
        expect(within(dialog).queryAllByRole('rowheader')).toHaveLength(0);
        stub.on('DELETE', targetOf('cat-a'), () => undefined);
        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('DELETE', targetOf('cat-a'))).toHaveLength(2));
        expect(stub.callsTo('DELETE', targetOf('cat-a'))[1]!.headers.get('If-Match')).toBe('"5"');
    });
});
