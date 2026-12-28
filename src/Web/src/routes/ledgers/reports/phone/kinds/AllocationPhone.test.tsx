import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { formatCurrency } from '@/lib/money';

import { bucketLabel, cashNote } from '../../allocation/allocationLabels';
import { allocationHoldingsCsv } from '../../allocation/allocationModel';
import {
    allocationByClass, bucket, equityHoldings,
} from '../../allocation/allocationTestFixtures';
import { account } from '../../netWorth/viewTestHarness';
import { AllocationPhone } from './AllocationPhone';
import { captureDownloads, installKindHarness, readBlob, renderKind } from './investmentTestKit';

installKindHarness();

const usd = (n: number) => formatCurrency(n, 'USD');
const BY_CLASS = 'kind=allocation&asOf=EndOfLastMonth&grouping=AssetClass';
const ACCOUNTS = [account({ id: 'acct-brokerage', name: 'Brokerage', accountType: 'investment' })];

function open(view: 'chart' | 'table', answer = allocationByClass()) {
    return renderKind(AllocationPhone, `${BY_CLASS}&view=${view}`, (stub) => {
        stub.on('GET', /\/reports\/allocation$/, answer);
        stub.on('GET', /\/reports\/allocation\/holdings$/, equityHoldings());
    }, { accounts: ACCOUNTS });
}

/** What jsdom does not lay out: the table is `held` wide in a scroller `shown` wide. */
function overflow(held: number, shown: number) {
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => held });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => shown });
}
afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
    Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

const bars = () => screen.findByRole('list', { name: 'Asset allocation by asset class' });

describe('AllocationPhone', () => {
    it('draws the conversion note, as the desktop does, in the header, under the description and above the settings line, its link underlined', async () => {
        renderKind(AllocationPhone, `${BY_CLASS}&view=chart`, (stub) => {
            stub.on('GET', /\/reports\/allocation$/, allocationByClass());
        }, {
            accounts: [
                account({ id: 'acct-brokerage', name: 'Brokerage', accountType: 'investment' }),
                account({ id: 'acct-eur', name: 'Brokerage E', accountType: 'investment', currencyCode: 'EUR' }),
            ],
        });
        const note = await screen.findByText(/^Totals are in USD/);
        const controls = screen.getByRole('button', { name: /^Settings/ }).parentElement!;
        const line = controls.previousElementSibling!;
        expect(line.previousElementSibling).toBe(note);
        expect(note).toHaveClass('[&_a]:underline');
        expect(within(note).getByRole('link', { name: 'Exchange rates →' })).toBeInTheDocument();
    });

    it('draws each bucket as two lines: name, value and share, then the bar across the width', async () => {
        open('chart');
        const list = await bars();
        const first = within(list).getAllByRole('button')[0]!;
        expect(first).toHaveAccessibleName(`${bucketLabel('AssetClass', 'equity')} · ${usd(106_321.8)} · 71.5%`);
        expect(first).toHaveClass('min-h-control-44px');
        const lines = first.children;
        expect(lines).toHaveLength(2);
        expect(lines[0]!.textContent).toBe(`${bucketLabel('AssetClass', 'equity')}${usd(106_321.8)}71.5%`);
        expect(lines[1]!.querySelector('[data-bar-fill]')).not.toBeNull();
        expect(screen.getByText('Tap for holdings')).toBeInTheDocument();
    });

    it('scales each bar to the largest share, a bucket with no rate drawing no bar', async () => {
        open('chart', allocationByClass({
            buckets: [bucket('equity', 100, 80), bucket('cash', 20, 40), bucket('fixed_income', null, null)],
        }));
        const items = within(await bars()).getAllByRole('listitem');
        const width = (i: number) => items[i]!.querySelector<HTMLElement>('[data-bar-fill]')?.style.width;
        expect(width(0)).toBe('100%');
        expect(width(1)).toBe('50%');
        expect(width(2)).toBeUndefined();
        expect(within(items[2]!).getAllByText('no rate')).toHaveLength(2);
    });

    it('draws the table alone in the Table view, and the bars over it in the Chart view', async () => {
        open('table');
        await screen.findByRole('table', { name: 'Asset allocation' });
        expect(screen.queryByRole('list', { name: 'Asset allocation by asset class' })).toBeNull();
    });

    it('draws the table with no scroller while its columns fit, and in one when they do not', async () => {
        overflow(300, 300);
        open('chart');
        await screen.findByRole('table', { name: 'Asset allocation' });
        expect(screen.queryByRole('region', { name: 'Asset allocation' })).toBeNull();
    });

    it('draws the table in a named scroller when its columns overflow', async () => {
        overflow(900, 300);
        open('chart');
        await screen.findByRole('table', { name: 'Asset allocation' });
        expect(screen.getByRole('region', { name: 'Asset allocation' })).toHaveAttribute('tabindex', '0');
    });

    it('opens a bucket\'s holdings from its bar as a sheet of holding cards, with the count and Export CSV', async () => {
        const { stub } = open('chart');
        const list = await bars();
        await userEvent.click(within(list).getAllByRole('button')[0]!);

        const sheet = await screen.findByRole('dialog', { name: `${bucketLabel('AssetClass', 'equity')} · holdings on 2026-10-31` });
        expect(await within(sheet).findByText('Showing all 3')).toBeInTheDocument();
        expect(within(sheet).getByText('US Total Market Index')).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
        expect(within(sheet).queryByText(/Open as/)).toBeNull();
        expect(stub.callsTo('GET', /\/reports\/allocation\/holdings$/).at(-1)!.search.get('grouping')).toBe('AssetClass');
        expect(first(list)).toHaveAttribute('aria-current', 'true');
    });

    it('opens the same holdings from a table figure', async () => {
        open('table');
        const t = await screen.findByRole('table', { name: 'Asset allocation' });
        await userEvent.click(within(t).getByRole('button', { name: usd(106_321.8) }));
        expect(await screen.findByRole('dialog', { name: /holdings on 2026-10-31/ })).toBeInTheDocument();
    });

    it('saves the holdings as the desktop panel\'s own CSV', async () => {
        const saved = captureDownloads();
        open('chart');
        await userEvent.click(within(await bars()).getAllByRole('button')[0]!);
        const sheet = await screen.findByRole('dialog', { name: /holdings on/ });
        await userEvent.click(await within(sheet).findByRole('button', { name: 'Export CSV' }));

        await waitFor(() => expect(saved.blobs).toHaveLength(1));
        expect(await readBlob(saved.blobs[0]!)).toBe(allocationHoldingsCsv(equityHoldings()));
    });

    it('says the brokerage cash note at the phone\'s 13px', async () => {
        open('chart');
        const note = await screen.findByText(cashNote('AssetClass', usd(2_104.6)));
        expect(note).toHaveClass('text-[0.8125rem]');
    });

    it('says an empty answer in the desktop\'s words', async () => {
        open('chart', allocationByClass({ buckets: [] }));
        expect(await screen.findByText('Nothing was held on 2026-10-31.')).toBeInTheDocument();
    });
});

function first(list: HTMLElement): HTMLElement {
    return within(list).getAllByRole('button')[0]!;
}
