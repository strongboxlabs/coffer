import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { CreateInvestmentTransactionRequest, LedgerInvestmentAction } from '@/lib/types';

import {
    CREATE, HEADER_ID, allowSharePlaces, draftOf, editorProps, installEditorHarness, mountEditor, renderWithClient, stubbed,
} from './editorSheetFixtures';
import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import { InvestmentTxnEditorSheet } from './InvestmentTxnEditorSheet';

/**
 * The investment editor's phone sheet, mounted with the phone layout chosen and the editor's
 * reads answered at `fetch`: the fields each action shows and their order, the sign key, the
 * reasons Save is off, the summary's figures, Return saving, Back, and the footer above the
 * keyboard. What the sheet sends is held to the desktop's by InvestmentTxnEditorSheet.contract.test.tsx.
 * Every name and figure is synthetic.
 */

installEditorHarness([{ name: 'Payee Alpha', count: 3, lastUsedAt: '2026-05-01T00:00:00Z' }]);

const NEW_TITLE = 'New investment transaction';
const sheet = () => screen.getByRole('dialog', { name: NEW_TITLE });
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const plain = (s: string | null | undefined) => s?.replace(/\u00a0/g, ' ') ?? '';
const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;

const openNew = (action: LedgerInvestmentAction | null, over = {}, currency: ShapeCurrency = 'USD') => {
    const onCreated = vi.fn();
    const onCancel = vi.fn();
    mountEditor('phone', currency, {
        mode: { kind: 'new', initialDraft: draftOf(action, over), onCreated },
        onCancel,
    });
    return { onCreated, onCancel };
};

/** A buy of ten shares at 180, in a ledger whose currency is USD: valid, so Save is open. */
const VALID_BUY = { shares: 10, price: 180, amount: 1800 };

/** The sheet's field captions in page order: each label's first part, not an error drawn inside it. */
const captions = () => Array.from(sheet().querySelectorAll('label'))
    .map((l) => l.firstChild?.textContent ?? '')
    .filter((t) => t !== '');

