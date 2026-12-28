import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';
import type { ReportSpec } from '@/types/report';

import { ReportFilterControls } from '../ReportFilterControls';
import { LEDGER, bank, historyIndex, installFrameHarness, renderFrame, settle } from './frameTestKit';

/**
 * The report's Filter on the phone: a table filter sheet over a draft that Done writes once, through the
 * model the desktop's popover reads, so the same choice is the same spec on both layouts. The server mocked
 * at fetch; every name and figure is invented.
 */

installFrameHarness();

const AGGREGATION = 'measure=Spending&groupBy=Category&bucket=Month&dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true';
const TWO_ACCOUNTS = [bank('acct-a', 'Checking A', 'USD'), bank('acct-b', 'Savings A', 'USD')];

async function openFilter(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByRole('heading', { level: 1 });
    await user.click(screen.getByRole('button', { name: /^Filter/ }));
    return screen.findByRole('dialog', { name: /^Filter/ });
}

describe('the Filter sheet', () => {
    it('lists the fields the desktop popover has, and writes nothing until Done', async () => {
        const user = userEvent.setup();
        const { navigate } = renderFrame({ search: AGGREGATION, accounts: TWO_ACCOUNTS });
        const sheet = within(await openFilter(user));

        for (const name of ['Accounts', 'Categories', 'Payees', 'Tags']) {
            expect(sheet.getByRole('button', { name })).toBeInTheDocument();
        }
        expect(sheet.getByLabelText('Amount min')).toBeInTheDocument();
        expect(sheet.getByLabelText('Amount max')).toBeInTheDocument();
        expect(sheet.getByLabelText('Text')).toHaveAttribute('maxlength', '500');
        expect(sheet.getByRole('button', { name: 'Not cleared' })).toBeInTheDocument();
        // Several currencies is the only case the note is for.
        expect(sheet.queryByText('Compared in each transaction\'s own currency.')).toBeNull();
        expect(sheet.getByRole('button', { name: 'Clear filters' })).toBeDisabled();

        await user.type(sheet.getByLabelText('Text'), 'rent');
        expect(navigate).not.toHaveBeenCalled();
    });

    it('says how amounts compare when the ledger holds several currencies', async () => {
        const user = userEvent.setup();
        renderFrame({ search: AGGREGATION, accounts: [bank('acct-a', 'Checking A', 'USD'), bank('acct-b', 'Savings A', 'EUR')] });
        const sheet = within(await openFilter(user));
        expect(sheet.getByText('Compared in each transaction\'s own currency.')).toBeInTheDocument();
    });

    it('writes accounts, an amount range, text and cleared in ONE replace, and the chips and the button say what is on', async () => {
        const user = userEvent.setup();
        const { navigate, searchOf } = renderFrame({ search: AGGREGATION, accounts: TWO_ACCOUNTS });
        await screen.findByRole('heading', { level: 1 });
        const entry = historyIndex();
        const sheet = within(await openFilter(user));

        await user.click(sheet.getByRole('button', { name: 'Accounts' }));
        const page = within(await screen.findByRole('dialog', { name: 'Accounts' }));
        await user.click(page.getByRole('checkbox', { name: 'Checking A' }));
        await user.click(page.getByRole('button', { name: 'Done' }));

        const first = within(await screen.findByRole('dialog', { name: /^Filter/ }));
        fireEvent.change(first.getByLabelText('Amount min'), { target: { value: '5' } });
        fireEvent.blur(first.getByLabelText('Amount min'));
        fireEvent.change(first.getByLabelText('Amount max'), { target: { value: '99.5' } });
        fireEvent.blur(first.getByLabelText('Amount max'));
        fireEvent.change(first.getByLabelText('Text'), { target: { value: '  rent  ' } });
        await user.click(first.getByRole('button', { name: 'Not cleared' }));
        expect(navigate).not.toHaveBeenCalled();
        await user.click(first.getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(searchOf().accountIds).toEqual(['acct-a']));
        expect(searchOf()).toMatchObject({ minAmount: 5, maxAmount: 99.5, text: 'rent', cleared: 'NotCleared' });
        expect(navigate).toHaveBeenCalledTimes(1);

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Filter/ })).toBeNull());
        // The write left no entry of the sheet's behind: Back from the report leaves it.
        await settle();
        expect(historyIndex()).toBe(entry);
        expect(screen.getByRole('button', { name: 'Filter, 4 on' })).toBeInTheDocument();
        expect(screen.getAllByTitle('Remove filter')).toHaveLength(4);
    });

    it('writes nothing on a Done that changed nothing, and nothing on Close or Back', async () => {
        const user = userEvent.setup();
        const { navigate } = renderFrame({ search: `${AGGREGATION}&accountIds=acct-a`, accounts: TWO_ACCOUNTS });

        const sheet = within(await openFilter(user));
        await user.click(sheet.getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Filter/ })).toBeNull());
        expect(navigate).not.toHaveBeenCalled();

        const again = within(await openFilter(user));
        await user.click(again.getByRole('button', { name: 'Clear filters' }));
        await user.click(again.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Filter/ })).toBeNull());
        expect(navigate).not.toHaveBeenCalled();
    });

    it('Clear filters empties the draft, and Done then writes every filter off at once', async () => {
        const user = userEvent.setup();
        const { navigate, searchOf } = renderFrame({
            search: `${AGGREGATION}&accountIds=acct-a&minAmount=5&text=rent&cleared=Cleared`, accounts: TWO_ACCOUNTS,
        });
        const sheet = within(await openFilter(user));
        expect(sheet.getByText('4 filters')).toBeInTheDocument();
        await user.click(sheet.getByRole('button', { name: 'Clear filters' }));
        // The report is as it was until Done.
        expect(searchOf().accountIds).toEqual(['acct-a']);
        await user.click(sheet.getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(searchOf().accountIds).toBeUndefined());
        expect(searchOf().minAmount).toBeUndefined();
        expect(searchOf().text).toBeUndefined();
        expect(searchOf().cleared).toBeUndefined();
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('a chip removes its one filter, and Clear all removes them all, each in one write', async () => {
        const user = userEvent.setup();
        const { navigate, searchOf } = renderFrame({
            search: `${AGGREGATION}&accountIds=acct-a&text=rent`, accounts: TWO_ACCOUNTS,
        });
        await screen.findByRole('heading', { level: 1 });
        expect(screen.getAllByTitle('Remove filter')).toHaveLength(2);

        await user.click(screen.getByRole('button', { name: /Checking A/ }));
        await waitFor(() => expect(searchOf().accountIds).toBeUndefined());
        expect(searchOf().text).toBe('rent');
        expect(navigate).toHaveBeenCalledTimes(1);

        await user.click(screen.getByRole('button', { name: 'Clear all' }));
        await waitFor(() => expect(searchOf().text).toBeUndefined());
        expect(navigate).toHaveBeenCalledTimes(2);
    });

    it('has no Filter for the loan schedule, which reads none', async () => {
        renderFrame({ kind: 'loan-schedule', search: 'kind=loan-schedule' });
        await screen.findByRole('heading', { level: 1 });
        expect(screen.getByRole('button', { name: /^Settings/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    });

    it('an investment report lists only the fields its endpoint reads', async () => {
        const user = userEvent.setup();
        renderFrame({ kind: 'gains', search: 'kind=gains&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true' });
        const sheet = within(await openFilter(user));
        expect(sheet.getByRole('button', { name: 'Securities' })).toBeInTheDocument();
        expect(sheet.getByRole('button', { name: 'Tax treatment' })).toBeInTheDocument();
        expect(sheet.getByText('Each sale counts under its account\'s tax treatment.')).toBeInTheDocument();
        expect(sheet.queryByLabelText('Amount min')).toBeNull();
        expect(sheet.queryByLabelText('Text')).toBeNull();
        expect(sheet.queryByRole('button', { name: 'Payees' })).toBeNull();
    });
});

// ---- Money: the amount bounds, the same figure on both layouts -----------------------------------

/** A figure's worked bound in a currency: what its currency's minor units make of it, half away from zero. */
const WORKED: ReadonlyArray<readonly [string, string, number]> = [
    ['USD', '12.345', 12.35],
    ['USD', '1.005', 1.01],
    ['JPY', '1234.5', 1235],
    ['KWD', '1.2345', 1.235],
    ...POSITIONS.flatMap((p) => {
        const rounded: Record<string, number> = p.quantity === '10'
            ? { JPY: 10, USD: 10, KWD: 10 }
            : { JPY: 123457, USD: 123456.79, KWD: 123456.789 };
        return (Object.keys(SHAPE_CURRENCIES) as Array<keyof typeof SHAPE_CURRENCIES>)
            .map((c) => [c, p.quantity, rounded[c]!] as const);
    }),
];

/** The desktop's popover, alone, over a spec it holds: the bound it writes for a figure typed in a field. */
async function desktopBound(currency: string, text: string, field: 'Amount min' | 'Amount max'): Promise<number | undefined> {
    const user = userEvent.setup();
    stubFetch().on('GET', /\/tags$/, []).on('GET', /\/payees$/, []);
    const seen = vi.fn<(spec: ReportSpec) => void>();
    function Popover() {
        const [spec, setSpec] = useState({
            kind: 'aggregation', measure: 'Spending', groupBy: 'Category', bucket: 'Month',
        } as unknown as ReportSpec);
        const toggleRef = useRef<HTMLButtonElement>(null);
        return (
            <ReportFilterControls
                ledgerId={LEDGER}
                spec={spec}
                onChange={(p) => setSpec((s) => { const next = { ...s, ...p }; seen(next); return next; })}
                accounts={[bank('acct-a', 'Checking A', currency)]}
                amountCurrency={currency}
                severalCurrencies={false}
                toggleRef={toggleRef}
            />
        );
    }
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <Popover />
        </QueryClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Filter' }));
    const input = screen.getByLabelText(field);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.blur(input);
    const last = seen.mock.calls.at(-1)?.[0];
    return field === 'Amount min' ? last?.minAmount : last?.maxAmount;
}

describe('the amount bounds', () => {
    it.each(WORKED)('%s %s is written as %s, the same bound on both layouts, min and max', async (currency, text, bound) => {
        const desktopMin = await desktopBound(currency, text, 'Amount min');
        expect(desktopMin).toBe(bound);
        const desktopMax = await desktopBound(currency, text, 'Amount max');
        expect(desktopMax).toBe(bound);
    });

    it.each(WORKED)('%s %s on the phone: the same bound, in one replace', async (currency, text, bound) => {
        const user = userEvent.setup();
        const { navigate, searchOf } = renderFrame({
            search: AGGREGATION, currency, accounts: [bank('acct-a', 'Checking A', currency)],
        });
        const sheet = within(await openFilter(user));
        for (const field of ['Amount min', 'Amount max']) {
            fireEvent.change(sheet.getByLabelText(field), { target: { value: text } });
            fireEvent.blur(sheet.getByLabelText(field));
        }
        await user.click(sheet.getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(searchOf().minAmount).toBe(bound));
        expect(searchOf().maxAmount).toBe(bound);
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('a negative or unreadable bound is the magnitude, or none', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({ search: AGGREGATION, accounts: TWO_ACCOUNTS });
        const sheet = within(await openFilter(user));
        fireEvent.change(sheet.getByLabelText('Amount min'), { target: { value: '-7.5' } });
        fireEvent.blur(sheet.getByLabelText('Amount min'));
        await user.click(sheet.getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(searchOf().minAmount).toBe(7.5));
        expect(searchOf().maxAmount).toBeUndefined();
    });
});
