import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { PortfolioResult } from '@/types/report';

import { widgetDomId } from '../../home/homeContext';
import { homeStub, layoutWithTiles, renderHome } from '../../home/homeTestFixtures';
import { account, renderReportView } from '../netWorth/viewTestHarness';
import { formatChangePercent } from '../reportTableModel';
import { portfolioLotsCsv, portfolioTableCsv } from './portfolioModel';
import {
    BROKERAGE,
    figures,
    portfolioByAccount,
    portfolioBySecurity,
    RETIREMENT,
    security,
    US_TOTAL,
    usTotalLots,
} from './portfolioTestFixtures';

// The Portfolio report (ADR-0118 D7) through the real view, the server mocked at
// fetch with the server's wire shapes. Every name and figure is invented. Today is
// 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const usd = (n: number) => formatCurrency(n, 'USD');
const signed = (n: number) => formatSignedChange(n, 'USD');
const BOTH = `accountIds=${BROKERAGE}&accountIds=${RETIREMENT}`;
const BY_SECURITY =`kind=portfolio&asOf=EndOfLastMonth&grouping=Security&${BOTH}`;
const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];

function open(search = BY_SECURITY,answer: PortfolioResult | ((call: StubbedCall) => PortfolioResult) = portfolioBySecurity()) {
    const { stub } = renderReportView(search, ACCOUNTS);
    stub.on('GET', /\/securities$/, []);
    stub.on('GET', /\/reports\/portfolio$/, answer);
    stub.on('GET', /\/reports\/portfolio\/lots$/, usTotalLots());
    return stub;
}

const table = () => screen.findByRole('table', { name: 'Portfolio' });
const rowTexts = (t: HTMLElement) => within(t).getAllByRole('row').slice(1).map((r) => r.textContent);