async function typeInto(name: string, text: string) {
    const input = field(name);
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

// What each action shows after the header-level fields, written out here rather than read
// from the matrix the sheet draws on (ACTION_LAYOUTS): the sheet's order is held to the
// desktop's by this table.
const HEADER_LABELS = ['Action', 'Date', 'Tax date (optional)', 'Check #', 'Payee', 'Memo', 'Tags'];
const ORDER: ReadonlyArray<[LedgerInvestmentAction, string[]]> = [
    ['buy', ['Security', 'Shares', 'Price', 'Amount', 'Fee (optional)']],
    ['buyx', ['Security', 'Shares', 'Price', 'Amount', 'Transfer to / from', 'Fee (optional)']],
    ['sell', ['Security', 'Shares', 'Price', 'Amount', 'Fee (optional)']],
    ['sellx', ['Security', 'Shares', 'Price', 'Amount', 'Transfer to / from', 'Fee (optional)']],
    ['dividend_cash', ['Security', 'Amount', 'Category', 'Fee (optional)']],
    ['dividend_reinvest', ['Security', 'Shares', 'Price', 'Amount', 'Category', 'Fee (optional)']],
    ['divx', ['Security', 'Amount', 'Category', 'Transfer to / from', 'Fee (optional)']],
    ['transfer', ['Amount', 'Transfer to / from']],
    ['misc', ['Security', 'Amount', 'Category', 'Fee (optional)']],
    ['transfer_shares', ['Security', 'Shares', 'Transfer shares to']],
];

describe('the fields, in the desktop\'s order', () => {
    it.each(ORDER)('%s shows the header fields, then its own', (action, own) => {
        openNew(action);

        expect(captions()).toEqual([...HEADER_LABELS, ...own]);
    });

    it('shows the header fields alone, and the figure it came with, while no action is picked', () => {
        openNew(null, { amount: -42 });

        expect(captions()).toEqual(HEADER_LABELS);
        expect(sheet()).toHaveTextContent('— pick an action to see its fields.');
    });

    it('takes the action from a sheet of its own, and shows that action\'s fields', async () => {
        openNew('buy', VALID_BUY);

        await userEvent.click(screen.getByRole('button', { name: /^Action/ }));
        const picker = await screen.findByRole('dialog', { name: 'Action' });
        await userEvent.click(within(picker).getByRole('button', { name: /^Misc/ }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Action' })).not.toBeInTheDocument());
        expect(captions()).toEqual([...HEADER_LABELS, 'Security', 'Amount', 'Category', 'Fee (optional)']);
    });

    it('is a full-height sheet: a header with Close, a scrolling body, and a footer outside it', () => {
        openNew('buy', VALID_BUY);

        const dialog = sheet();
        expect(within(dialog).getByRole('heading', { name: NEW_TITLE })).toBeInTheDocument();
        expect(within(dialog).getByText('Brokerage A · USD')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
        const body = field('Memo').closest('.overflow-y-auto');
        expect(body).not.toBeNull();
        expect(body!.contains(screen.getByRole('button', { name: 'Save' }))).toBe(false);
        expect(body!.contains(screen.getByRole('button', { name: 'Cancel' }))).toBe(false);
    });

    it('uses real inputs: the date is a date input and nothing takes focus on open', () => {
        openNew('buy', VALID_BUY);

        expect(field('Date').type).toBe('date');
        expect(field('Tax date (optional)').type).toBe('date');
        const active = document.activeElement as HTMLElement | null;
        expect(['INPUT', 'TEXTAREA', 'SELECT']).not.toContain(active?.tagName);
        expect(sheet().contains(active)).toBe(true);
    });
});

describe('Tab', () => {
    it('stays inside the sheet when pressed backward from its header', async () => {
        // The trap skips what has no offsetParent, which is every element under jsdom.
        const laidOut = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get')
            .mockImplementation(function (this: HTMLElement) { return this.parentElement; });
        try {
            openNew('buy', VALID_BUY);
            await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
            // The sheet opens with focus on its header, which is not a Tab stop.
            expect(document.activeElement).toBe(screen.getByRole('heading', { name: NEW_TITLE }).parentElement!.parentElement);

            await userEvent.tab({ shift: true });

            expect(sheet().contains(document.activeElement)).toBe(true);
            expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save' }));
        } finally {
            laidOut.mockRestore();
        }
    });
});

describe('the tax date', () => {
    it('has a Clear button while it holds a date, and not while it is blank', async () => {
        openNew('buy', { ...VALID_BUY, transactedAt: '2026-05-01' });

        const clear = screen.getByRole('button', { name: 'Clear tax date' });
        await userEvent.click(clear);

        await waitFor(() => expect(field('Tax date (optional)').value).toBe(''));
        expect(screen.queryByRole('button', { name: 'Clear tax date' })).not.toBeInTheDocument();
        expect(sheet()).toHaveTextContent('Blank = same as posted');
    });
});

describe('the sign key', () => {
    it('shows a sale\'s shares as a count with the key negative, and flipping it names the rule', async () => {
        openNew('sell', { shares: -10, price: 180, amount: 1800 });

        expect(field('Shares').value).toBe('10');
        const key = screen.getByRole('button', { name: 'Shares sign: negative' });
        expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

        await userEvent.click(key);

        expect(screen.getByRole('button', { name: 'Shares sign: positive' })).toBeInTheDocument();
        expect(field('Shares').value).toBe('10');
        expect(screen.getAllByText('Shares must be negative for this action (sell).').length).toBeGreaterThan(0);
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

        await userEvent.click(screen.getByRole('button', { name: 'Shares sign: positive' }));

        expect(screen.getByRole('button', { name: 'Shares sign: negative' })).toBeInTheDocument();
        expect(screen.queryByText('Shares must be negative for this action (sell).')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    });

    it('flips a purchase\'s shares negative, and names the rule', async () => {
        openNew('buy', VALID_BUY);

        await userEvent.click(screen.getByRole('button', { name: 'Shares sign: positive' }));

        expect(screen.getByRole('button', { name: 'Shares sign: negative' })).toBeInTheDocument();
        expect(screen.getAllByText('Shares must be positive for this action.').length).toBeGreaterThan(0);
    });

    it('gives a count typed into an empty field the sign the key shows', async () => {
        openNew('sell', { price: 180, amount: 1800 });
        expect(screen.getByRole('button', { name: 'Shares sign: negative' })).toBeInTheDocument();

        await typeInto('Shares', '10');

        expect(screen.queryByText('Shares must be negative for this action (sell).')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    });

    it('keeps the sign chosen on an empty field for the count typed after it', async () => {
        openNew('sell', { price: 180, amount: 1800 });

        await userEvent.click(screen.getByRole('button', { name: 'Shares sign: negative' }));
        expect(screen.getByRole('button', { name: 'Shares sign: positive' })).toBeInTheDocument();
        await typeInto('Shares', '10');

        expect(screen.getAllByText('Shares must be negative for this action (sell).').length).toBeGreaterThan(0);
    });

    it('puts a sign key on the Amount where the desktop has a sign to choose, and flips it', async () => {
        openNew('misc', { securityId: null, amount: -75, categoryAccountId: 'cat-1' });

        expect(field('Amount').value).toBe('75');
        await userEvent.click(screen.getByRole('button', { name: 'Amount sign: negative' }));

        expect(screen.getByRole('button', { name: 'Amount sign: positive' })).toBeInTheDocument();
        expect(sheet()).toHaveTextContent('$75.00');
        expect(sheet()).not.toHaveTextContent('-$75.00');
    });

    // The design outlines the key and the figure as one field while the figure has the focus, so
    // the ring is the pair's, and the figure draws none of its own.
    it.each([
        ['Shares', 'sell', { shares: -10, price: 180, amount: 1800 }],
        ['Amount', 'misc', { securityId: null, amount: -75, categoryAccountId: 'cat-1' }],
    ] as const)('rings the sign key and the %s figure together', (name, action, over) => {
        openNew(action, over);

        const figure = field(name);
        const key = screen.getByRole('button', { name: new RegExp(`^${name} sign`) });
        const pair = figure.closest('div.flex')!;
        expect(pair).toContainElement(key);
        expect(pair).toHaveClass('has-[input:focus-visible]:ring-2', 'has-[input:focus-visible]:ring-accent');
        expect(figure).toHaveClass('focus-visible:ring-0');
        expect(figure).not.toHaveClass('focus-visible:ring-2');
    });

    it.each<LedgerInvestmentAction>(['buy', 'sell'])('puts no sign key on a %s\'s Amount, which takes a typed minus only', async (action) => {
        openNew(action, VALID_BUY);

        expect(screen.queryByRole('button', { name: /^Amount sign/ })).not.toBeInTheDocument();
        await typeInto('Amount', '-5');
        expect(field('Amount').value).toBe('-5');
    });
});

describe('the reasons Save is off', () => {
    it('prints three and counts the rest', async () => {
        openNew('buy', { securityId: null });

        const list = await screen.findByRole('list', { name: 'Why this cannot be saved' });
        expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
            'Security is required.', 'Shares are required.', 'Price is required.', 'and 1 more',
        ]);
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('counts every reason past the third', async () => {
        openNew('buyx', { securityId: null });

        const list = await screen.findByRole('list', { name: 'Why this cannot be saved' });
        const lines = within(list).getAllByRole('listitem').map((li) => li.textContent);
        expect(lines.slice(0, 3)).toEqual(['Security is required.', 'Shares are required.', 'Price is required.']);
        // Security, Shares, Price, Amount and the transfer account: five, three printed.
        expect(lines[3]).toBe('and 2 more');
    });

    it('prints none while Save is open', async () => {
        openNew('buy', VALID_BUY);

        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
        expect(screen.queryByRole('list', { name: 'Why this cannot be saved' })).not.toBeInTheDocument();
    });

    it('names the share-places limit the way the desktop\'s Save does', async () => {
        allowSharePlaces(0);
        openNew('buy', { shares: 1.5, price: 180, amount: 270 });

        const list = await screen.findByRole('list', { name: 'Why this cannot be saved' });
        expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
            'Fund A allows 0 decimal places in shares. Change it on the security\'s page.',
        ]);
    });
});

describe('the summary', () => {
    // [position, currency, amount, shares as printed, price as printed, amount as printed]
    const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number, string, string, string]> = [
        [TYPICAL, 'JPY', 1800, '10', '¥180', '¥1,800'],
        [TYPICAL, 'USD', 1800, '10', '$180.00', '$1,800.00'],
        [TYPICAL, 'KWD', 1800, '10', 'KWD 180.000', 'KWD 1,800.000'],
        [LARGE_FRACTIONAL, 'JPY', 1000000, '123,456.789012', '¥8.1', '¥1,000,000'],
        [LARGE_FRACTIONAL, 'USD', 999999.99, '123,456.789012', '$8.10', '$999,999.99'],
        [LARGE_FRACTIONAL, 'KWD', 999999.991, '123,456.789012', 'KWD 8.100', 'KWD 999,999.991'],
    ];

    it.each(CASES)('%o in %s prints a purchase\'s shares, price and amount', async (p, currency, amount, shares, price, figure) => {
        openNew('buy', { shares: Number(p.quantity), price: Number(p.buyPrice), amount }, currency);

        expect(await screen.findByText('Buy · FNDA')).toBeInTheDocument();
        expect(plain(screen.getByText(/ sh @ /).textContent)).toBe(`${shares} sh @ ${price}`);
        expect(plain(screen.getByText('Amount', { selector: 'p' }).nextElementSibling?.textContent)).toBe(figure);
    });

    it.each(CASES)('%o in %s prints a sale\'s count as a magnitude, with no minus', async (p, currency, amount, shares) => {
        openNew('sell', { shares: -Number(p.quantity), price: Number(p.buyPrice), amount }, currency);

        expect(await screen.findByText('Sell · FNDA')).toBeInTheDocument();
        const detail = plain(screen.getByText(/ sh @ /).textContent);
        expect(detail.startsWith(`${shares} sh @ `)).toBe(true);
        expect(detail).not.toContain('-');
    });
});

describe('Return', () => {
    it.each(['Check #', 'Memo', 'Payee'])('in %s presses Save, which sends the transaction', async (name) => {
        const { onCreated } = openNew('buy', VALID_BUY);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());

        await userEvent.type(field(name), 'x{Enter}');

        await waitFor(() => expect(onCreated).toHaveBeenCalledWith(HEADER_ID));
        expect(stubbed().callsTo('POST', CREATE)).toHaveLength(1);
    });

    it('does not save while Save is off', async () => {
        openNew('buy', { securityId: null });
        await screen.findByRole('list', { name: 'Why this cannot be saved' });

        await userEvent.type(field('Memo'), 'x{Enter}');

        expect(field('Memo').value).toBe('x');
        expect(stubbed().callsTo('POST', CREATE)).toHaveLength(0);
    });

    it('takes a highlighted payee suggestion instead of saving', async () => {
        openNew('buy', VALID_BUY);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());

        await userEvent.type(field('Payee'), 'Pay');
        await screen.findByRole('listbox', { name: 'Payee suggestions' });
        await userEvent.keyboard('{ArrowDown}{Enter}');

        await waitFor(() => expect(field('Payee').value).toBe('Payee Alpha'));
        expect(screen.queryByRole('listbox', { name: 'Payee suggestions' })).not.toBeInTheDocument();
        expect(stubbed().callsTo('POST', CREATE)).toHaveLength(0);
    });

    it('takes the first payee suggestion on screen without an arrow key, as the desktop does', async () => {
        openNew('buy', VALID_BUY);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());

        await userEvent.type(field('Payee'), 'Pay');
        await screen.findByRole('listbox', { name: 'Payee suggestions' });
        await userEvent.keyboard('{Enter}');

        await waitFor(() => expect(field('Payee').value).toBe('Payee Alpha'));
        expect(stubbed().callsTo('POST', CREATE)).toHaveLength(0);
    });

    it('presses Save on a second Return, once the list is gone', async () => {
        const { onCreated } = openNew('buy', VALID_BUY);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());

        await userEvent.type(field('Payee'), 'Pay{Enter}');
        await waitFor(() => expect(field('Payee').value).toBe('Payee Alpha'));
        await userEvent.keyboard('{Enter}');

        await waitFor(() => expect(onCreated).toHaveBeenCalledWith(HEADER_ID));
        expect(stubbed().callsTo('POST', CREATE)).toHaveLength(1);
    });

    it('lists the payee suggestions again when typing resumes after a pick', async () => {
        openNew('buy', VALID_BUY);

        await userEvent.type(field('Payee'), 'Pay{Enter}');
        await waitFor(() => expect(field('Payee').value).toBe('Payee Alpha'));
        await userEvent.keyboard('{Backspace}{Backspace}');

        expect(field('Payee').value).toBe('Payee Alp');
        expect(await screen.findByRole('listbox', { name: 'Payee suggestions' })).toBeInTheDocument();
    });

    it('lists the payee suggestions in the page\'s flow, and a tap writes one', async () => {
        openNew('buy', VALID_BUY);

        await userEvent.type(field('Payee'), 'pay');
        const list = await screen.findByRole('listbox', { name: 'Payee suggestions' });
        expect(list.className).not.toMatch(/absolute|fixed/);
        fireEvent.click(within(list).getByRole('option', { name: 'Payee Alpha' }));

        expect(field('Payee').value).toBe('Payee Alpha');
    });
});

