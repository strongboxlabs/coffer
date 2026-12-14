import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { formatSignedChange } from '@/lib/money';
import type { ReturnsResult } from '@/lib/types/portfolio';
import type { ReturnsSeries, ReturnsSeriesPoint, ReturnsSeriesResult } from '@/types/report';

import { account, renderReportView } from './netWorth/viewTestHarness';

// Returns over several brokerages (ADR-0118 D10) through the real view, the server
// mocked at fetch with the server's wire shapes. Every name and figure is invented.
// Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const BROKERAGE = 'acct-brokerage';
const RETIREMENT = 'acct-retirement';
const CLOSED = 'acct-closed';

const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
    account({ id: CLOSED, name: 'Old Brokerage', accountType: 'investment', isActive: false }),
    account({ id: 'acct-checking', name: 'Everyday Checking', accountType: 'bank' }),
];

const LAST_3_YEARS = 'dateMode=Sliding&windowCount=3&windowUnit=Year&windowAlign=true';
const ids = (...list: string[]) => `accountIds=${encodeURIComponent(JSON.stringify(list))}`;
const TWO_BROKERAGES = `kind=returns&bucket=Month&${LAST_3_YEARS}&${ids(BROKERAGE, RETIREMENT)}`;

const ENDS = ['2026-08-31', '2026-09-30', '2026-10-31', '2026-11-28'];

function series(scope: ReturnsSeries['scope'], over: Partial<ReturnsSeries>, index: number[]): ReturnsSeries {
    const points: ReturnsSeriesPoint[] = index.map((v, i) => ({
        periodEnd: `${ENDS[i]}T00:00:00Z`,
        index: v,
        indexUnavailableReason: null,
        periodReturn: i === 0 ? null : v / index[i - 1]! - 1,
        periodReturnUnavailableReason: i === 0 ? 'before_first_funding' : null,
        coveredDays: 30 * (i + 1),
        gain: (v - 100) * 100,
        gainUnavailableReason: null,
        mwrTrailingYear: null,
        mwrUnavailableReason: 'under_a_year_covered',
        rateUnavailable: [],
        benchmark: null,
        benchmarkUnavailableReason: null,
        benchmarkUnavailableDate: null,
        benchmarkRateUnavailable: [],
    }));
    return { scope, accountIds: null, accountId: null, accountName: null, currencyCode: 'USD', points, ...over };
}

const COMBINED = series('accounts', { accountIds: [BROKERAGE, RETIREMENT] }, [114.2, 115.9, 116.8, 117.8]);
const EACH = [
    series('account', { accountId: BROKERAGE, accountName: 'Brokerage' }, [112.0, 113.1, 114.0, 115.2]),
    series('account', { accountId: RETIREMENT, accountName: 'Retirement Account' }, [115.3, 117.2, 118.1, 119.0]),
];

/** The Returns summary of Brokerage and Retirement Account over the last 3 years. */
const SUMMARY: ReturnsResult = {
    scope: 'accounts',
    startDate: '2023-11-29T00:00:00Z',
    endDate: '2026-11-28T23:59:59.999999Z',
    startValue: 108450.20,
    endValue: 152716.53,
    netContributions: 24000,
    gain: 20266.33,
    moneyWeightedReturn: 0.053,
    moneyWeightedUnavailableReason: null,
    timeWeightedReturn: 0.056,
    timeWeightedCumulative: 0.1777,
    timeWeightedUnavailableReason: null,
    timeWeightedCoveredYears: 3,
    timeWeightedCoveredDays: 1096,
    contributionsIn: 27500,
    contributionsOut: -3500,
    currencyCode: 'USD',
    rateUnavailable: [],
};

function resultOf(list: ReturnsSeries[], summary: ReturnsResult | null = SUMMARY): ReturnsSeriesResult {
    return {
        from: '2023-11-29T00:00:00Z', to: '2026-11-28T23:59:59Z', interval: 'month', series: list, benchmark: null,
        computedAt: '2026-11-28T15:00:00Z', engineVersion: 'test', summary,
    };
}

function open(search = TWO_BROKERAGES, answer: (q: URLSearchParams) => ReturnsSeriesResult = (q) => (
    q.get('showEachAccount') === 'true' ? resultOf([COMBINED, ...EACH]) : resultOf([COMBINED])
)) {
    const { stub, router } = renderReportView(search, ACCOUNTS);
    stub.on('GET', /\/reports\/returns-series$/, (call: StubbedCall) => answer(call.search));
    stub.on('GET', /\/benchmarks$/, []);
    return { stub, router };
}

