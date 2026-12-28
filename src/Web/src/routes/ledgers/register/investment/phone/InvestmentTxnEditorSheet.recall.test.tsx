import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { MERGE_FROM_VERSION_MEMBER, VERSION_MEMBER } from '@/lib/api/transactionVersion';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, InvestmentMergeCandidate } from '@/lib/types';

import { useTransactionConflict } from '../../shell/useTransactionConflict';
import {
    HEADER_ID, LEDGER_ID, PATCH, brokerage, draftOf, editorConflictFixture, editorProps, installEditorHarness, mountEditor,
    renderWithClient, stubbed,
} from './editorSheetFixtures';
import { InvestmentTxnEditorSheet } from './InvestmentTxnEditorSheet';

/**
 * What the phone editor draws from the ledger's own history: the "Similar" chips under Payee,
 * the merge candidates (a card each, armed and cleared by a tap, the fold sent alone), and the
 * sheet that opens when a save meets a newer version. The texts come from the shared parts
 * (`similarChipParts`, `mergeCandidateParts`); the rules are the hook's. Mocked at `fetch`;
 * the card's figures run over the boundary matrix. Every name and figure is synthetic.
 */

installEditorHarness();

const CANDIDATE_ID = '00000000-0000-0000-0000-000000000bbb';
const DIVIDENDS_ID = '00000000-0000-0000-0000-000000000402';
const MERGE = /\/investment-transactions\/[^/]+\/merge$/;
const MERGE_CANDIDATES = /\/investment-transactions\/[^/]+\/merge-candidates$/;
const sheet = () => screen.getByRole('dialog', { name: /investment transaction$/ });

const candidate = (over: Partial<InvestmentMergeCandidate> = {}): InvestmentMergeCandidate => ({
    headerId: CANDIDATE_ID, version: 4, postedAt: '2026-05-01T00:00:00Z', dayDelta: -2, action: 'buy',
    derivedAction: null, securityTicker: 'FNDA', shares: 10, unitPrice: 180, amount: -1800,
    payee: 'Fund A purchase', counterpartyAccountId: null, counterpartyAccountName: null, origin: 'manual',
    ...over,
});

const category: AccountSummary = {
    ...brokerage('USD'), id: DIVIDENDS_ID, name: 'Dividends', accountType: 'category', categoryKind: 'income',
};

describe('the Similar chips', () => {
    const SIMILAR = [{
        payee: 'Payee Alpha', counterpartyAccountId: DIVIDENDS_ID, counterpartyAccountName: 'Dividends',
        useCount: 3, lastUsedAt: '2026-05-01T00:00:00Z',
    }];

    function open(action: 'dividend_cash' | 'sell') {
        stubbed().on('GET', /\/similar-payees$/, SIMILAR);
        // Recall is offered while a row is edited: the suggestions are asked of its header.
        mountEditor('phone', 'USD', {
            accounts: [brokerage('USD'), category],
            mode: {
                kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved: vi.fn(), needsReview: true,
                initialDraft: draftOf(action, action === 'sell' ? { shares: -1, price: 10, amount: 10 } : { amount: 25 }),
            },
        });
    }

    it('shows each at the touch size under Payee, with its account and how often it was used', async () => {
        open('dividend_cash');

        const chip = await within(sheet()).findByRole('button', { name: /Payee Alpha/ });

        expect(within(sheet()).getByText('Similar:')).toBeInTheDocument();
        expect(chip).toHaveClass('h-control-44px');
        expect(chip).toHaveTextContent('Payee Alpha→Dividends×3');
        expect(chip).toHaveAttribute('title', 'Apply payee "Payee Alpha" → "Dividends" (used 3×)');
    });

    it('applies the payee and the category together on a tap', async () => {
        open('dividend_cash');

        await userEvent.click(await within(sheet()).findByRole('button', { name: /Payee Alpha/ }));

        expect(within(sheet()).getByRole('combobox')).toHaveValue('Payee Alpha');
        expect(within(sheet()).getByRole('button', { name: /^Category/ })).toHaveTextContent('Dividends');
    });

    it('leaves the account off a chip whose action has nowhere to put it, and applies the payee alone', async () => {
        open('sell');

        const chip = await within(sheet()).findByRole('button', { name: /Payee Alpha/ });
        expect(chip).toHaveTextContent('Payee Alpha×3');
        expect(chip).not.toHaveTextContent('→');
        expect(chip).toHaveAttribute('title', 'Apply payee "Payee Alpha" (used 3×)');

        await userEvent.click(chip);
        expect(within(sheet()).getByRole('combobox')).toHaveValue('Payee Alpha');
    });

    it('draws nothing when there are no suggestions', async () => {
        mountEditor('phone', 'USD', {
            mode: {
                kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved: vi.fn(),
                initialDraft: draftOf('buy', { shares: 1, price: 1, amount: 1 }),
            },
        });
        // The suggestions were asked for and answered empty; only then is "nothing" a finding.
        await waitFor(() => expect(stubbed().callsTo('GET', /\/similar-payees$/)).toHaveLength(1));
        await screen.findByRole('button', { name: 'Save' });
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(screen.queryByText('Similar:')).not.toBeInTheDocument();
    });
});