describe('Back, Close and a save in flight', () => {
    /** The sheet as a page opens it: shown until it is closed, with the action sheet one tap away. */
    function Host({ onClosed }: { onClosed: () => void }) {
        const [open, setOpen] = useState(true);
        if (!open) return null;
        return (
            <InvestmentTxnEditorSheet
                {...editorProps('USD', {
                    mode: { kind: 'new', initialDraft: draftOf('buy', VALID_BUY), onCreated: () => {} },
                })}
                onCancel={() => { setOpen(false); onClosed(); }}
            />
        );
    }

    it('closes the sheet on top and nothing else', async () => {
        const onClosed = vi.fn();
        renderWithClient(<Host onClosed={onClosed} />);
        await waitFor(() => expect(depth()).toBe(1));
        await userEvent.click(screen.getByRole('button', { name: /^Action/ }));
        await screen.findByRole('dialog', { name: 'Action' });
        await waitFor(() => expect(depth()).toBe(2));

        act(() => window.history.back());

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Action' })).not.toBeInTheDocument());
        expect(sheet()).toBeInTheDocument();
        expect(onClosed).not.toHaveBeenCalled();
        await waitFor(() => expect(depth()).toBe(1));

        act(() => window.history.back());

        await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await waitFor(() => expect(depth()).toBe(0));
    });

    it('closes on its own Close, and gives its history entry back', async () => {
        const onClosed = vi.fn();
        renderWithClient(<Host onClosed={onClosed} />);
        await waitFor(() => expect(depth()).toBe(1));

        await userEvent.click(screen.getByRole('button', { name: 'Close' }));

        expect(onClosed).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(depth()).toBe(0));
    });

    it('refuses Close, Cancel, Escape and Back while the save is in flight, and takes the result', async () => {
        const onClosed = vi.fn();
        let answer: (v: { headerId: string }) => void = () => {};
        stubbed().on('POST', CREATE, () => new Promise((resolve) => { answer = resolve; }));
        renderWithClient(<Host onClosed={onClosed} />);
        await waitFor(() => expect(depth()).toBe(1));

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await screen.findByRole('button', { name: 'Saving…' });

        await userEvent.click(screen.getByRole('button', { name: 'Close' }));
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await userEvent.keyboard('{Escape}');
        await pressBack();

        expect(depth()).toBe(1);
        expect(onClosed).not.toHaveBeenCalled();
        expect(sheet()).toBeInTheDocument();

        await act(async () => { answer({ headerId: HEADER_ID }); });
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Saving…' })).not.toBeInTheDocument());
        expect(stubbed().callsTo('POST', CREATE)).toHaveLength(1);
    });
});

