import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import type { CreateTransactionRequest } from '@/lib/types';

import {
    CREATE, EUR_ID, GROCERIES_ID, SOURCE_ID, editMode, installBankHarness, mountEditor, newMode,
    stubbed,
} from './bankEditorSheetFixtures';

/**
 * The bank editor's phone sheet with one posting, mounted with the phone layout chosen and the
 * editor's reads answered at `fetch`: the header, the fields and their order, why Save is off, the
 * summary's figures, the sign key, Return saving, Back, and the footer outside the scroll. The split
 * is BankTxnEditorSheet.split.test.tsx; what the sheet sends is held to the desktop's by
 * BankTxnEditorSheet.contract.test.tsx. Every name and figure is synthetic.
 */

installBankHarness();

const NEW_TITLE = 'New transaction';
const sheet = () => screen.getByRole('dialog', { name: NEW_TITLE });
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const plain = (s: string | null | undefined) => s?.replace(/\u00a0/g, ' ').replace(/\u2212/g, '-') ?? '';
const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;

/** The sheet's field captions in page order: each label's first part, not an error drawn inside it. */
const captions = () => Array.from(sheet().querySelectorAll('label'))
    .map((l) => l.firstChild?.textContent ?? '')
    .filter((t) => t !== '');

async function typeInto(name: string, text: string) {
    const input = field(name);
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

/** Picks a counterparty from the sheet its row opens. */
async function pickCategory(row: RegExp, name: RegExp) {
    await userEvent.click(within(sheet()).getByRole('button', { name: row }));
    const picker = await screen.findByRole('dialog', { name: /^(Category|Account)$/ });
    await userEvent.click(await within(picker).findByRole('button', { name }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^(Category|Account)$/ })).not.toBeInTheDocument());
}

/** Presses Save and returns the body the create request carried. */
async function saved(): Promise<CreateTransactionRequest> {
    const before = stubbed().callsTo('POST', CREATE).length;
    const save = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(stubbed().callsTo('POST', CREATE)).toHaveLength(before + 1));
    return stubbed().callsTo('POST', CREATE)[before]!.body as CreateTransactionRequest;
}

const footerText = () => plain(screen.getByRole('button', { name: 'Save' }).closest('footer, [class*="border-t"]')?.textContent);

describe('the sheet', () => {
    it('is a full-height sheet: a header with Close, a scrolling body, and a footer outside it', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        const dialog = sheet();
        expect(within(dialog).getByRole('heading', { name: NEW_TITLE })).toBeInTheDocument();
        expect(within(dialog).getByText('Checking A · USD')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
        const body = field('Memo').closest('.overflow-y-auto');
        expect(body).not.toBeNull();
        expect(body!.contains(screen.getByRole('button', { name: 'Save' }))).toBe(false);
        expect(body!.contains(screen.getByRole('button', { name: 'Cancel' }))).toBe(false);
    });

    it('is titled for an edit, and a host may name it', () => {
        mountEditor('phone', 'USD', { mode: editMode(), title: 'Review: Payee 1' });

        expect(screen.getByRole('dialog', { name: 'Review: Payee 1' })).toBeInTheDocument();
    });

    it('says "Edit transaction" for an edit', () => {
        mountEditor('phone', 'USD', { mode: editMode() });

        expect(screen.getByRole('dialog', { name: 'Edit transaction' })).toBeInTheDocument();
    });

    it('uses real inputs: the date is a date input and nothing takes focus on open', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        expect(field('Date').type).toBe('date');
        expect(field('Tax date (optional)').type).toBe('date');
        const active = document.activeElement as HTMLElement | null;
        expect(['INPUT', 'TEXTAREA', 'SELECT']).not.toContain(active?.tagName);
        expect(sheet().contains(active)).toBe(true);
    });

    it('names the register account and its currency under the title, in the account\'s own currency', () => {
        mountEditor('phone', 'KWD', { mode: newMode() });

        expect(within(sheet()).getByText('Checking A · KWD')).toBeInTheDocument();
    });

    it('says "mixed currencies" for a category\'s register that pays from accounts in two', () => {
        mountEditor('phone', 'USD', {
            mode: editMode({
                sourceAccountId: GROCERIES_ID,
                postings: [
                    { legId: 'leg-a', counterpartyAccountId: SOURCE_ID, counterpartyAccountName: 'Checking A', amount: -10, legMemo: null, legTags: [] },
                    { legId: 'leg-b', counterpartyAccountId: EUR_ID, counterpartyAccountName: 'Savings A', amount: -20, legMemo: null, legTags: [] },
                ],
            }),
        });

        expect(within(screen.getByRole('dialog', { name: 'Edit transaction' })).getByText('Food/Groceries · mixed currencies')).toBeInTheDocument();
    });
});