describe('Portfolio', () => {
    it('keeps its notes directly under the table, whose box does not stretch to the page foot', async () => {
        open();
        const box = (await table()).closest('.overflow-auto')!;
        expect(box).not.toBeNull();
        expect(box).not.toHaveClass('flex-1');
    });

    it('asks for the as-of, the grouping and the accounts by name, and says what it is', async () => {
        const stub = open();
        await table();
        const asked = stub.callsTo('GET', /\/reports\/portfolio$/).at(-1)!.search;
        expect(asked.get('asOf')).toBe('EndOfLastMonth');
        expect(asked.get('grouping')).toBe('Security');
        expect(asked.getAll('accountIds')).toEqual([BROKERAGE, RETIREMENT]);
        expect(asked.get('today')).toBe('2026-11-28');
        expect(await screen.findByText('Portfolio · Brokerage and Retirement Account · by security · as of end of last month (2026-10-31)'))
            .toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'As of: End of last month' })).toBeInTheDocument();
        expect(screen.getByLabelText('Group by')).toHaveValue('Security');
    });

    it('lists each security by value with its shares, price, cost basis, gain and share, the cash row and the total', async () => {
        open();
        const t = await table();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Security', 'Shares', 'Price', 'Value', 'Cost basis', 'Unrealized', 'Gain %', '% of portfolio']);
        expect(within(t).getByRole('columnheader', { name: 'Value' })).toHaveAttribute('aria-sort', 'descending');
        expect(rowTexts(t)).toEqual([
            `US Total Market Index590${usd(148.2)}${usd(87_438)}${usd(66_160)}${signed(21_278)}+32.2%58.0%`,
            `Bond Index3,950${usd(9.87)}${usd(38_986.5)}${usd(40_290)}${signed(-1_303.5)}${formatChangePercent(-3.2)}25.8%`,
            `Large-Cap Stock B45${usd(212.64)}${usd(9_568.8)}${usd(7_740.5)}${signed(1_828.3)}+23.6%6.3%`,
            `International Index300${usd(31.05)}${usd(9_315)}${usd(9_012)}${signed(303)}+3.4%6.2%`,
            `Money Market Fund3,412.5${usd(1)}${usd(3_412.5)}${usd(3_412.5)}${usd(0)}0.0%2.3%`,
            `Cash (Brokerage)${usd(2_104.6)}1.4%`,
            `Total${usd(150_825.4)}${usd(126_615)}${signed(22_105.8)}+17.5%100.0%`,
        ]);
    });

    it('prints shares and prices as the investment register\'s Holdings view does, row by row', async () => {
        const result = portfolioBySecurity();
        const rows = result.groups[0]!.rows;
        rows[0] = { ...rows[0]!, quantity: 28.0318, price: 434.4673 };
        rows[1] = { ...rows[1]!, quantity: 2.501, price: 388.325801 };
        rows[2] = { ...rows[2]!, quantity: 232.44, price: 1 };
        open(BY_SECURITY, result);
        const t = await table();
        const cells = (name: RegExp) => within(within(t).getByRole('row', { name })).getAllByRole('cell');
        // Shares: formatShares, each at the places it needs, four at most.
        expect(cells(/^US Total Market Index/)[0]).toHaveTextContent(/^28\.0318$/);
        expect(cells(/^Bond Index/)[0]).toHaveTextContent(/^2\.501$/);
        expect(cells(/^Large-Cap Stock B/)[0]).toHaveTextContent(/^232\.44$/);
        expect(cells(/^International Index/)[0]).toHaveTextContent(/^300$/);
        // Prices: formatPrice in the price's currency, its places to six, as each needs.
        expect(cells(/^US Total Market Index/)[1]).toHaveTextContent(/^\$434\.4673$/);
        expect(cells(/^Bond Index/)[1]).toHaveTextContent(/^\$388\.325801$/);
        expect(cells(/^Large-Cap Stock B/)[1]).toHaveTextContent(/^\$1\.00$/);
        // The file keeps every digit as it came.
        const csv = portfolioTableCsv(result);
        expect(csv).toContain(',2.501,388.325801,');
        expect(csv).toContain(',232.44,1,');
    });

    it('keeps each name and each header on one line', async () => {
        open();
        const t = await table();
        for (const h of within(t).getAllByRole('columnheader')) expect(h).toHaveClass('whitespace-nowrap');
        for (const h of within(t).getAllByRole('rowheader')) expect(h).toHaveClass('whitespace-nowrap');
    });

    it('marks a loss red, and only a loss', async () => {
        open();
        const t = await table();
        const bond = within(t).getByRole('row', { name: /^Bond Index/ });
        expect(within(bond).getByText(signed(-1_303.5))).toHaveClass('text-state-danger');
        expect(within(bond).getByText(formatChangePercent(-3.2))).toHaveClass('text-state-danger');
        const us = within(t).getByRole('row', { name: /^US Total Market Index/ });
        expect(within(us).getByText(signed(21_278))).not.toHaveClass('text-state-danger');
    });

    it('says where a price is not the day\'s close: "last trade" or "at cost"', async () => {
        const result = portfolioBySecurity();
        const rows = result.groups[0]!.rows;
        rows[2] = { ...rows[2]!, pricedFrom: 'trade' };
        rows[3] = { ...rows[3]!, pricedFrom: 'cost' };
        open(BY_SECURITY, result);
        const t = await table();
        const trade = within(t).getByRole('row', { name: /^Large-Cap Stock B/ });
        expect(within(trade).getByText('last trade')).toHaveAttribute('title', 'There was no closing price on 2026-10-31: this is the last trade\'s price.');
        const cost = within(t).getByRole('row', { name: /^International Index/ });
        expect(within(cost).getByText('at cost')).toHaveAttribute('title', 'This holding has no price: it is valued at its cost.');
        const close = within(t).getByRole('row', { name: /^US Total Market Index/ });
        expect(close).not.toHaveTextContent('last trade');
        expect(close).not.toHaveTextContent('at cost');
    });

    it('groups by account: each brokerage with its subtotal, its holdings and its cash', async () => {
        const stub = open(`kind=portfolio&grouping=Account`, portfolioByAccount());
        const t = await table();
        expect(stub.callsTo('GET', /\/reports\/portfolio$/).at(-1)!.search.get('asOf')).toBe('Today');
        expect(rowTexts(t)).toEqual([
            `Brokerage${usd(52_110.4)}${usd(41_112.5)}${signed(8_893.3)}+21.6%34.6%`,
            `US Total Market Index210${usd(148.2)}${usd(31_122)}${usd(24_360)}${signed(6_762)}+27.8%20.6%`,
            `Large-Cap Stock B45${usd(212.64)}${usd(9_568.8)}${usd(7_740.5)}${signed(1_828.3)}+23.6%6.3%`,
            `International Index300${usd(31.05)}${usd(9_315)}${usd(9_012)}${signed(303)}+3.4%6.2%`,
            `Cash${usd(2_104.6)}1.4%`,
            `Retirement Account${usd(98_715)}${usd(85_502.5)}${signed(13_212.5)}+15.5%65.4%`,
            `US Total Market Index380${usd(148.2)}${usd(56_316)}${usd(41_800)}${signed(14_516)}+34.7%37.3%`,
            `Bond Index3,950${usd(9.87)}${usd(38_986.5)}${usd(40_290)}${signed(-1_303.5)}${formatChangePercent(-3.2)}25.8%`,
            `Money Market Fund3,412.5${usd(1)}${usd(3_412.5)}${usd(3_412.5)}${usd(0)}0.0%2.3%`,
            `Total${usd(150_825.4)}${usd(126_615)}${signed(22_105.8)}+17.5%100.0%`,
        ]);
        expect(screen.getByText('Portfolio · by account · as of today')).toBeInTheDocument();
    });

    it('says when nothing was held', async () => {
        const empty = portfolioBySecurity({ groups: [], total: { value: 0, costBasis: 0, unrealizedGain: 0, gainPercent: null, percentOfPortfolio: null } });
        open(BY_SECURITY, empty);
        expect(await screen.findByText('Nothing was held on 2026-10-31.')).toBeInTheDocument();
        expect(screen.queryByRole('table', { name: 'Portfolio' })).toBeNull();
    });
});

