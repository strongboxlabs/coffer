# 0122 — The security page is three tables that hold all their rows

* Status: Accepted (amends [0023](0023-ui-ux-interaction-conventions.md): a table that holds all
  its rows sorts from its headers; amends [0070](0070-daily-closing-price-model.md) where the page paged its
  prices and trades with "Load more")
* Date: 2026-12-07
* Related: [0121](0121-multi-item-filters-are-checkbox-lists.md) (the Filter popover's lists),
  [0114](0114-benchmarks-and-currency-conversion.md) (each figure in its own currency; no figure
  adds currencies), [0120](0120-share-decimals-is-the-users-setting.md)

## Context

The security page stacked a Recent transactions panel and a Prices panel, each paged with "Load
more", neither sortable or filterable, with a lone "edit →" link on each price row. It said where
the security is held only as a total, and nothing showed its lots. The Securities catalog could not
sort by a column or leave inactive securities out.

## Decision

**D1 — Three tabs under the hero: Holdings, Transactions, Prices.** The selected one is the URL's
`?tab=` (Holdings when absent), so a link and the back button keep the view. A tab is built when
first shown and kept while another shows, so its sort and filter stay. Transactions and Prices carry
their row count in the tab. "+ Add price" sits on the Prices tab only.

**D2 — Holdings: one row per brokerage, each opening its open lots.** Shares, average cost, cost
basis, value and unrealized gain in the brokerage's own currency, then a total in the reporting
currency that equals the hero's figures. A security held in one account opens its lots at once; with
several, each opens on its own. A lot shows when it was acquired, long or short term, shares, unit
cost, cost, value and gain. The server's figures throughout, from the Portfolio report's read
(`GET /securities/{securityId}/holdings`, any role that can read the ledger), so the page and the
report cannot disagree; a lot's value is its account's, apportioned by shares with the last lot
taking the remainder. A figure that needs a missing rate says "no rate", as everywhere
([0114](0114-benchmarks-and-currency-conversion.md)); nothing is summed across currencies.

**D3 — Transactions and Prices load every row.** The pages are fetched back to back (100 trades,
200 prices a page) and the table sorts and filters all of them in the browser; there is no "Load
more". While pages arrive the toolbar says "Loading… x / y"; with a filter it says "n of N
match"; an unfiltered, fully loaded table says nothing, the tab already carrying the count.

**D4 — Any column sorts; the arrow shows on the sorted column only.** A header is a button: the first
press sorts in the direction its kind reads first (text A to Z, figures and dates largest or newest
first), a second reverses, and `aria-sort` says which. Figures sort as numbers at their stored
digits, never as the rounded text; a row with no value stands last either way; equal rows keep their
order. Both tables open newest first, with that arrow. The Securities catalog uses the same headers,
opening in its old order (market value, then shares).

**D5 — Filter is the register's popover.** A date range and checkbox lists: Accounts and Actions on
Transactions, Sources on Prices ([0121](0121-multi-item-filters-are-checkbox-lists.md)); a chip for
each filter in force, and Clear all.

**D6 — A price opens from its date.** The date is the row's button, a pencil showing on hover and
focus; a click anywhere on the row does the same. A viewer sees the dates as text and opens nothing.

**D7 — Inactive securities.** The Securities catalog lists inactive securities, greyed, until "Show
inactive securities" is unticked; the count says "2 of 3 securities" while any are hidden. Inactive
means the security is marked inactive, not that nothing holds it.

## Not decided here

Paging the server for a security with so many rows that a browser cannot sort them comfortably; a
table that outgrows loading everything is its own design.
