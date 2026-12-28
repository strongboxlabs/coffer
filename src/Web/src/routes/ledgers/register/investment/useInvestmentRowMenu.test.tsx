import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS } from '@/lib/boundaryTestFixtures';
import type { InvestmentRow } from '@/lib/types';

import type { InvestmentTxnDraft } from '../../investment-edit/validation';
import {
    ACCOUNTS, BROKERAGE, HEADER, INCOME_CAT, SETTLED, buyHint, feedRow, leg,
} from './investmentAcceptFixtures';
import { judgeInvestmentAccept } from './investmentAcceptJudgement';
import { useInvestmentRowMenu, type InvestmentRowMenuHandlers } from './useInvestmentRowMenu';
import type { InvestmentRegisterActions } from './useInvestmentRegisterActions';

/**
 * The investment register's row menu as a list of items: which a row offers, in what
 * order, and when one is unavailable and why. Mocked at `fetch` for the leg read Accept
 * waits for. A hint row's Accept runs over the boundary matrix (engineering standards
 * 5.2.1): choosing it hands the editor's own body, at the feed's figures, to the save.
 * Every name and figure is synthetic.
 */

const LEDGER = 'led-1';
const COUNTERPARTY = '55555555-5555-5555-5555-555555555555';

const row = (over: Partial<InvestmentRow> = {}): InvestmentRow => leg({
    accountId: BROKERAGE, amount: -10, investmentAction: 'misc', needsReview: false,
    counterpartyAccountId: COUNTERPARTY, ...over,
});

let stub: FetchStub;