describe('the merge candidates', () => {
    const edit = (currency: ShapeCurrency = 'USD') => mountEditor('phone', currency, {
        mode: {
            kind: 'edit', conflict: {
                guard: async (args) => ({ discarded: false, value: await args.send(args.version, args.merge?.fromVersion) }),
                versionOf: () => 1, windowVersionOf: () => 1, labels: { accountName: () => '', securityName: () => '' },
            },
            headerId: HEADER_ID, onSaved: vi.fn(), needsReview: true, initialDraft: draftOf('buy', { securityId: null }),
        },
    });
    const card = async () => within(sheet()).findByRole('button', { name: /Fund A purchase/ });

    it('reads each as a card in the register\'s words: date, action, payee, then ticker, shares and the signed amount', async () => {
        stubbed().on('GET', MERGE_CANDIDATES, [candidate()]);
        edit();

        const c = await card();

        expect(within(sheet()).getByText('Merge candidates:')).toBeInTheDocument();
        expect(c).toHaveClass('min-h-fixed-64px');
        expect(c).toHaveAttribute('aria-pressed', 'false');
        expect(c).toHaveTextContent('2026-05-01');
        expect(c).toHaveTextContent('Buy');
        expect(c).toHaveTextContent('FNDA');
        expect(c).toHaveTextContent('10 sh');
        expect(c).toHaveTextContent('-$1,800.00');
        expect(c.getAttribute('title')).toMatch(/2026-05-01/);
    });

    it('shows a cash transfer\'s other account after an arrow, and "(no payee)" beside it', async () => {
        stubbed().on('GET', MERGE_CANDIDATES, [candidate({
            payee: null, action: null, derivedAction: 'Xfr', securityTicker: null, shares: null, amount: -500,
            counterpartyAccountId: DIVIDENDS_ID, counterpartyAccountName: 'Dividends',
        })]);
        mountEditor('phone', 'USD', {
            accounts: [brokerage('USD'), category],
            mode: {
                kind: 'edit', headerId: HEADER_ID, onSaved: vi.fn(), needsReview: true,
                conflict: { guard: async (a) => ({ discarded: false, value: await a.send(a.version) }), versionOf: () => 1, windowVersionOf: () => 1, labels: { accountName: () => '', securityName: () => '' } },
                initialDraft: draftOf('buy', { securityId: null }),
            },
        });

        const c = await within(sheet()).findByRole('button', { name: /no payee/ });

        expect(c).toHaveTextContent('(no payee)');
        expect(c).toHaveTextContent('→ Dividends');
        expect(c).toHaveTextContent('-$500.00');
    });

    it('arms on a tap, turns the primary button into the fold, and clears on a second tap', async () => {
        stubbed().on('GET', MERGE_CANDIDATES, [candidate()]);
        edit();
        const c = await card();
        expect(screen.getByRole('button', { name: 'Accept' })).toBeDisabled();

        await userEvent.click(c);

        expect(c).toHaveAttribute('aria-pressed', 'true');
        const fold = screen.getByRole('button', { name: 'Fold into selected →' });
        expect(fold).toBeEnabled();
        expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
        // The footer says what the fold will do, and prints no reasons.
        expect(within(sheet()).getByText('Fold into 2026-05-01')).toBeInTheDocument();

        await userEvent.click(c);

        expect(c).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByRole('button', { name: 'Accept' })).toBeDisabled();
    });

    it('draws the armed footer as the design does: a narrow Cancel, a wide fold, the candidate\'s words in the text face', async () => {
        stubbed().on('GET', MERGE_CANDIDATES, [candidate()]);
        edit();
        const c = await card();
        const cancel = screen.getByRole('button', { name: 'Cancel' });
        expect(cancel).toHaveClass('flex-1');
        expect(cancel.className).not.toContain('w-fixed-96px');

        await userEvent.click(c);

        const fold = screen.getByRole('button', { name: 'Fold into selected →' });
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('w-fixed-96px', 'flex-none');
        expect(fold).toHaveClass('flex-1');
        expect(fold.parentElement).toBe(screen.getByRole('button', { name: 'Cancel' }).parentElement);
        const detail = within(sheet()).getByText('Fold into 2026-05-01').nextElementSibling as HTMLElement;
        expect(detail).toHaveTextContent('Buy · Fund A purchase');
        expect(detail.className).not.toContain('font-mono');

        await userEvent.click(c);

        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('flex-1');
    });

    it('says in visible text, under the armed card only, which row survives the fold', async () => {
        stubbed().on('GET', MERGE_CANDIDATES, [candidate()]);
        edit();
        const c = await card();
        const note = 'Folds this feed row into your manual row of 2026-05-01, which is kept as you entered it. Tap again to cancel.';
        expect(within(sheet()).queryByText(note)).not.toBeInTheDocument();

        await userEvent.click(c);

        // Text on the screen, not only a tooltip a touch screen cannot hover to read.
        expect(within(sheet()).getByText(note)).toBeInTheDocument();
        expect(c).toHaveAccessibleDescription(note);

        await userEvent.click(c);

        expect(within(sheet()).queryByText(note)).not.toBeInTheDocument();
    });

    it('draws the card as the design does: two lines joined by dots, and a ring that fills when armed', async () => {
        stubbed().on('GET', MERGE_CANDIDATES, [candidate()]);
        edit();
        const c = await card();
        const [first, second] = Array.from(c.querySelector('span')!.children);

        expect(first).toHaveTextContent('2026-05-01 · Buy · Fund A purchase');
        expect(second).toHaveTextContent('FNDA · 10 sh · -$1,800.00');
        // The faces the desktop's merge chip gives its parts: only the amount is mono, the date
        // and shares subtle, the payee and ticker medium.
        expect(second).not.toHaveClass('font-mono');
        expect(within(second as HTMLElement).getByText('FNDA')).toHaveClass('font-medium');
        expect(within(second as HTMLElement).getByText('10 sh')).toHaveClass('text-text-subtle');
        expect(within(second as HTMLElement).getByText(/1,800\.00$/)).toHaveClass('font-mono', 'tabular-nums');
        expect(within(first as HTMLElement).getByText('2026-05-01')).toHaveClass('text-text-subtle');
        expect(within(first as HTMLElement).getByText('Fund A purchase')).toHaveClass('font-medium');
        const ring = c.querySelector('span[aria-hidden]')!;
        expect(ring).toHaveClass('size-control-24px', 'border-2');
        expect(ring).not.toHaveClass('bg-accent');
        expect(ring).toBeEmptyDOMElement();

        await userEvent.click(c);

        // Armed, the ring fills and carries the desktop chip's check mark glyph.
        expect(c.querySelector('span[aria-hidden]')).toHaveClass('bg-accent');
        expect(c.querySelector('span[aria-hidden]')).toHaveTextContent('✓');
    });

    it('sends the merge alone, naming both versions, and no edit with it', async () => {
        stubbed().on('GET', MERGE_CANDIDATES, [candidate()]).on('POST', MERGE, { entries: [] });
        edit();
        await userEvent.click(await card());

        await userEvent.click(screen.getByRole('button', { name: 'Fold into selected →' }));

        await waitFor(() => expect(stubbed().callsTo('POST', MERGE)).toHaveLength(1));
        const [call] = stubbed().callsTo('POST', MERGE);
        expect(call!.path).toBe(`/api/ledgers/${LEDGER_ID}/investment-transactions/${HEADER_ID}/merge`);
        expect(call!.body).toEqual({
            fromHeaderId: CANDIDATE_ID, [MERGE_FROM_VERSION_MEMBER]: 4, [VERSION_MEMBER]: 1,
        });
        expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(0);
    });

    // A candidate's shares and amount as the register prints them, in each currency's places.
    const FIGURES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number, RegExp, string]> = [
        [TYPICAL, 'JPY', 1800, /^-.*1,800$/, '10 sh'],
        [TYPICAL, 'USD', 1800, /^-.*1,800\.00$/, '10 sh'],
        [TYPICAL, 'KWD', 1800, /^-.*1,800\.000$/, '10 sh'],
        [LARGE_FRACTIONAL, 'JPY', 1000000, /^-.*1,000,000$/, '123,456.789012 sh'],
        [LARGE_FRACTIONAL, 'USD', 999999.99, /^-.*999,999\.99$/, '123,456.789012 sh'],
        [LARGE_FRACTIONAL, 'KWD', 999999.991, /^-.*999,999\.991$/, '123,456.789012 sh'],
    ];
    it.each(FIGURES.map(([p, c, magnitude, amount, shares]) => [p.name, c, p, magnitude, amount, shares] as const))(
        '%s position in %s: the card prints the shares and the signed amount at the currency\'s places',
        async (_n, currency, position, magnitude, amount, shares) => {
            stubbed().on('GET', MERGE_CANDIDATES, [candidate({
                shares: Number(position.quantity), unitPrice: Number(position.buyPrice), amount: -magnitude,
            })]);
            edit(currency);

            const c = await card();

            expect(c).toHaveTextContent(shares);
            // The amount ends the figures' line, after its dot.
            const figure = c.querySelector('.font-mono')?.textContent?.replace(/\u00a0/g, ' ') ?? '';
            expect(figure).toMatch(amount);
        },
    );
});