const lastAsked = (stub: ReturnType<typeof open>['stub']) =>
    stub.callsTo('GET', /\/reports\/returns-series$/).at(-1)!.search;
const strip = () => screen.findByRole('group', { name: 'Summary of the range' });
/** A strip cell's caption, its figure line and the note under it, as one text. */
const cell = (group: HTMLElement, caption: string) =>
    within(group).getByText(caption, { selector: 'dt' }).parentElement!.querySelector('dd')!.textContent;

describe('Returns for several brokerages: the controls', () => {
    it('has Period, Range and Benchmark on row one, and no Accounts selector', async () => {
        open();
        await strip();
        expect(screen.getByLabelText('Period')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Range: / })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Benchmark: / })).toBeInTheDocument();
        expect(screen.queryByLabelText('Accounts')).toBeNull();
    });

    it('asks for the filter\'s accounts with Show each account off, and says them in the chip and the subtitle', async () => {
        const { stub } = open();
        await strip();
        const asked = lastAsked(stub);
        expect(asked.getAll('accountIds')).toEqual([BROKERAGE, RETIREMENT]);
        expect(asked.get('showEachAccount')).toBe('false');
        expect(asked.has('accountId')).toBe(false);
        expect(asked.has('includeAccounts')).toBe(false);
        expect(screen.getByText('Returns · Brokerage and Retirement Account · monthly · last 3 years')).toBeInTheDocument();
        expect(screen.getByText('Accounts: Brokerage, Retirement Account')).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Show each account' })).not.toBeChecked();
    });

    it('reads every account, closed ones included, so a closed brokerage in the filter is named', async () => {
        const { stub } = open(`kind=returns&${ids(CLOSED)}`);
        await screen.findByText('Returns · Old Brokerage · monthly · since inception');
        const reads = stub.callsTo('GET', /\/accounts$/);
        expect(reads.length).toBeGreaterThan(0);
        expect(reads.every((c) => c.search.get('includeInactive') === 'true')).toBe(true);
    });

    it('offers the brokerages, and not the other accounts, in the Filter', async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
        open('kind=returns');
        await screen.findByRole('img', { name: /time-weighted return index/ });
        await user.click(screen.getByRole('button', { name: 'Filter' }));
        await user.click(within(screen.getByRole('group', { name: 'Filters' })).getByRole('searchbox', { name: 'Search accounts' }));
        expect(screen.getByRole('checkbox', { name: /^Brokerage/ })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: /Retirement Account/ })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /Everyday Checking/ })).toBeNull();
    });

    it('Show each account asks for a line per account beside the combined one', async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
        const { stub } = open();
        await strip();
        await user.click(screen.getByRole('checkbox', { name: 'Show each account' }));
        await waitFor(() => expect(lastAsked(stub).get('showEachAccount')).toBe('true'));
        expect(lastAsked(stub).getAll('accountIds')).toEqual([BROKERAGE, RETIREMENT]);

        const chart = await screen.findByRole('img', { name: /with 2 account lines/ });
        const legend = within(chart.closest('figure')!.querySelector('figcaption')!);
        expect(legend.getByText('Brokerage and Retirement Account')).toBeInTheDocument();
        expect(legend.getByText('Brokerage')).toBeInTheDocument();
        expect(legend.getByText('Retirement Account')).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Show each account' })).toBeChecked();
    });
});

