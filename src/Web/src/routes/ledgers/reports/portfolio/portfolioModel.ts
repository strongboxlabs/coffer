import type {
    PortfolioFigures,
    PortfolioGroup,
    PortfolioLotsResult,
    PortfolioPricedFrom,
    PortfolioResult,
    PortfolioRow,
} from '@/types/report';

import { csvOf, csvText, moneyCell, NO_RATE_CELL, percentCell, quantityCell } from '../reportExport';

// On screen, shares and prices print as the investment register's Holdings view prints
// them: formatShares and formatPrice from '@/lib/money', row by row (ADR-0114 D15). The
// files below keep every digit.

/**
 * A row's name: the security, or brokerage cash, which under Security grouping says
 * whose cash it is ("Cash (Brokerage)", ADR-0118 D7) and under Account grouping sits in its
 * brokerage's group as "Cash".
 */
export function rowLabel(row: PortfolioRow, grouping: PortfolioResult['grouping']): string {
    if (row.kind === 'security') return row.name;
    return grouping === 'Security' && row.accountName !== null ? `${row.name} (${row.accountName})` : row.name;
}

/**
 * The mark beside a price that is not the day's close ("last trade" / "at cost",
 * ADR-0118, call 8): where the server's valuation took it from (`pricedFrom`). A
 * close needs no mark.
 */
export function priceMark(pricedFrom: PortfolioPricedFrom | null, asOf: string): { text: string; title: string } | null {
    if (pricedFrom === 'trade') {
        return { text: 'last trade', title: `There was no closing price on ${asOf}: this is the last trade's price.` };
    }
    if (pricedFrom === 'cost') return { text: 'at cost', title: 'This holding has no price: it is valued at its cost.' };
    return null;
}

/** The key of a holding's figure that opens its lots: the holding in its group. */
export function holdingKey(group: PortfolioGroup, row: PortfolioRow): string {
    return `${group.groupId ?? ''}:${row.securityId ?? row.accountId ?? ''}`;
}

/** Whether anything was held: a security or a cash row in any group. */
export function holdsAnything(result: PortfolioResult): boolean {
    return result.groups.some((g) => g.rows.length > 0);
}

const percentOrBlank = (p: number | null): string => (p === null ? '' : percentCell(p));

/** A row's figures as cells: cash has no cost, gain or gain %, so those are blank. */
function figureCells(f: PortfolioFigures, currency: string, cash: boolean): string[] {
    return [
        moneyCell(f.value, currency),
        cash ? '' : moneyCell(f.costBasis, currency),
        cash ? '' : moneyCell(f.unrealizedGain, currency),
        cash ? '' : f.gainPercent === null && f.unrealizedGain === null ? NO_RATE_CELL : percentOrBlank(f.gainPercent),
        f.percentOfPortfolio === null && f.value === null ? NO_RATE_CELL : percentOrBlank(f.percentOfPortfolio),
        currency,
    ];
}

/**
 * The portfolio's table as CSV: a row per holding and per brokerage's cash in the
 * table's order, with shares, price, where the price came from and every figure;
 * under Account grouping each row names its brokerage and each brokerage ends with
 * its subtotal (in its own currency); the server's total last.
 */
export function portfolioTableCsv(result: PortfolioResult): string {
    const byAccount = result.grouping === 'Account';
    const head = ['Security', 'Ticker', 'Shares', 'Price', 'Priced from', 'Value', 'Cost basis', 'Unrealized', 'Gain %', '% of portfolio', 'Currency'];
    const lines: string[][] = [byAccount ? ['Account', ...head] : head];
    for (const group of result.groups) {
        for (const row of group.rows) {
            const cash = row.kind === 'cash';
            const cells = [
                csvText(rowLabel(row, result.grouping)),
                csvText(row.ticker ?? ''),
                row.quantity === null ? '' : quantityCell(row.quantity),
                row.price === null ? '' : quantityCell(row.price),
                row.pricedFrom ?? '',
                ...figureCells(row.figures, row.currencyCode, cash),
            ];
            lines.push(byAccount ? [csvText(group.groupName ?? row.accountName ?? ''), ...cells] : cells);
        }
        if (byAccount && group.subtotal !== null) {
            lines.push([csvText(group.groupName ?? ''), 'Subtotal', '', '', '', '', ...figureCells(group.subtotal, group.currencyCode, false)]);
        }
    }
    const total = ['Total', '', '', '', '', ...figureCells(result.total, result.currencyCode, false)];
    lines.push(byAccount ? ['', ...total] : total);
    return csvOf(lines);
}

/** A holding's lots as CSV: each lot's account, date, shares, cost, value, gain and term, then the server's total. */
export function portfolioLotsCsv(result: PortfolioLotsResult): string {
    const c = result.currencyCode;
    const lines: string[][] = [['Account', 'Acquired', 'Shares', 'Cost', 'Value', 'Unrealized', 'Term', 'Currency']];
    for (const lot of result.lots) {
        lines.push([
            csvText(lot.accountName), lot.acquiredOn, quantityCell(lot.quantity),
            moneyCell(lot.cost, c), moneyCell(lot.value, c), moneyCell(lot.unrealizedGain, c), lot.term, c,
        ]);
    }
    const t = result.total;
    lines.push(['Total', '', quantityCell(t.quantity), moneyCell(t.cost, c), moneyCell(t.value, c), moneyCell(t.unrealizedGain, c), '', c]);
    return csvOf(lines);
}
