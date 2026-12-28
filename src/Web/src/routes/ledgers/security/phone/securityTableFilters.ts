import type { SortState } from '@/lib/tableSort';

import { NO_TABLE_FILTER, type TableFilterValue } from '../../phone/tableFilterModel';
import type { PriceSortKey, TxnFilter, TxnSortKey } from '../securityTableModel';

/** The sort a security's Transactions open in: newest first, as the server sends them. */
export const TXN_NEWEST_FIRST: SortState<TxnSortKey> = { key: 'date', dir: 'desc' };

/** The sort a security's Prices open in: newest first, as the server sends them. */
export const PRICES_NEWEST_FIRST: SortState<PriceSortKey> = { key: 'asOf', dir: 'desc' };

// A security's Transactions filter (`securityTableModel`: a date range, accounts, actions) and
// the phone's table filter sheet (`TableFilterSheet`: the same dimensions as one value) are two
// shapes of one filter. The page keeps its own, which the desktop's rules read (`filterTransactions`),
// and maps it to and from the sheet's at the edges, so the sheet never learns the model and the
// model never learns the sheet.

/** The id of the sheet's Accounts list. */
export const ACCOUNTS_LIST = 'accounts';

/** The id of the sheet's Actions list. */
export const ACTIONS_LIST = 'actions';

/** The sheet's value for a Transactions filter. */
export function txnFilterToValue(f: TxnFilter): TableFilterValue {
    return {
        ...NO_TABLE_FILTER,
        dateFrom: f.dates.from,
        dateTo: f.dates.to,
        lists: { [ACCOUNTS_LIST]: f.accountIds, [ACTIONS_LIST]: f.actions },
    };
}

/** The Transactions filter a sheet's value stands for. */
export function txnFilterFromValue(v: TableFilterValue): TxnFilter {
    return {
        dates: { from: v.dateFrom, to: v.dateTo },
        accountIds: v.lists[ACCOUNTS_LIST] ?? [],
        actions: v.lists[ACTIONS_LIST] ?? [],
    };
}
