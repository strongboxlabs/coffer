# Phone layout of securities

The phone drawing of the securities catalog and of a security's page
([ADR-0135](../../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)). It is
a second drawing over the same hooks as the desktop pages.

## When it is drawn

`SecuritiesRouter.tsx` draws `SecuritiesPhone.tsx` and `SecurityRouter.tsx` draws
`SecurityPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says `phone`; the desktop pages
otherwise.

## Rules for code here

- **No operation of its own.** The catalog is `useSecurityCatalog`; editing a security is
  `useEditSecurity`; a price is `usePriceEditor`; the tabs' tables filter and sort through
  `securityTableModel`.
- **Sheets, not dialogs.** `EditSecuritySheet.tsx`, `PriceEditorSheet.tsx` (its fields in
  `PriceEditorFields.tsx`) and `LotsSheet.tsx` are sheets; `useNoRateSheet.tsx` holds the one sheet a "no rate" figure opens, since
  a phone has no hover for the desktop's tooltip.
- **Tabs.** A security's page has Holdings (`HoldingsTabPhone.tsx`), Transactions
  (`TransactionsTabPhone.tsx`) and Prices (`PricesTabPhone.tsx`) behind the stacked tabs; the tabs' tables
  filter and sort through `securityTableFilters.ts` and the shared table filter sheet.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.

## Tests

`securityPhoneTestKit.tsx` renders the pages with the stored layout set to `phone`, mocked at
`fetch`; `securitySheetsFixtures.ts` holds the sheets' fixtures. Money and share figures use the
boundary matrix.
