import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';

import { CURRENCY_HINT, CURRENCY_HINT_UNSETTLED } from '../usePriceEditor';
import {
    LEDGER, ONE_PRICE, PRICE_ROW, PRICES, PRICES_KEY, SECURITY, conflictOf, detail, renderPriceSheet, serve,
    type Served,
} from './securitySheetsFixtures';

/**
 * The price sheet on a phone, mocked at `fetch`: what it draws before anything is typed, the currency
 * it starts on, a refusal in the footer, a stale version answered by a sheet, the delete behind its own
 * confirm sheet, and how Close, Escape and Back leave it. The write contract over the boundary matrix,
 * held equal to the desktop dialog's, is PriceEditorSheet.contract.test.tsx. Every name and figure is
 * synthetic.
 */

let stub: FetchStub;
let served: Served;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    localStorage.clear();
    served = serve(stub);
});
afterEach(() => { vi.unstubAllGlobals(); });

const grabBarOf = (dialog: HTMLElement) => dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');
const reasons = () => screen.queryByRole('list', { name: 'Why this cannot be saved' });
const posts = () => stub.callsTo('POST', PRICES);
const patches = () => stub.callsTo('PATCH', ONE_PRICE);
const deletes = () => stub.callsTo('DELETE', ONE_PRICE);
const versionOf = (call: StubbedCall) => (call.body as { version: number }).version;

