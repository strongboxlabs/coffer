import { rateUnavailableTitle } from '@/lib/conversion';
import type { ReportLine, ReportLinesResult } from '@/types/report';

const COUNT = new Intl.NumberFormat();

/**
 * The Transactions report's totals strip, as data (ADR-0117 D5): money in, money out and the net
 * over every line in range, not one page, converted into the reporting currency (ADR-0109 D8,
 * ADR-0114 D7). The figures are the server's, shown as it sent them; nothing here adds, rounds or
 * converts.
 *
 * WITHHELD, with the sentence that says which rate is missing, when any of the three needs one: a
 * total that left a line out would read as the whole.
 */
export type TransactionsTotals =
    | { withheld: true; text: string }
    | {
        withheld: false;
        currency: string;
        moneyIn: number;
        /** Sent as the negative it is; an amount here, as its label says which way it went. */
        moneyOut: number;
        net: number;
        /** "All 12 transactions, converted to USD". */
        scope: string;
    };

export function transactionsTotals(result: ReportLinesResult): TransactionsTotals {
    if (result.moneyIn === null || result.moneyOut === null || result.net === null) {
        const missing = result.rateUnavailable ?? [];
        return {
            withheld: true,
            text: `Money in, money out and net are withheld: ${missing.length > 0 ? rateUnavailableTitle(missing) : 'a rate they need is missing.'}`,
        };
    }
    const currency = result.currencyCode;
    return {
        withheld: false,
        currency,
        moneyIn: result.moneyIn,
        moneyOut: Math.abs(result.moneyOut),
        net: result.net,
        scope: result.count === 1
            ? `1 transaction, converted to ${currency}`
            : `All ${COUNT.format(result.count)} transactions, converted to ${currency}`,
    };
}

/**
 * Where each line sits in a transfer's pair: the two lines of one transfer between the ledger's own
 * accounts, when the sort puts them side by side, are drawn as a pair. Lines a sort puts apart are
 * drawn alone.
 *
 * The two sides of ONE posting, not any two transfer lines of one transaction: a transfer split two
 * ways has four lines, and an amount sort or an account filter can put two that are not each other's
 * other side together. Each side names the other's account, and the money goes out of one and into
 * the other. A line that names no other side (a brokerage's buy or sell) is never one side of a pair.
 */
export function transferPairs(lines: readonly ReportLine[]): ('first' | 'second' | null)[] {
    const out: ('first' | 'second' | null)[] = lines.map(() => null);
    for (let i = 0; i + 1 < lines.length; i++) {
        const a = lines[i]!;
        const b = lines[i + 1]!;
        const sides = a.kind === 'Transfer' && b.kind === 'Transfer' && a.headerId === b.headerId
            && a.accountId === b.counterpartyAccountId && b.accountId === a.counterpartyAccountId
            && Math.sign(a.amount) === -Math.sign(b.amount);
        if (out[i] === null && sides) {
            out[i] = 'first';
            out[i + 1] = 'second';
        }
    }
    return out;
}