describe('Portfolio, a holding\'s lots', () => {
    it('opens the lots from a holding\'s value: each lot\'s account, date, cost, value, gain and term, adding to the value', async () => {
        const stub = open();
        const t = await table();
        const user = userEvent.setup();
        await user.click(within(t).getByRole('button', { name: usd(87_438) }));

        const panel = await screen.findByRole('complementary', { name: 'US Total Market Index · lots on 2026-10-31' });
        const asked = stub.callsTo('GET', /\/reports\/portfolio\/lots$/).at(-1)!.search;
        expect(asked.get('securityId')).toBe(US_TOTAL);
        expect(asked.has('accountId')).toBe(false);
        expect(asked.get('asOf')).toBe('EndOfLastMonth');
        expect(asked.get('grouping')).toBe('Security');
        expect(asked.getAll('accountIds')).toEqual([BROKERAGE, RETIREMENT]);
        expect(asked.get('today')).toBe('2026-11-28');

        expect(within(panel).getByText(`590 shares · value ${usd(87_438)}`)).toBeInTheDocument();
        const lots = await within(panel).findByRole('table', { name: 'Lots' });
        expect(within(lots).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Account', 'Acquired', 'Shares', 'Cost', 'Value', 'Unrealized', 'Term']);
        expect(rowTexts(lots)).toEqual([
            `Retirement Account2020-09-10200${usd(20_200)}${usd(29_640)}${signed(9_440)}Long`,
            `Brokerage2021-03-15120${usd(11_850)}${usd(17_784)}${signed(5_934)}Long`,
            `Brokerage2023-06-0290${usd(12_510)}${usd(13_338)}${signed(828)}Long`,
            `Retirement Account2026-02-20180${usd(21_600)}${usd(26_676)}${signed(5_076)}Short`,
            `Total590${usd(66_160)}${usd(87_438)}${signed(21_278)}`,
        ]);
        expect(within(panel).getByText('Term is as of 2026-10-31: long after more than a year held.')).toBeInTheDocument();
        expect(within(panel).getByRole('status')).toHaveTextContent('Showing all 4');
        expect(within(panel).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
        expect(within(panel).queryByRole('link')).toBeNull();
        // The opened figure stays marked.
        expect(within(t).getByRole('button', { name: usd(87_438) })).toHaveAttribute('aria-current', 'true');
    });

    it('with the lots open, leaves the describer the room beside the panel, and prints the lots\' shares as the Holdings view does', async () => {
        const stub = open();
        stub.on('GET', /\/reports\/portfolio\/lots$/, () => {
            const lots = usTotalLots();
            lots.lots[0] = { ...lots.lots[0]!, quantity: 28.0318 };
            lots.lots[1] = { ...lots.lots[1]!, quantity: 2.501 };
            return lots;
        });
        const t = await table();
        const describer = screen.getByText(/^Portfolio · Brokerage and Retirement Account · by security/);
        expect(describer).not.toHaveClass('lg:mr-fixed-480px');
        await userEvent.setup().click(within(t).getByRole('button', { name: usd(87_438) }));
        const panel = await screen.findByRole('complementary', { name: 'US Total Market Index · lots on 2026-10-31' });
        expect(describer).toHaveClass('lg:mr-fixed-480px');
        const lots = await within(panel).findByRole('table', { name: 'Lots' });
        const shares = within(lots).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1]!.textContent);
        // formatShares, each lot at the places it needs; the title likewise.
        expect(shares).toEqual(['28.0318', '2.501', '90', '180', '590']);
        expect(within(panel).getByText(`590 shares · value ${usd(87_438)}`)).toBeInTheDocument();
    });

    it('under Account grouping asks for the holding in its brokerage', async () => {
        const stub = open('kind=portfolio&grouping=Account', portfolioByAccount());
        const t = await table();
        await userEvent.setup().click(within(t).getByRole('button', { name: usd(31_122) }));
        await screen.findByRole('complementary', { name: /^US Total Market Index · lots on/ });
        const asked = stub.callsTo('GET', /\/reports\/portfolio\/lots$/).at(-1)!.search;
        expect(asked.get('securityId')).toBe(US_TOTAL);
        expect(asked.get('accountId')).toBe(BROKERAGE);
    });

    it('opens nothing from cash, a subtotal or the total', async () => {
        open('kind=portfolio&grouping=Account', portfolioByAccount());
        const t = await table();
        // A holding's value is a button; the cash, subtotal and total figures are on screen, as text.
        expect(within(t).getByRole('button', { name: usd(31_122) })).toBeInTheDocument();
        expect(within(t).getByText(usd(2_104.6))).toBeInTheDocument();
        expect(within(t).queryByRole('button', { name: usd(2_104.6) })).toBeNull();
        expect(within(t).queryByRole('button', { name: usd(52_110.4) })).toBeNull();
        expect(within(t).queryByRole('button', { name: usd(150_825.4) })).toBeNull();
    });

    it('closes with Esc, focus back on the figure', async () => {
        open();
        const t = await table();
        const user = userEvent.setup();
        const figure = within(t).getByRole('button', { name: usd(9_568.8) });
        await user.click(figure);
        await screen.findByRole('complementary', { name: /lots on 2026-10-31$/ });
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        expect(figure).toHaveFocus();
    });
});