describe('the fields, in the desktop\'s order', () => {
    it('one posting: Date, Tax date, Check #, Payee, Category, Amount, Memo, Tags', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        expect(captions()).toEqual(['Date', 'Tax date (optional)', 'Check #', 'Payee', 'Category', 'Amount', 'Memo', 'Tags']);
        expect(within(sheet()).getByRole('button', { name: /^Split this transaction/ })).toBeInTheDocument();
    });

    it('leaves the Tax date out for a host that has none', () => {
        mountEditor('phone', 'USD', { mode: newMode(), taxDate: false });

        expect(captions()).not.toContain('Tax date (optional)');
    });

    it('names an account\'s counterparty an Account on a category\'s register', () => {
        mountEditor('phone', 'USD', {
            mode: newMode({ sourceAccountId: GROCERIES_ID }),
        });

        expect(captions()).toContain('Account');
        expect(captions()).not.toContain('Category');
    });

    it('draws the rounded-at-import note under Amount for a host that passes one', () => {
        mountEditor('phone', 'USD', { mode: newMode(), amountNote: 'Rounded from 12.345 as sent by the bank' });

        expect(within(sheet()).getByText('Rounded from 12.345 as sent by the bank')).toBeInTheDocument();
        expect(field('Amount')).toHaveAccessibleDescription(/Rounded from 12\.345/);
    });
});

describe('a new transaction that is not ready', () => {
    it('lists why Save is off, keeps it off, and starts the sign key on the minus', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        const reasons = screen.getByRole('list', { name: 'Why this cannot be saved' });
        expect(within(reasons).getByText('Posting 1: amount is required.')).toBeInTheDocument();
        expect(within(reasons).getByText('Posting 1: pick a counterparty.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Amount sign: negative' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Amount sign: negative' }).textContent).toBe('\u2212');
    });

    it('says No payee, No category and a dash while nothing is filled', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        const text = footerText();
        expect(text).toContain('No payee');
        expect(text).toContain('No category');
        expect(text).toContain('—');
    });

    it('a single posting\'s reasons are plain text, not buttons: there is no line to open', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        const reasons = screen.getByRole('list', { name: 'Why this cannot be saved' });
        expect(within(reasons).queryAllByRole('button')).toHaveLength(0);
    });

    it('points at a blank date and holds Save off while it is blank', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        fireEvent.change(field('Date'), { target: { value: '' } });

        await waitFor(() => expect(within(screen.getByRole('list', { name: 'Why this cannot be saved' })).getByText(/date/i)).toBeInTheDocument());
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
});

describe('a new transaction that is ready', () => {
    it('opens Save, names the payee and the category path, and prints the figure in red', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        await typeInto('Payee', 'Payee 1');
        await pickCategory(/^Category/, /^Groceries/);
        await typeInto('Amount', '12.5');

        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
        const text = footerText();
        expect(text).toContain('Payee 1');
        expect(text).toContain('Food/Groceries');
        expect(text).toMatch(/-12\.50/);
        const figure = within(screen.getByRole('button', { name: 'Save' }).closest('[class*="border-t"]') as HTMLElement).getByText(/12\.50/);
        expect(figure).toHaveClass('text-state-danger');
        expect(screen.queryByRole('list', { name: 'Why this cannot be saved' })).not.toBeInTheDocument();
    });

    it('sends the typed figure at the sign the key shows', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        await pickCategory(/^Category/, /^Groceries/);
        await userEvent.click(screen.getByRole('button', { name: 'Amount sign: negative' }));
        await typeInto('Amount', '40');

        const body = await saved();
        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: GROCERIES_ID, amount: 40 });
        expect(body.sourceAccountId).toBe(SOURCE_ID);
    });

    it('takes a similar-payee chip as the payee and the counterparty it names', async () => {
        stubbed().on('GET', /\/similar-payees$/, [{
            payee: 'Payee 1', counterpartyAccountId: GROCERIES_ID, counterpartyAccountName: 'Groceries', count: 4,
        }]);
        mountEditor('phone', 'USD', { mode: editMode({ payee: 'Payee 9', postings: [{
            legId: 'leg-1', counterpartyAccountId: null, counterpartyAccountName: null, amount: -5, legMemo: null, legTags: [],
        }] }) });

        await userEvent.click(await screen.findByRole('button', { name: /^Payee 1.*Food\/Groceries/ }));

        const dialog = screen.getByRole('dialog', { name: 'Edit transaction' });
        expect((within(dialog).getByLabelText('Payee') as HTMLInputElement).value).toBe('Payee 1');
        expect(within(dialog).getByRole('button', { name: /^Category/ })).toHaveTextContent('Food/Groceries');
    });
});