describe('Returns for several brokerages: the combined line', () => {
    it('names the combined line by its accounts, draws it as the report\'s own line, with its latest value', async () => {
        open();
        const chart = await screen.findByRole('img', {
            name: 'Brokerage and Retirement Account time-weighted return index went from 114 to 118 over 4 months.',
        });
        const figure = chart.closest('figure')!;
        expect(figure.querySelector('[data-line="combined"]')).not.toBeNull();
        const entry = within(figure.querySelector('figcaption')!).getByText('Brokerage and Retirement Account')
            .closest('[data-legend-entry]')!;
        expect(entry.querySelector('[data-legend-value]')!.textContent).toBe('117.8');
        expect(figure.querySelector('[data-swatch="ledger"]')).not.toBeNull();
    });

    it('heads the combined block of the table by its accounts, with no currency beside it', async () => {
        open(`${TWO_BROKERAGES}&view=table&showEachAccount=true`);
        const heading = await screen.findByRole('rowheader', { name: 'Brokerage and Retirement Account' });
        expect(heading).toHaveTextContent(/^Brokerage and Retirement Account$/);
        expect(screen.getByRole('rowheader', { name: 'Brokerage, USD' })).toBeInTheDocument();
    });

    it('calls the ledger\'s line "All accounts (ledger)" when the filter names none', async () => {
        open('kind=returns', () => resultOf([series('ledger', {}, [100, 101, 102, 103])], { ...SUMMARY, scope: 'ledger' }));
        const chart = await screen.findByRole('img', { name: /^Ledger time-weighted return index/ });
        expect(within(chart.closest('figure')!.querySelector('figcaption')!).getByText('All accounts (ledger)')).toBeInTheDocument();
    });
});

