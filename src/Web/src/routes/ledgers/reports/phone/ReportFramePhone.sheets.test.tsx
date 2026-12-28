import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { Benchmark } from '@/lib/types';

import {
    LOADING_BENCHMARKS_TEXT, NO_BENCHMARKS_TEXT, REMOVED_BENCHMARK_TEXT, benchmarkUnavailableText,
} from '../benchmarkModel';
import { AS_OF_HINT } from '../asOfModel';
import { KINDS_HINT } from '../kindsModel';
import { installFrameHarness, renderFrame } from './frameTestKit';

/**
 * The nested sheets of the Settings sheet (Range, As of, Benchmark, Kinds) and the controls of the reports that
 * have their own, each staged in the Settings draft and written once on Done. The server mocked at fetch; every
 * name and figure is invented.
 */

installFrameHarness();

const AGGREGATION = 'measure=Spending&groupBy=Category&bucket=Month&dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true';

const settingsButton = () => screen.getByRole('button', { name: /^Settings/ });

/** Opens the Settings sheet and returns it. */
async function openSettings(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByRole('heading', { level: 1 });
    await user.click(settingsButton());
    return screen.findByRole('dialog', { name: 'Settings' });
}

const done = () => screen.getByRole('button', { name: 'Done' });

describe('the Range sheet', () => {
    it('lists the presets in the desktop\'s groups, marks the range in force, and a preset stages and returns to Settings', async () => {
        const user = userEvent.setup();
        const { navigate, searchOf } = renderFrame({ search: AGGREGATION });
        const settings = await openSettings(user);

        await user.click(within(settings).getByRole('button', { name: /Range/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Range' });
        const headings = within(sheet).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
        expect(headings).toEqual(['Sliding — moves with today', 'Complete periods', 'Fixed', 'Custom dates']);
        expect(within(sheet).getByRole('button', { name: 'Last 12 months' })).toHaveAttribute('aria-pressed', 'true');

        await user.click(within(sheet).getByRole('button', { name: 'Last 3 months' }));

        // Staged: back on Settings, the row says it, and the report under it is as it was.
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Range' })).toBeNull());
        expect(within(settings).getByRole('button', { name: /Range.*Last 3 months/ })).toBeInTheDocument();
        expect(navigate).not.toHaveBeenCalled();
        expect(searchOf().windowCount).toBe(12);

        await user.click(done());
        await waitFor(() => expect(searchOf().windowCount).toBe(3));
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('stages custom dates on its own Done, only the side that was changed, and the note says when they apply', async () => {
        const user = userEvent.setup();
        const { searchOf, navigate } = renderFrame({ search: AGGREGATION });
        const settings = await openSettings(user);
        await user.click(within(settings).getByRole('button', { name: /Range/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Range' });

        expect(within(sheet).getByText('Used with the other settings when you press Done in Settings.')).toBeInTheDocument();
        fireEvent.change(within(sheet).getByLabelText('Range from'), { target: { value: '2026-02-03' } });
        fireEvent.change(within(sheet).getByLabelText('Range to'), { target: { value: '2026-02-20' } });
        // Nothing is staged until this sheet's Done.
        expect(within(settings).getByRole('button', { name: /Range.*Last 12 months/ })).toBeInTheDocument();
        await user.click(within(sheet).getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Range' })).toBeNull());
        expect(within(settings).getByRole('button', { name: /Range.*2026-02-03 → 2026-02-20/ })).toBeInTheDocument();
        expect(navigate).not.toHaveBeenCalled();

        await user.click(done());
        await waitFor(() => expect(searchOf().dateMode).toBe('Static'));
        // The To bound is the day after the last day included, the exclusive bound the API reads.
        expect(searchOf().from).toBe('2026-02-03T00:00:00Z');
        expect(searchOf().to).toBe('2026-02-21T00:00:00Z');
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('stages nothing when its Cancel is pressed after typing a date', async () => {
        const user = userEvent.setup();
        const { navigate } = renderFrame({ search: AGGREGATION });
        const settings = await openSettings(user);
        await user.click(within(settings).getByRole('button', { name: /Range/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Range' });

        fireEvent.change(within(sheet).getByLabelText('Range from'), { target: { value: '2026-02-01' } });
        await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Range' })).toBeNull());
        expect(within(settings).getByRole('button', { name: /Range.*Last 12 months/ })).toBeInTheDocument();
        await user.click(done());
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
        expect(navigate).not.toHaveBeenCalled();
    });

    it('offers Since inception first for Returns, and no complete periods', async () => {
        const user = userEvent.setup();
        renderFrame({ kind: 'returns', search: 'kind=returns' });
        const settings = await openSettings(user);
        await user.click(within(settings).getByRole('button', { name: /Range/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Range' });

        const first = within(sheet).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') !== null);
        expect(first).toHaveAccessibleName('Since inception');
        expect(within(sheet).queryByRole('heading', { name: 'Complete periods' })).toBeNull();
    });
});

describe('the As of sheet', () => {
    it('lists the presets each with its day, and a preset stages and returns to Settings', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({ kind: 'balances', search: 'kind=balances' });
        const settings = await openSettings(user);

        await user.click(within(settings).getByRole('button', { name: /As of/ }));
        const sheet = await screen.findByRole('dialog', { name: 'As of' });
        expect(within(sheet).getByText(AS_OF_HINT)).toBeInTheDocument();
        await user.click(within(sheet).getByRole('button', { name: /End of last month/ }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'As of' })).toBeNull());
        await user.click(done());
        await waitFor(() => expect(searchOf().asOf).toBe('EndOfLastMonth'));
    });

    it('stages a day on Done, stops the field at today, and refuses a day after it', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({ kind: 'balances', search: 'kind=balances' });
        const settings = await openSettings(user);
        await user.click(within(settings).getByRole('button', { name: /As of/ }));
        const sheet = await screen.findByRole('dialog', { name: 'As of' });

        const field = within(sheet).getByLabelText('As of date');
        expect(field).toHaveAttribute('max');
        fireEvent.change(field, { target: { value: '9999-01-01' } });
        expect(within(sheet).getByRole('button', { name: 'Done' })).toHaveAttribute('disabled');

        fireEvent.change(field, { target: { value: '2026-01-15' } });
        await user.click(within(sheet).getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'As of' })).toBeNull());
        await user.click(done());
        await waitFor(() => expect(searchOf().asOf).toBe('2026-01-15'));
    });
});

const ETF_A: Benchmark = {
    id: 'bm-1', symbol: 'AAA', name: 'Fund A', currencyCode: 'USD', position: 1,
    availability: { unavailableReason: null, noRatesInto: [] },
};
const ETF_B: Benchmark = {
    id: 'bm-2', symbol: 'BBB', name: 'Fund B', currencyCode: 'EUR', position: 2,
    availability: { unavailableReason: 'no-history', noRatesInto: [] },
};

describe('the Benchmark sheet', () => {
    it('lists None and the ledger\'s benchmarks with their currency, an unavailable one with its reason and a tap on it does nothing', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({
            kind: 'returns', search: 'kind=returns', benchmarks: [ETF_A, ETF_B], context: { seriesCurrency: 'USD' },
        });
        const settings = await openSettings(user);
        await user.click(within(settings).getByRole('button', { name: /Benchmark/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Benchmark' });

        expect(within(sheet).getByText('Compare with')).toBeInTheDocument();
        // Anchored on a benchmark the list read.
        const a = await within(sheet).findByRole('button', { name: /Fund A/ });
        expect(within(a).getByText('USD')).toBeInTheDocument();
        const b = within(sheet).getByRole('button', { name: /Fund B/ });
        expect(b).toHaveAttribute('aria-disabled', 'true');
        expect(within(b).getByText(benchmarkUnavailableText(ETF_B, 'USD')!)).toBeInTheDocument();
        await user.click(b);
        expect(screen.getByRole('dialog', { name: 'Benchmark' })).toBeInTheDocument();

        await user.click(a);
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Benchmark' })).toBeNull());
        await user.click(done());
        await waitFor(() => expect(searchOf().benchmark).toBe('AAA'));
    });

    it('says what the list says of a pick the ledger no longer holds, and of an empty list, with the pointer to Settings', async () => {
        const user = userEvent.setup();
        renderFrame({ kind: 'returns', search: 'kind=returns&benchmark=ZZZ', benchmarks: [] });
        const settings = await openSettings(user);
        await user.click(within(settings).getByRole('button', { name: /Benchmark/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Benchmark' });

        expect(await within(sheet).findByText(NO_BENCHMARKS_TEXT, { exact: false })).toBeInTheDocument();
        expect(within(sheet).getByText(REMOVED_BENCHMARK_TEXT)).toBeInTheDocument();
        expect(within(sheet).getByRole('link', { name: 'Settings → Quotes' })).toBeInTheDocument();
        expect(within(sheet).queryByText(LOADING_BENCHMARKS_TEXT)).toBeNull();
    });

    it('says the pick on the Settings row as the desktop\'s control does: the name with its symbol, None when there is none', async () => {
        const user = userEvent.setup();
        renderFrame({
            kind: 'returns', search: 'kind=returns&benchmark=AAA', benchmarks: [ETF_A, ETF_B], context: { seriesCurrency: 'USD' },
        });
        const settings = await openSettings(user);
        const row = within(settings).getByRole('button', { name: /Benchmark/ });

        await waitFor(() => expect(row).toHaveTextContent('Fund A (AAA)'));
        await user.click(row);
        const sheet = await screen.findByRole('dialog', { name: 'Benchmark' });
        await user.click(await within(sheet).findByRole('button', { name: 'None' }));
        await waitFor(() => expect(within(settings).getByRole('button', { name: /Benchmark/ })).toHaveTextContent('None'));
    });

    it('hides the benchmark on the Gain chart, which draws none', async () => {
        const user = userEvent.setup();
        renderFrame({ kind: 'returns', search: 'kind=returns&view=chart&returnsShow=gain' });
        const settings = await openSettings(user);

        // Anchored on the Show row, which the Gain chart keeps.
        expect(within(settings).getByRole('button', { name: /Show.*Gain/ })).toBeInTheDocument();
        expect(within(settings).queryByRole('button', { name: /Benchmark/ })).toBeNull();
    });
});

describe('the Kinds sheet', () => {
    it('stages each kind as it is pressed, refuses the last one on, and writes once on Done', async () => {
        const user = userEvent.setup();
        const { searchOf, navigate } = renderFrame({ kind: 'transactions', search: 'kind=transactions' });
        const settings = await openSettings(user);

        await user.click(within(settings).getByRole('button', { name: /Kinds/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Kinds' });
        expect(within(sheet).getByText(KINDS_HINT)).toBeInTheDocument();
        await user.click(within(sheet).getByRole('checkbox', { name: 'Expense' }));
        await user.click(within(sheet).getByRole('checkbox', { name: 'Income' }));
        // The last one on stays on.
        await user.click(within(sheet).getByRole('checkbox', { name: 'Transfer' }));
        expect(within(sheet).getByRole('checkbox', { name: 'Transfer' })).toBeChecked();
        expect(navigate).not.toHaveBeenCalled();
        await user.click(within(sheet).getByRole('button', { name: 'Close' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kinds' })).toBeNull());
        expect(within(settings).getByRole('button', { name: /Kinds.*Transfer/ })).toBeInTheDocument();
        await user.click(done());
        await waitFor(() => expect(searchOf().kinds).toEqual(['Transfer']));
        expect(navigate).toHaveBeenCalledTimes(1);
    });
});

describe('the controls of the reports with their own', () => {
    it('writes Show inactive securities as the desktop does: unticked is false, ticked removes the key', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({ kind: 'holdings-performance', search: 'kind=holdings-performance' });
        const settings = await openSettings(user);

        const tick = within(settings).getByRole('checkbox', { name: 'Show inactive securities' });
        expect(tick).toBeChecked();
        await user.click(tick);
        await user.click(done());
        await waitFor(() => expect(searchOf().showInactive).toBe(false));

        await user.click(settingsButton());
        const again = await screen.findByRole('dialog', { name: 'Settings' });
        await user.click(within(again).getByRole('checkbox', { name: 'Show inactive securities' }));
        await user.click(done());
        await waitFor(() => expect(searchOf().showInactive).toBeUndefined());
    });

    it('offers the loans the view hands it, and writes the one chosen', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({
            kind: 'loan-schedule',
            search: 'kind=loan-schedule',
            context: { loans: { options: ['loan-a', 'loan-b'], labels: { 'loan-a': 'Loan A', 'loan-b': 'Loan B' } } },
        });
        const settings = await openSettings(user);

        await user.click(within(settings).getByRole('button', { name: /Loan.*Loan A/ }));
        await user.click(await screen.findByRole('button', { name: 'Loan B' }));
        await user.click(done());
        await waitFor(() => expect(searchOf().loanAccountId).toBe('loan-b'));
    });

    it('writes Show each account for Returns', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({ kind: 'returns', search: 'kind=returns' });
        const settings = await openSettings(user);

        await user.click(within(settings).getByRole('checkbox', { name: 'Show each account' }));
        await user.click(done());
        await waitFor(() => expect(searchOf().showEachAccount).toBe(true));
    });

    it('writes Compare as the desktop writes it: a comparison by name, and Off as the absent key', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({ search: AGGREGATION });
        const settings = await openSettings(user);

        await user.click(within(settings).getByRole('button', { name: /Compare/ }));
        await user.click(await screen.findByRole('button', { name: 'Previous year' }));
        await user.click(done());
        await waitFor(() => expect(searchOf().compare).toBe('PreviousYear'));

        await user.click(settingsButton());
        const again = await screen.findByRole('dialog', { name: 'Settings' });
        await user.click(within(again).getByRole('button', { name: /Compare/ }));
        await user.click(await screen.findByRole('button', { name: 'Off' }));
        await user.click(done());
        await waitFor(() => expect(searchOf().compare).toBeUndefined());
    });
});