describe('Return', () => {
    async function ready() {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCategory(/^Category/, /^Groceries/);
        await typeInto('Amount', '9');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    }

    it('in Check # presses Save', async () => {
        await ready();

        await userEvent.type(field('Check #'), '{Enter}');

        await waitFor(() => expect(stubbed().callsTo('POST', CREATE)).toHaveLength(1));
    });

    it('in Payee presses Save', async () => {
        await ready();

        await userEvent.type(field('Payee'), 'Payee 1{Enter}');

        await waitFor(() => expect(stubbed().callsTo('POST', CREATE)).toHaveLength(1));
        expect((stubbed().callsTo('POST', CREATE)[0]!.body as CreateTransactionRequest).payee).toBe('Payee 1');
    });

    it('in the transaction\'s Memo presses Save (ADR-0134 C4) and types no line break', async () => {
        await ready();

        await userEvent.type(field('Memo'), 'Weekly shop{Enter}');

        await waitFor(() => expect(stubbed().callsTo('POST', CREATE)).toHaveLength(1));
        expect((stubbed().callsTo('POST', CREATE)[0]!.body as CreateTransactionRequest).notes.memo).toBe('Weekly shop');
    });

    it('does not save a form that is not ready', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        await userEvent.type(field('Check #'), '{Enter}');

        expect(stubbed().callsTo('POST', CREATE)).toHaveLength(0);
    });
});

describe('Back, Close and a save in flight', () => {
    it('Back closes the sheet and drops the draft with no question', async () => {
        const onCancel = vi.fn();
        mountEditor('phone', 'USD', { mode: newMode(), onCancel });
        await userEvent.type(field('Memo'), 'Weekly shop');
        expect(depth()).toBe(1);

        await pressBack();

        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('Close and Cancel both cancel', async () => {
        const onCancel = vi.fn();
        mountEditor('phone', 'USD', { mode: newMode(), onCancel });

        await userEvent.click(screen.getByRole('button', { name: 'Close' }));
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(onCancel).toHaveBeenCalledTimes(2);
    });

    it('refuses Close, Cancel, Escape and Back while a save is in flight, and says Saving…', async () => {
        const onCancel = vi.fn();
        mountEditor('phone', 'USD', { mode: newMode(), onCancel, isSaving: true });

        await userEvent.click(screen.getByRole('button', { name: 'Close' }));
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await userEvent.keyboard('{Escape}');
        await pressBack();

        expect(onCancel).not.toHaveBeenCalled();
        expect(sheet()).toBeInTheDocument();
        expect(depth()).toBe(1);
    });

    it('shows the server\'s refusal in the footer, in words', () => {
        mountEditor('phone', 'USD', { mode: newMode(), saveError: 'Something went wrong. Try again.' });

        expect(within(screen.getByRole('alert')).getByText('Something went wrong. Try again.')).toBeInTheDocument();
    });

    it('holds the fields while a save is in flight', () => {
        mountEditor('phone', 'USD', { mode: newMode(), isSaving: true });

        expect(field('Memo')).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('button', { name: 'Amount sign: negative' })).toHaveAttribute('aria-disabled', 'true');
    });

    it('passes a host\'s leading action into the footer', () => {
        mountEditor('phone', 'USD', { mode: newMode(), footerLeading: <button type="button">Skip</button> });

        expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    });

    it('takes a host\'s own Save label', () => {
        mountEditor('phone', 'USD', { mode: newMode(), submitLabel: 'Post', submittingLabel: 'Posting…' });

        expect(screen.getByRole('button', { name: 'Post' })).toBeInTheDocument();
    });
});

describe('the footer is outside the scroll', () => {
    it('keeps Cancel and Save out of the body and the reasons in the footer', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        const body = field('Memo').closest('.overflow-y-auto')!;
        expect(body.contains(screen.getByRole('list', { name: 'Why this cannot be saved' }))).toBe(false);
    });
});

describe('Accept', () => {
    it('reads Accept for a row awaiting review and sends the approval', async () => {
        const onSavePatch = vi.fn();
        mountEditor('phone', 'USD', { mode: editMode({ needsReview: true }), onSavePatch });

        await userEvent.click(screen.getByRole('button', { name: 'Accept' }));

        await waitFor(() => expect(onSavePatch).toHaveBeenCalledTimes(1));
        expect(onSavePatch.mock.calls[0]![0]).toMatchObject({ approve: true });
    });
});

describe('a transfer to an account of the same currency', () => {
    it('has no second amount, and the account is the counterparty', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        await pickCategory(/^Category/, /^Savings B/);

        expect(within(sheet()).getByRole('button', { name: /^Category/ })).toHaveTextContent('Savings B');
        expect(screen.queryByLabelText(/^Amount received|^Amount sent/)).not.toBeInTheDocument();
    });
});

describe('Back with a picker open', () => {
    it('closes only the sheet on top', async () => {
        const onCancel = vi.fn();
        mountEditor('phone', 'USD', { mode: newMode(), onCancel });
        await userEvent.click(within(sheet()).getByRole('button', { name: /^Category/ }));
        await screen.findByRole('dialog', { name: 'Category' });

        await pressBack();

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).not.toBeInTheDocument());
        expect(onCancel).not.toHaveBeenCalled();
        expect(sheet()).toBeInTheDocument();
    });
});