describe('Returns for several brokerages: the summary of the range', () => {
    it('states the seven figures of the range, each with its note', async () => {
        open();
        const group = await strip();
        const captions = within(group).getAllByRole('term').map((t) => t.textContent);
        expect(captions).toEqual([
            'Start value', 'Net contributions', 'Gain', 'End value', 'Money-weighted', 'Total return', 'Time-weighted',
        ]);
        expect(cell(group, 'Total return')).toBe('+17.8%over 1096 days invested');
        expect(cell(group, 'Start value')).toBe('$108,450.20on 2023-11-28');
        // The app's signed figure (the formatter's own minus, not a typed one).
        expect(cell(group, 'Net contributions')).toBe(`+$24,000.00in +$27,500.00 · out ${formatSignedChange(-3500, 'USD')}`);
        expect(cell(group, 'Gain')).toBe('+$20,266.33');
        expect(cell(group, 'End value')).toBe('$152,716.53on 2026-11-28');
        expect(cell(group, 'Money-weighted')).toBe('5.3% a year');
        expect(cell(group, 'Time-weighted')).toBe('5.6% a year');
    });

    it('opens nothing from the summary', async () => {
        open();
        const group = await strip();
        expect(within(group).getByText('$108,450.20')).toBeInTheDocument();
        expect(within(group).queryAllByRole('button')).toHaveLength(0);
        expect(within(group).queryAllByRole('link')).toHaveLength(0);
    });

    it('adds the summary\'s footnote under the index footnote', async () => {
        open();
        await strip();
        expect(screen.getByText(/Not benchmarked\.$/)).toBeInTheDocument();
        expect(screen.getByText('The summary covers the whole range. Money-weighted and time-weighted are a year\'s rate: '
            + 'money-weighted counts when money went in and out, time-weighted leaves it out. '
            + 'Total return is the time-weighted growth over the whole range, not a year\'s rate.')).toBeInTheDocument();
    });

    it('dates a since-inception start value on its first day, valued at it', async () => {
        open(`kind=returns&${ids(BROKERAGE, RETIREMENT)}`, () => resultOf([COMBINED], {
            ...SUMMARY, startDate: '2019-04-02T14:30:00Z', startValue: 0,
        }));
        const group = await strip();
        expect(cell(group, 'Start value')).toBe('$0.00on 2019-04-02');
    });

    it('dates an end value of a fixed range by the last day the range counts', async () => {
        open(`kind=returns&${ids(BROKERAGE, RETIREMENT)}&dateMode=Static&from=2024-01-01&to=2025-01-01`, () => resultOf([COMBINED], {
            ...SUMMARY, startDate: '2024-01-01T00:00:00Z', endDate: '2025-01-01T00:00:00Z',
        }));
        const group = await strip();
        expect(cell(group, 'Start value')).toBe('$108,450.20on 2023-12-31');
        expect(cell(group, 'End value')).toBe('$152,716.53on 2024-12-31');
    });

    it('says "no rate" where a figure needed an exchange rate the ledger does not hold', async () => {
        const missing = [{ fromCurrency: 'CAD', toCurrency: 'USD', date: '2026-11-28', reason: 'rate_unavailable' as const }];
        open(TWO_BROKERAGES, () => resultOf([COMBINED], {
            ...SUMMARY,
            endValue: null, gain: null, timeWeightedReturn: null, timeWeightedCumulative: null,
            timeWeightedUnavailableReason: 'rate_unavailable',
            moneyWeightedReturn: null, moneyWeightedUnavailableReason: 'rate_unavailable', rateUnavailable: missing,
        }));
        const group = await strip();
        expect(cell(group, 'End value')).toBe('no rateon 2026-11-28');
        expect(cell(group, 'Gain')).toBe('no rate');
        expect(cell(group, 'Time-weighted')).toBe('no rate');
        expect(cell(group, 'Total return')).toBe('no rate');
        expect(cell(group, 'Money-weighted')).toBe('no rate');
        expect(cell(group, 'Start value')).toBe('$108,450.20on 2023-11-28');
    });

    it('says why a rate could not be solved, in short words under a dash', async () => {
        open(TWO_BROKERAGES, () => resultOf([COMBINED], {
            ...SUMMARY, moneyWeightedReturn: null, moneyWeightedUnavailableReason: 'too_few_flows',
        }));
        const group = await strip();
        expect(cell(group, 'Money-weighted')).toBe('—too few dated flows');
        expect(cell(group, 'Time-weighted')).toBe('5.6% a year');
    });

    it('says why the total return is unavailable, with the time-weighted reason and its hover sentence', async () => {
        open(TWO_BROKERAGES, () => resultOf([COMBINED], {
            ...SUMMARY, timeWeightedReturn: null, timeWeightedCumulative: null, timeWeightedUnavailableReason: 'too_few_flows',
        }));
        const group = await strip();
        expect(cell(group, 'Total return')).toBe('—too few dated flows');
        expect(cell(group, 'Time-weighted')).toBe('—too few dated flows');
        const dashOf = (caption: string) =>
            within(within(group).getByText(caption, { selector: 'dt' }).parentElement!).getByText('—');
        expect(dashOf('Total return').getAttribute('title')).toBe(dashOf('Time-weighted').getAttribute('title'));
        expect(dashOf('Total return').getAttribute('title')).toBeTruthy();
        expect(cell(group, 'Money-weighted')).toBe('5.3% a year');
    });

    describe.each([
        ['a gain', 0.1777, '+17.8%'],
        ['a loss', -0.0423, '−4.2%'],
        ['a total wipeout', -1, '−100.0%'],
        ['exactly zero', 0, '0.0%'],
        ['a tiny gain', 0.00004, '0.0%'],
        ['a tiny loss', -0.00004, '0.0%'],
        ['a figure past a hundred percent', 2.4567, '+245.7%'],
    ])('the total return for %s', (_name, fraction, shown) => {
        it(`reads ${shown}, signed, with no "a year"`, async () => {
            open(TWO_BROKERAGES, () => resultOf([COMBINED], { ...SUMMARY, timeWeightedCumulative: fraction }));
            const group = await strip();
            expect(cell(group, 'Total return')).toBe(`${shown}over 1096 days invested`);
            expect(cell(group, 'Time-weighted')).toBe('5.6% a year');
        });
    });

    it('names a one-day span in the singular, and a short range keeps its real figure', async () => {
        open(TWO_BROKERAGES, () => resultOf([COMBINED], {
            ...SUMMARY, timeWeightedCumulative: 0.0031, timeWeightedCoveredDays: 1, timeWeightedCoveredYears: 0.0027,
        }));
        const group = await strip();
        expect(cell(group, 'Total return')).toBe('+0.3%over 1 day invested');
    });

    it('says "under a day" when the covered days round to zero', async () => {
        open(TWO_BROKERAGES, () => resultOf([COMBINED], {
            ...SUMMARY, timeWeightedCumulative: 0.0031, timeWeightedCoveredDays: 0, timeWeightedCoveredYears: 0.001,
        }));
        const group = await strip();
        expect(cell(group, 'Total return')).toBe('+0.3%under a day invested');
    });

    it('gives the total return no note when the server sent no covered days', async () => {
        open(TWO_BROKERAGES, () => resultOf([COMBINED], {
            ...SUMMARY, timeWeightedCumulative: 0.0031, timeWeightedCoveredDays: null, timeWeightedCoveredYears: null,
        }));
        const group = await strip();
        expect(cell(group, 'Total return')).toBe('+0.3%');
    });

    it('draws no summary when the series has none', async () => {
        open(TWO_BROKERAGES, () => resultOf([COMBINED], null));
        await screen.findByRole('img', { name: /time-weighted return index/ });
        expect(screen.queryByRole('group', { name: 'Summary of the range' })).toBeNull();
    });
});