describe('the conflict sheet', () => {
    const TITLE = 'This transaction changed while you were editing.';
    const labels = { accountName: () => '', securityName: () => '' };

    function Host() {
        const conflicts = useTransactionConflict('sheet');
        return (
            <>
                <InvestmentTxnEditorSheet
                    {...editorProps('USD', {
                        mode: {
                            kind: 'edit', headerId: HEADER_ID, onSaved: vi.fn(),
                            conflict: { guard: conflicts.guard, versionOf: () => 1, windowVersionOf: () => 1, labels },
                            initialDraft: draftOf('misc', { securityId: null, amount: -75, categoryAccountId: 'cat-1', memo: 'old note' }),
                        },
                    })}
                />
                {conflicts.dialog}
            </>
        );
    }

    const current = [{
        kind: 'txn', groupId: null, legs: null,
        txn: { kind: 'investment', memo: 'their note', currencyCode: 'USD', version: 5 },
    }];

    async function saveAStaleMemo(): Promise<void> {
        renderWithClient(<Host />);
        const memo = await screen.findByLabelText('Memo');
        await userEvent.clear(memo);
        await userEvent.type(memo, 'new note');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    }

    const stale = () => problem(409, 'Changed.', 'transaction-version-conflict', {
        headerId: HEADER_ID, currentVersion: 5, currentEntries: current,
    });

    it('opens as a sheet over the editor, with the fields that differ and the three choices', async () => {
        stubbed().on('PATCH', PATCH, stale);
        await saveAStaleMemo();

        const dialog = await screen.findByRole('dialog', { name: TITLE });

        expect(dialog.className).toContain('rounded-t-lg');
        expect(within(dialog).getByRole('row', { name: /Memo/ })).toHaveTextContent('new note');
        expect(within(dialog).getByRole('row', { name: /Memo/ })).toHaveTextContent('their note');
        expect(within(dialog).getByRole('button', { name: 'Keep mine' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Use current' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        // The editor is still under it.
        expect(screen.getByRole('dialog', { name: 'Edit investment transaction' })).toBeInTheDocument();
    });

    it('sends the edit again at the current version on Keep mine', async () => {
        let answered = 0;
        stubbed().on('PATCH', PATCH, () => (answered++ === 0 ? stale() : { entries: [] }));
        await saveAStaleMemo();

        await userEvent.click(within(await screen.findByRole('dialog', { name: TITLE })).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(2));
        const [first, second] = stubbed().callsTo('PATCH', PATCH);
        expect(first!.body).toMatchObject({ [VERSION_MEMBER]: 1, memo: 'new note' });
        expect(second!.body).toMatchObject({ [VERSION_MEMBER]: 5, memo: 'new note' });
    });

    it('closes on Cancel and leaves the editor open with the draft as it was', async () => {
        stubbed().on('PATCH', PATCH, stale);
        await saveAStaleMemo();

        await userEvent.click(within(await screen.findByRole('dialog', { name: TITLE })).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument());
        expect(screen.getByLabelText('Memo')).toHaveValue('new note');
        expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(1);
    });
});