/** Lets what a Back gave back arrive, as the browser's history delivers it a task later. */
const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 150)); });
async function pressBack() {
    await act(async () => {
        window.history.back();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await settle();
}

describe('PriceEditorSheet: what it draws before anything is typed', () => {
    it('is one full-height editor sheet with the desktop\'s six fields at the phone size and no grab bar', async () => {
        renderPriceSheet(null, { defaultCurrencyCode: 'USD' });

        const sheet = await screen.findByRole('dialog', { name: 'Add price' });
        for (const label of ['Date *', 'Price *', 'Currency *', 'High', 'Low', 'Volume']) {
            expect(within(sheet).getByLabelText(label)).toHaveClass('h-control-48px');
        }
        expect(within(sheet).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(grabBarOf(sheet)).toBeNull();
    });

    it('keeps Save off for an empty price and says nothing about why, as the desktop dialog does not', async () => {
        renderPriceSheet(null, { defaultCurrencyCode: 'USD' });
        const user = userEvent.setup({ delay: null });

        const save = await screen.findByRole('button', { name: 'Save' });
        expect(save).toBeDisabled();
        expect(reasons()).toBeNull();
        await user.type(screen.getByLabelText('Price *'), '12.5');

        expect(save).toBeEnabled();
        expect(reasons()).toBeNull();
    });

    it('draws Delete price on an edit only, and seeds an edit with the row as stored', async () => {
        const { unmount } = renderPriceSheet(null, { defaultCurrencyCode: 'USD' });
        await screen.findByRole('dialog', { name: 'Add price' });
        expect(screen.queryByRole('button', { name: 'Delete price' })).toBeNull();
        unmount();

        renderPriceSheet(PRICE_ROW);
        await screen.findByRole('dialog', { name: 'Edit price' });
        expect(screen.getByRole('button', { name: 'Delete price' })).toBeInTheDocument();
        expect(screen.getByLabelText('Date *')).toHaveValue('2026-10-01');
        expect(screen.getByLabelText('Price *')).toHaveValue(12);
        expect(screen.getByLabelText('Currency *')).toHaveValue('USD');
        expect(screen.getByLabelText('High')).toHaveValue(13);
        expect(screen.getByLabelText('Low')).toHaveValue(11);
        expect(screen.getByLabelText('Volume')).toHaveValue(1000);
    });

    it('puts Delete price above Cancel and Save, which share the row', async () => {
        renderPriceSheet(PRICE_ROW);

        const del = await screen.findByRole('button', { name: 'Delete price' });
        const cancel = screen.getByRole('button', { name: 'Cancel' });
        const save = screen.getByRole('button', { name: 'Save' });
        expect(del).toHaveClass('w-full', 'h-control-48px');
        expect(del.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(cancel.parentElement).toBe(save.parentElement);
        expect(del.parentElement).not.toBe(save.parentElement);
    });
});

describe('PriceEditorSheet: the currency it starts on', () => {
    it('starts an add on the page\'s default and prints the plain hint', async () => {
        renderPriceSheet(null, { defaultCurrencyCode: 'EUR' });

        expect(await screen.findByLabelText('Currency *')).toHaveValue('EUR');
        expect(screen.getByText(CURRENCY_HINT)).toBeInTheDocument();
    });

    it('starts empty, and names the unsettled currency, when nothing settles one', async () => {
        renderPriceSheet(null, { defaultCurrencyCode: null });

        expect(await screen.findByLabelText('Currency *')).toHaveValue('');
        expect(screen.getByText(CURRENCY_HINT_UNSETTLED)).toBeInTheDocument();
    });

    it('follows a default that arrives after it opens, until a code is typed', async () => {
        const { queryClient } = renderPriceSheet(null);
        const user = userEvent.setup({ delay: null });
        const field = await screen.findByLabelText('Currency *');
        expect(field).toHaveValue('');

        const arrive = (code: string) => act(() => {
            queryClient.setQueryData(PRICES_KEY, {
                pages: [{ items: [], cursorForOlder: null, totalCount: 0, defaultCurrencyCode: code }], pageParams: [null],
            });
        });
        arrive('EUR');
        await waitFor(() => expect(field).toHaveValue('EUR'));

        await user.clear(field);
        await user.type(field, 'jpy');
        arrive('GBP');
        expect(field).toHaveValue('jpy');
    });
});

describe('PriceEditorSheet: a refusal is printed in the footer, in the desktop\'s sentence', () => {
    async function saveRefused(refusal: unknown) {
        stub.on('POST', PRICES, refusal);
        const view = renderPriceSheet(null, { defaultCurrencyCode: 'USD' });
        const user = userEvent.setup({ delay: null });
        await user.type(await screen.findByLabelText('Price *'), '12.5');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        return view;
    }

    it.each([
        ['a price for the day already there', 'security-price-date-conflict', 'A price for this date already exists. Edit that row instead, or pick a different date.'],
        ['a high under the low', 'security-price-high-low-invalid', 'High must be greater than or equal to Low.'],
        ['a currency that is not a code', 'security-price-currency-invalid', 'The currency must be a 3-letter code, such as USD or EUR.'],
        ['a refusal with a code the sheet does not know', 'security-price-something-new', 'Could not save the price.'],
    ])('%s', async (_, code, sentence) => {
        const { onClose } = await saveRefused(problem(422, 'Refused.', code));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(sentence);
        expect(screen.getByRole('dialog', { name: 'Add price' })).toContainElement(alert);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('says what a failure with no code says, never nothing', async () => {
        const { onClose } = await saveRefused(problem(500, 'The price service is not answering.'));

        expect(await screen.findByRole('alert')).toHaveTextContent('The price service is not answering.');
        expect(onClose).not.toHaveBeenCalled();
    });

    it('marks the Currency field refused for a code the server refused', async () => {
        await saveRefused(problem(422, 'Refused.', 'security-price-currency-invalid'));

        await screen.findByRole('alert');
        expect(screen.getByLabelText('Currency *')).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByLabelText('Price *')).not.toHaveAttribute('aria-invalid');
    });
});

describe('PriceEditorSheet: a stale version is answered by a sheet', () => {
    const asked = () => screen.findByRole('dialog', { name: /changed while you were editing/ });

    async function editAndSave() {
        const view = renderPriceSheet(PRICE_ROW);
        const user = userEvent.setup({ delay: null });
        const price = await screen.findByLabelText('Price *');
        await user.clear(price);
        await user.type(price, '14');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        return { ...view, user };
    }

    it('asks as a sheet with its grab bar, and Cancel leaves the editor open with what was typed', async () => {
        stub.on('PATCH', ONE_PRICE, conflictOf(detail({ version: 9 })));
        const { user } = await editAndSave();

        const question = await asked();
        expect(grabBarOf(question)).not.toBeNull();
        await user.click(within(question).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while/ })).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Edit price' })).toBeInTheDocument();
        expect(screen.getByLabelText('Price *')).toHaveValue(14);
        expect(patches().map(versionOf)).toEqual([3]);
    });

    it('Keep mine sends again at the current version and closes the sheet', async () => {
        let refuse = true;
        stub.on('PATCH', ONE_PRICE, (call: StubbedCall) => {
            if (refuse) { refuse = false; return conflictOf(detail({ version: 9 })); }
            served.live = { ...served.live, version: versionOf(call) + 1 };
            return undefined;
        });
        const { user, onClose } = await editAndSave();

        await user.click(within(await asked()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches().map(versionOf)).toEqual([3, 9]));
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('Use current sends nothing more, seats the page\'s security as it is now, and closes the sheet', async () => {
        stub.on('PATCH', ONE_PRICE, conflictOf(detail({ version: 9, name: 'Security Z' })));
        const { user, onClose, queryClient } = await editAndSave();

        await user.click(within(await asked()).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(patches()).toHaveLength(1);
        expect(queryClient.getQueryData<{ name: string }>(['security', LEDGER, SECURITY])?.name)
            .toBe('Security Z');
    });

    it('asks again at a second refusal, and a security that is gone offers no Keep mine', async () => {
        let refusals = 0;
        stub.on('PATCH', ONE_PRICE, () => {
            refusals += 1;
            return refusals === 1 ? conflictOf(detail({ version: 9 }), 9) : conflictOf(null);
        });
        const { user } = await editAndSave();

        await user.click(within(await asked()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches().map(versionOf)).toEqual([3, 9]));
        const second = await asked();
        await waitFor(() => expect(within(second).queryByRole('button', { name: 'Keep mine' })).toBeNull());
    });

    it('names the version the sheet opened on, not one a refetch brought in meanwhile', async () => {
        const { queryClient } = renderPriceSheet(null, { defaultCurrencyCode: 'USD' });
        const user = userEvent.setup({ delay: null });
        await user.type(await screen.findByLabelText('Price *'), '13');
        act(() => { queryClient.setQueryData(['security', LEDGER, SECURITY], detail({ version: 8 })); });
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(versionOf(posts()[0]!)).toBe(3);
    });
});

describe('PriceEditorSheet: delete', () => {
    async function openConfirm() {
        const view = renderPriceSheet(PRICE_ROW);
        const user = userEvent.setup({ delay: null });
        await user.click(await screen.findByRole('button', { name: 'Delete price' }));
        const confirm = await screen.findByRole('dialog', { name: 'Delete price?' });
        return { ...view, user, confirm };
    }

    it('asks in a sheet with its grab bar, naming the day, and sends nothing until it is confirmed', async () => {
        const { confirm } = await openConfirm();

        expect(grabBarOf(confirm)).not.toBeNull();
        expect(within(confirm).getByText('Delete the price recorded on Oct 1, 2026?')).toBeInTheDocument();
        expect(deletes()).toEqual([]);
        // The editor stays under the question.
        expect(screen.getByRole('dialog', { name: 'Edit price' })).toBeInTheDocument();
    });

    it('Cancel keeps the price and the editor', async () => {
        const { user, confirm, onClose } = await openConfirm();

        await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete price?' })).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Edit price' })).toBeInTheDocument();
        expect(deletes()).toEqual([]);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('Delete sends the version the sheet opened on in If-Match, then closes both sheets', async () => {
        const { user, confirm, onClose } = await openConfirm();

        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(deletes()).toHaveLength(1);
        expect(deletes()[0]!.headers.get('If-Match')).toBe('"3"');
        expect(stub.unrouted).toEqual([]);
    });

    it('a refused delete asks as a sheet, and Keep mine deletes at the current version', async () => {
        let refuse = true;
        stub.on('DELETE', ONE_PRICE, () => {
            if (refuse) { refuse = false; return conflictOf(detail({ version: 9 })); }
            return undefined;
        });
        const { user, confirm } = await openConfirm();

        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
        const question = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        expect(grabBarOf(question)).not.toBeNull();
        await user.click(within(question).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(deletes().map((c) => c.headers.get('If-Match'))).toEqual(['"3"', '"9"']));
    });
});

describe('PriceEditorSheet: Return, Close, Escape and Back', () => {
    it('Return in a field presses Save, and does nothing while Save is off', async () => {
        renderPriceSheet(null, { defaultCurrencyCode: 'USD' });
        const user = userEvent.setup({ delay: null });
        const price = await screen.findByLabelText('Price *');

        await user.type(price, '{Enter}');
        expect(posts()).toEqual([]);
        await user.type(price, '12.5{Enter}');

        await waitFor(() => expect(posts()).toHaveLength(1));
    });

    it('Cancel and Close each leave without writing', async () => {
        const { onClose, unmount } = renderPriceSheet(PRICE_ROW);
        const user = userEvent.setup({ delay: null });
        await user.click(await screen.findByRole('button', { name: 'Cancel' }));
        expect(onClose).toHaveBeenCalledTimes(1);
        unmount();

        const second = renderPriceSheet(PRICE_ROW);
        await user.click(await screen.findByRole('button', { name: 'Close' }));
        expect(second.onClose).toHaveBeenCalledTimes(1);
        expect(stub.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    });

    it('Escape closes it and a press on the backdrop does not', async () => {
        const { onClose } = renderPriceSheet(PRICE_ROW);
        const user = userEvent.setup({ delay: null });
        const sheet = await screen.findByRole('dialog', { name: 'Edit price' });

        await user.click(sheet.parentElement!);
        expect(onClose).not.toHaveBeenCalled();
        await user.keyboard('{Escape}');

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('the browser\'s Back closes the sheet and drops the draft with no question', async () => {
        const { onClose } = renderPriceSheet(PRICE_ROW);
        await screen.findByRole('dialog', { name: 'Edit price' });

        await pressBack();

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(stub.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    });

    it('Back, Close and Cancel refuse while the write is in flight', async () => {
        let release!: () => void;
        stub.on('PATCH', ONE_PRICE, new Promise<undefined>((resolve) => { release = () => resolve(undefined); }));
        const { onClose } = renderPriceSheet(PRICE_ROW);
        const user = userEvent.setup({ delay: null });
        await user.click(await screen.findByRole('button', { name: 'Save' }));
        await waitFor(() => expect(patches()).toHaveLength(1));

        await pressBack();
        await user.click(screen.getByRole('button', { name: 'Close' }));
        await user.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog', { name: 'Edit price' })).toBeInTheDocument();
        release();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });
});

describe('PriceEditorSheet: what a date field holds', () => {
    it('sends the day as the bare calendar date the field holds', async () => {
        renderPriceSheet(null, { defaultCurrencyCode: 'USD' });
        const user = userEvent.setup({ delay: null });
        await user.type(await screen.findByLabelText('Price *'), '12.5');
        fireEvent.change(screen.getByLabelText('Date *'), { target: { value: '2026-10-02' } });
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]!.body).toMatchObject({ priceDate: '2026-10-02', price: 12.5, currencyCode: 'USD', version: 3 });
    });
});
