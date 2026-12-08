# 0121 — Multi-item filters are checkbox lists, in the reports and in the register

* Status: Accepted (amends [0076](0076-register-filter-single-source-of-truth.md): the register's
  category, tag and security filters take lists; amends [0104](0104-reports-are-a-place-you-go.md):
  the report filter fields and the range presets)
* Date: 2026-12-07
* Related: [0023](0023-ui-ux-interaction-conventions.md) §L (popover dismissal),
  [0085](0085-reporting-ignores-is-active.md) (closed accounts stay in a report's history)

## Context

Every multi-item filter was "type a name, press Enter, pick one": the dropdown closed after each
pick, there was no way to tick several rows at once or to take them all, and the account list
mixed closed accounts in with no way to hide them. The register's category, tag and security
filters took one value each.

## Decision

**D1 — One checkbox list for every multi-item filter.** The report filters (Accounts, Securities,
Categories, Payees, Tags) and the register's (counterparty, Tags, Securities) use one shared
component, `CheckList`. A search box narrows a list of checkable rows; the list stays open while
rows are ticked. The selection shows as pills above it, one per value. Tax treatment keeps its
checkboxes and gets the same two links.

**D2 — Select all and Clear act on the rows the search shows.** Select all adds every matching row
and Clear unticks them; a ticked row the search hides stays ticked. A status line says how many
rows are shown. The list is windowed, so every match is reachable and a list of thousands of
payees stays fast; nothing is capped.

**D3 — A selection is exactly the ticked ids.** Select all stores the rows ticked, as an explicit
list, never as "no filter": an account added later is not in a filter that was made before it,
and a saved pin or report keeps meaning what it was made to mean. Clear is how a filter says
"everything". An empty list is no filter.

**D4 — Show closed accounts and Show inactive categories, on by default.** Every account list has
the first checkbox and every category list the second. Unticking one hides the closed accounts (or
inactive categories) from the list; one that is already selected stays listed, so it can be
unticked. Inactive categories are marked "Inactive" beside the name, as closed accounts are marked
"Closed". Select all ticks only the rows shown. Reports read history, so both are in by default
(ADR-0085). The checkbox only changes which rows the list offers; no filter or saved spec changes.

**D5 — The register's category, tag and security filters take lists.** Within one filter the
values are OR'd, and different filters are AND'd, as before. The API reads repeated `security_id`,
`category_id` and `tag` query parameters (one value still works), and the bulk selection body
carries `securityIds`, `tags` and `categoryIds` where it carried one value each; the old names
are gone, the SPA being the API's only client. A register filter chip is one chip per filter, as
the report chips are, and removes the whole filter; one value comes off through its pill. The
"Filter · N" badge counts filters, not values.

**D6 — On an account's register, the account list leaves out system accounts.** A Holdings
sibling is the system's own and no counterparty a person chose (settled by Claude, 2026-12-07).

**D7 — More range presets.** The sliding presets gain Last 5 years and Last 10 years after Last 3
years: whole calendar years, the current one to date among them.

## Not decided here

Whether a selection a user made should follow accounts added later. D3 says no; a "include new
accounts" switch would be its own design.