describe('Portfolio as CSV', () => {
    it('lists each holding with its figures, the cash row and the total', () => {
        const lines = portfolioTableCsv(portfolioBySecurity()).trimEnd().split('\r\n');
        expect(lines[0]).toBe('Security,Ticker,Shares,Price,Priced from,Value,Cost basis,Unrealized,Gain %,% of portfolio,Currency');
        expect(lines[1]).toBe('US Total Market Index,,590,148.2,close,87438.00,66160.00,21278.00,32.2,58.0,USD');
        expect(lines[2]).toBe('Bond Index,,3950,9.87,close,38986.50,40290.00,-1303.50,-3.2,25.8,USD');
        expect(lines[6]).toBe('Cash (Brokerage),,,,,2104.60,,,,1.4,USD');
        expect(lines.at(-1)).toBe('Total,,,,,150825.40,126615.00,22105.80,17.5,100.0,USD');
    });

    it('by account, names each row\'s brokerage and its subtotal', () => {
        const lines = portfolioTableCsv(portfolioByAccount()).trimEnd().split('\r\n');
        expect(lines[0]).toBe('Account,Security,Ticker,Shares,Price,Priced from,Value,Cost basis,Unrealized,Gain %,% of portfolio,Currency');
        expect(lines[1]).toBe('Brokerage,US Total Market Index,,210,148.2,close,31122.00,24360.00,6762.00,27.8,20.6,USD');
        expect(lines[4]).toBe('Brokerage,Cash,,,,,2104.60,,,,1.4,USD');
        expect(lines[5]).toBe('Brokerage,Subtotal,,,,,52110.40,41112.50,8893.30,21.6,34.6,USD');
        expect(lines.at(-1)).toBe(',Total,,,,,150825.40,126615.00,22105.80,17.5,100.0,USD');
    });

    it('lists a holding\'s lots and their total', () => {
        const lines = portfolioLotsCsv(usTotalLots()).trimEnd().split('\r\n');
        expect(lines[0]).toBe('Account,Acquired,Shares,Cost,Value,Unrealized,Term,Currency');
        expect(lines[1]).toBe('Retirement Account,2020-09-10,200,20200.00,29640.00,9440.00,Long,USD');
        expect(lines.at(-1)).toBe('Total,,590,66160.00,87438.00,21278.00,,USD');
    });

    it('writes a fraction of a share and a price under a millionth in plain digits', () => {
        const table = portfolioTableCsv(portfolioBySecurity({
            groups: [{
                groupId: null, groupName: null, subtotal: null, currencyCode: 'USD', rateUnavailable: [],
                rows: [security('sec-coin', 'Coin', 0.00000025, 0.0000004, figures(1, 1, 0, 0, 100))],
            }],
        })).trimEnd().split('\r\n');
        expect(table[1]).toBe('Coin,,0.00000025,0.0000004,close,1.00,1.00,0.00,0.0,100.0,USD');

        const lots = usTotalLots();
        const file = portfolioLotsCsv({
            ...lots, quantity: 0.0000005, lots: lots.lots.map((l) => ({ ...l, quantity: 0.0000005 })),
            total: { ...lots.total, quantity: 0.0000005 },
        }).trimEnd().split('\r\n');
        expect(file[1]!.split(',')[2]).toBe('0.0000005');
        expect(file.at(-1)!.split(',')[2]).toBe('0.0000005');
    });
});