function setup(openTarget: InvestmentRow | null) {
    stub = stubFetch();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const draft = { payee: 'Payee One' } as unknown as InvestmentTxnDraft;
    const actions = {
        approveMutation: { mutate: vi.fn() },
        acceptHintMutation: { mutate: vi.fn() },
        draftFromRow: vi.fn(async () => draft),
        duplicateDraftOf: vi.fn(async () => draft),
    } as unknown as InvestmentRegisterActions;
    const handlers: InvestmentRowMenuHandlers = {
        onEdit: vi.fn(),
        onDuplicate: vi.fn(),
        onCreateReminder: vi.fn(),
        onShowOtherSide: vi.fn(),
        onShowRawData: vi.fn(),
        onDelete: vi.fn(),
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(
        ({ target }: { target: InvestmentRow | null }) => useInvestmentRowMenu({
            ledgerId: LEDGER, accountId: BROKERAGE, accounts: ACCOUNTS, openTarget: target, actions, handlers,
        }),
        { wrapper, initialProps: { target: openTarget } },
    );
    const items = (target: InvestmentRow): ContextMenuItem[] => result.current.buildRowMenuItems(target);
    const item = (target: InvestmentRow, id: string) => items(target).find((i) => i.id === id);
    return { actions, handlers, items, item, rerender, draft };
}

afterEach(() => vi.unstubAllGlobals());

describe('useInvestmentRowMenu: which items a row offers', () => {
    it('offers an editable investment row Edit, Duplicate, Create reminder, Show other side, Show raw data and Delete, in that order', () => {
        const { items } = setup(null);

        expect(items(row()).map((i) => i.id))
            .toEqual(['edit', 'duplicate', 'create-reminder', 'show-other-side', 'raw', 'delete']);
    });

    it('leaves out Duplicate and Create reminder for a bank-shape row, which has no action to invert', () => {
        const { items } = setup(null);

        expect(items(row({ investmentAction: null })).map((i) => i.id))
            .toEqual(['edit', 'show-other-side', 'raw', 'delete']);
    });

    it('offers a read-only row only Show other side and Show raw data', () => {
        const { items } = setup(null);

        expect(items(row({ isReadOnly: true, needsReview: true })).map((i) => i.id))
            .toEqual(['show-other-side', 'raw']);
    });

    it('marks Delete as the dangerous item and disables Show other side on a row with no other side', () => {
        const { item } = setup(null);
        const lone = row({ counterpartyAccountId: null });

        expect(item(lone, 'delete')?.danger).toBe(true);
        expect(item(lone, 'show-other-side')?.disabled).toBe(true);
        expect(item(row(), 'show-other-side')?.disabled).toBe(false);
    });

    it('reads no legs for a menu that is not open', async () => {
        const { items } = setup(null);
        items(row({ needsReview: true }));

        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(stub.calls).toHaveLength(0);
    });
});

describe('useInvestmentRowMenu: what choosing an item does', () => {
    it('hands Edit the header, Show raw data and Delete the row, and Show other side the counterparty with the header to focus', () => {
        const { item, handlers } = setup(null);
        const target = row();

        item(target, 'edit')!.onSelect();
        item(target, 'raw')!.onSelect();
        item(target, 'delete')!.onSelect();
        item(target, 'show-other-side')!.onSelect();

        expect(handlers.onEdit).toHaveBeenCalledWith(HEADER);
        expect(handlers.onShowRawData).toHaveBeenCalledWith(target);
        expect(handlers.onDelete).toHaveBeenCalledWith(target);
        expect(handlers.onShowOtherSide).toHaveBeenCalledWith(COUNTERPARTY, HEADER);
    });

    it('does not navigate from a row with no other side', () => {
        const { item, handlers } = setup(null);

        item(row({ counterpartyAccountId: null }), 'show-other-side')!.onSelect();

        expect(handlers.onShowOtherSide).not.toHaveBeenCalled();
    });

    it('hands Duplicate the draft dated today and Create reminder the draft with this register as its source', async () => {
        const { item, handlers, actions, draft } = setup(null);
        const target = row();

        item(target, 'duplicate')!.onSelect();
        item(target, 'create-reminder')!.onSelect();

        await waitFor(() => expect(handlers.onDuplicate).toHaveBeenCalledWith(draft));
        await waitFor(() => expect(handlers.onCreateReminder)
            .toHaveBeenCalledWith({ sourceAccountId: BROKERAGE, draft }));
        expect(actions.duplicateDraftOf).toHaveBeenCalledWith(target, 'misc');
        expect(actions.draftFromRow).toHaveBeenCalledWith(target, 'misc');
    });
});

describe('useInvestmentRowMenu: Accept is the editor\'s', () => {
    it('is disabled, saying it is checking, while the row\'s legs are read, then says why the editor would refuse', async () => {
        const target = row({ needsReview: true });
        const { item, rerender } = setup(null);
        let release: (legs: InvestmentRow[]) => void = () => undefined;
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, new Promise<InvestmentRow[]>((resolve) => { release = resolve; }));

        rerender({ target });

        await waitFor(() => expect(item(target, 'accept')?.title)
            .toBe('Checking whether this transaction can be accepted…'));
        expect(item(target, 'accept')?.disabled).toBe(true);

        release(feedRow({}, -10));

        await waitFor(() => expect(item(target, 'accept')?.title).toBe('Pick an action.'));
        expect(item(target, 'accept')?.disabled).toBe(true);
    });

    it('is disabled, saying the transaction could not be read, when the legs read fails', async () => {
        const target = row({ needsReview: true });
        const { item, rerender } = setup(null);
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, problem(500, 'Broken.'));

        rerender({ target });

        await waitFor(() => expect(item(target, 'accept')?.title).toBe('The transaction could not be read.'));
    });

    it.each(POSITIONS)('saves a hint row of $name shares through the editor\'s save, with the body the editor\'s Accept builds', async (position) => {
        const target = row({ needsReview: true });
        const legs = feedRow(buyHint(position), -SETTLED[position.name]!);
        const { item, rerender, actions } = setup(null);
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, legs);

        rerender({ target });

        await waitFor(() => expect(item(target, 'accept')?.disabled).toBeUndefined());
        item(target, 'accept')!.onSelect();

        const verdict = judgeInvestmentAccept(HEADER, BROKERAGE, legs, ACCOUNTS);
        if (verdict.state !== 'ready') throw new Error('the fixture hint row must be acceptable');
        expect(actions.acceptHintMutation.mutate).toHaveBeenCalledWith({ headerId: HEADER, body: verdict.verdict.body });
        expect(actions.approveMutation.mutate).not.toHaveBeenCalled();
    });

    it('approves a row that is not a feed hint by its flag alone', async () => {
        const target = row({ needsReview: true });
        const { item, rerender, actions } = setup(null);
        stub.on('GET', /\/transactions\/[^/]+\/legs$/, [
            leg({
                accountId: BROKERAGE, amount: 10, investmentAction: 'misc', postingRole: 'income',
                origin: 'manual', providerKey: null,
            }),
            leg({
                accountId: INCOME_CAT, amount: -10, legIndex: 1, investmentAction: 'misc', postingRole: 'income',
                origin: 'manual', providerKey: null,
            }),
        ]);

        rerender({ target });

        await waitFor(() => expect(item(target, 'accept')).toBeDefined());
        await waitFor(() => expect(item(target, 'accept')?.title).toBeUndefined());
        item(target, 'accept')!.onSelect();

        expect(actions.approveMutation.mutate).toHaveBeenCalledWith(HEADER);
        expect(actions.acceptHintMutation.mutate).not.toHaveBeenCalled();
    });

    it('is not offered on a row that no longer carries the review flag', () => {
        const { item } = setup(null);

        expect(item(row({ needsReview: false }), 'accept')).toBeUndefined();
    });
});
