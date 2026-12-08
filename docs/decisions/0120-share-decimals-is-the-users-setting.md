# 0120 — Share decimals is the user's setting, and a typed share count is held to it

* Status: Accepted (amends [0084](0084-trade-derived-security-prices.md) D7: the setting the
  dust rule reads is now one the user edits, and the rule follows its current value)
* Date: 2026-12-07
* Related: [0029](0029-investment-transaction-editor.md) (the investment editor and its write path),
  [0114](0114-benchmarks-and-currency-conversion.md) D15 (a figure resent as stored passes),
  [0116](0116-tax-date-entered-vs-implied.md) (store what was entered)

## Context

`securities.share_decimals` (0 to 12, default 4, migration 012 and 050) began as the
Moneydance `dec` field: how many decimal places the export's integer share counts were
recorded at. The importer read it once, to scale those integers. ADR-0084 D7 then made the
consistency check and the price rule read it again, to judge whether an imported trade is too
small for its recorded figures to give a price. Nothing in the product let anyone set it, so a
security made in Coffer was fixed at four places, and a security whose imported places were
wrong could not be corrected.

## Decision

**D1 — The user sets it, on every security.** Add security has a "Share decimals" field, a
whole number from 0 to 12, default 4. Edit security has the same field. Create and PATCH accept
`shareDecimals`; a value outside 0 to 12 is refused with 422 and the code
`security-share-decimals-invalid`. The security's reads (the list and the detail) return it. It
is editable on a security imported from Moneydance too. No column is added and no migration is
written. The dust rule keeps reading the stored value, so it follows the current setting, and
nothing is re-derived when the setting changes: a day's price follows the rule's next
re-derivation, and Check consistency reports what the new setting leaves behind.

**D2 — A note where the setting reaches imported trades.** On a security that has imported
trades, the field carries the note "Coffer also uses this to judge this security's imported
trades in Check consistency." A security with none shows no note, because for it the setting
changes nothing the check reads.

**D3 — A typed share count is held to the setting.** The trade editor refuses a share count the
user typed (or changed) with more decimal places than the security allows: "<security name>
allows N decimal places in shares. Change it on the security's page." The name links to the
security's page; the message says "1 decimal place" for one. Trailing zeros are not places.
A count the editor derives from amount and price is not limited, and a stored count left as it
opened is not judged again. The server enforces the same rule, so a client that skips the editor
meets it: a create, and a PATCH whose shares differ from the stored count, are refused with 422
and `investment-txn-shares-places-exceed-security`, whose problem carries the security and its
places.

### Write paths

Every path that takes a share count a person typed goes through one validation
(`ValidateAndResolveAsync`), so each is covered by the same line:

| Path | Judged |
| --- | --- |
| Create an investment transaction (a buy, sell, transfer of shares and every other action with a count) | the typed count |
| PATCH an investment transaction (the register's edit, the Review dialog, accepting an imported row) | the count when it differs from the stored one |
| Create or edit an investment reminder | the typed count; a template's stored count passes unchanged |
| Post a reminder's occurrence (fire) | a count that differs from the template's |

Not limited: the OFX, QIF and CSV imports and the ingest of broker rows (the file's counts are
kept as given, to eight places); the Moneydance importer; a count the system derives (the
in-kind convert and the re-plan of later transfers carry the counts their originals had; a split
is a ratio); and the MCP tools, which this decision does not change.

## Settled by Claude

- **A derived count is marked by the request, not guessed by the server.** The editor works a
  share count out of amount and price at six places when the user types the price, and sends it
  in the same field as a typed one. The server cannot tell them apart, so create and PATCH take
  `sharesDerived` (default false). With it, the count is not limited. The mark is read only for
  this check and is not stored. The in-kind convert sets it for the counts it carries.
- **"Unchanged" is compared as stored.** A PATCH that resends the stored count passes whatever the
  setting now is, as ADR-0114 D15 does for a figure finer than its currency. For a row accepted
  from an import the stored count includes the broker's own (`ingest_shares`), so accepting it
  with that count passes. A reminder fire compares with its template's counts.
- **The note's condition is read from the legs, not from the security's origin.** A security merge
  moves imported legs onto the keeper, which has no import identifier of its own, and the dust
  rule reads legs. So "has imported trades" means a live (not hidden, not merged away, not a
  template) trade leg on a header whose `import_source` is `moneydance_export`. The detail read
  returns it as `hasMoneydanceImportedTrades`.
- **A count is unchanged only on the security it was stored on.** Choosing another security for a
  trade, or for a reminder's template or occurrence, changes the count's limit, so the new
  security's share decimals apply to the count even when it is resent equal. The editor and the
  server both compare the security as well as the count. An imported row's broker count stays
  exempt whichever security the row is given.
- **An occurrence opens on its template's count.** Posting a reminder occurrence is not a create
  for this limit: the editor treats the template's count as the stored one, as the server does, so
  an untouched over-precise template count posts. A reminder being created from a copied draft has
  no stored count and is held to the limit.
- **The link opens in a new tab, and the editor re-reads on focus.** Following it in the same tab
  would unmount the editor and lose the draft. The security's name is a link with `target="_blank"`
  to its page, and the editor's securities read refetches whenever the window is focused, however
  recent the last read, so raising the setting there clears the message here without retyping.
- **Lowering the setting never edits a stored trade.** A count stored at more places than the new
  setting stays, passes an untouched save, and is refused only if the user changes it to another
  over-precise count.
- **Default four for a new security** is the column's own default and the form's.