describe('the Portfolio tile', () => {
    const ID = 'report:catalog:portfolio';

    it('shows the total value and the unrealized gain on its date, and opens nothing', async () => {
        const s = homeStub({ prefs: layoutWithTiles([{ id: ID }]) });
        s.on('GET', /\/reports\/portfolio$/, portfolioBySecurity({ asOf: '2026-11-28' }));
        renderHome();

        const panel = await waitFor(() => {
            const frame = document.getElementById(widgetDomId(ID));
            expect(frame).not.toBeNull();
            return frame!;
        });
        expect(await within(panel).findByRole('heading', { level: 2, name: 'Portfolio · as of today' })).toBeInTheDocument();
        expect(await within(panel).findByText(usd(150_825.4))).toBeInTheDocument();
        expect(within(panel).getByText('Value on 2026-11-28')).toBeInTheDocument();
        expect(within(panel).getByText('Unrealized gain')).toBeInTheDocument();
        expect(within(panel).getByText(signed(22_105.8))).toBeInTheDocument();
        expect(within(panel).getByText('+17.5%')).toBeInTheDocument();
        expect(s.callsTo('GET', /\/reports\/portfolio$/).at(-1)!.search.get('asOf')).toBe('Today');
        expect(within(panel).getAllByRole('link').map((l) => l.textContent)).toEqual(['Open report →']);
        expect(within(panel).queryByRole('button', { name: usd(87_438) })).toBeNull();
    });
});