describe('the footer above the keyboard', () => {
    function stubVisualViewport(height: number, offsetTop = 0) {
        const target = new EventTarget();
        const viewport = Object.assign(target, { height, offsetTop });
        Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
        return viewport;
    }

    it('is padded by what the keyboard covers, and by the safe area only when it covers nothing', async () => {
        const viewport = stubVisualViewport(window.innerHeight);
        try {
            openNew('buy', VALID_BUY);
            const footer = screen.getByRole('button', { name: 'Cancel' }).closest('.border-t')!;
            expect(footer.className).toContain('pb-safe');
            expect(document.querySelector('[style*="padding-bottom"]')).toBeNull();

            viewport.height = window.innerHeight - 300;
            act(() => { viewport.dispatchEvent(new Event('resize')); });

            await waitFor(() => expect(document.querySelector('[style*="padding-bottom: 300px"]')).not.toBeNull());
            expect(footer.className).not.toContain('pb-safe');
        } finally {
            Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
        }
    });
});

describe('what the sheet sends', () => {
    it('posts the transaction with the figures as typed', async () => {
        const { onCreated } = openNew('buy', VALID_BUY);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(onCreated).toHaveBeenCalledWith(HEADER_ID));
        const body = stubbed().callsTo('POST', CREATE)[0]!.body as CreateInvestmentTransactionRequest;
        expect(body).toMatchObject({ action: 'buy', shares: 10, price: 180, amount: 1800 });
    });
});
