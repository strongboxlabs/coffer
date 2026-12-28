# Phone layout of reports

The phone drawing of the Reports page, of a report's frame and of each report kind
([ADR-0135](../../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)). It is
a second drawing over the same models as the desktop reports, not a narrower copy.

## When it is drawn

`ReportsRouter.tsx` draws `ReportsPhone.tsx` (the catalog and the saved reports), and
`ReportViewRouter.tsx` draws `ReportFramePhone.tsx` around the phone drawing of the kind the report
is, when `useLayoutMode()` (`@/lib/layoutMode`) says `phone`; the desktop pages otherwise. A kind's
drawing is in `kinds/` (`NetWorthPhone.tsx`, `BalancesPhone.tsx`, `IncomeExpensesPhone.tsx`,
`PortfolioPhone.tsx`, `AllocationPhone.tsx`, `GainsPhone.tsx`, `InvestmentIncomePhone.tsx`,
`TransactionsPhone.tsx`, `ReturnsPhone.tsx`, `HoldingsPerformancePhone.tsx`, `LoanSchedulePhone.tsx`).

## Rules for code here

- **No operation of its own.** The spec, the range, the as-of date, the filter and the CSV export
  are `useReportSpec`, `rangeModel`, `asOfModel`, `useReportFilterModel` and `useCsvExport`; each
  kind keeps its own model (`netWorthModel`, `balancesModel`, `incomeModel`, `portfolioModel`,
  `allocationModel`, `gainsModel`, `reportTableModel`); saving is `useSaveReport`. A rule the
  desktop held inline is extracted into a model both call.
- **Controls are sheets.** Range, As of, Filter, Settings, Save as, Edit details and the actions
  each open a sheet (`RangeSheet.tsx`, `AsOfSheet.tsx`, `ReportFilterSheet.tsx`,
  `ReportSettingsSheet.tsx`, `SaveAsSheet.tsx`, `EditDetailsSheet.tsx`, `ReportActionsSheet.tsx`);
  `useStagedSpec.ts` holds the Settings sheet's draft until Done writes the difference in one step,
  and `settleSheets.ts` makes a write that follows a closing sheet wait for the sheet to give its
  history entry back.
- **Drills are sheets.** A figure that opens its transactions on the desktop opens a drill sheet
  here (`DrillSheet.tsx`, with `BalancesDrillSheet.tsx`, `HoldingsDrillSheet.tsx`,
  `IncomeLinesDrillSheet.tsx`, `InvestmentDrillSheet.tsx`, `LotsDrillSheet.tsx` and
  `SalesDrillSheet.tsx` for the kinds that differ).
- **Tables.** A report's desktop table keeps its columns, sort headers and total row inside a card
  that scrolls sideways (`PhoneDataTable.tsx`, `touchTable.ts`); `ReportCard.tsx` is a catalog entry
  and `ReportLineCard.tsx` a line of a report as a card. A long list is windowed with
  `useWindowedList` from `routes/ledgers/phone/`. A long touch table inside a report frame windows
  with react-virtuoso's `TableVirtuoso` against the frame's scroller from `reportScroller.ts`
  (`useReportScroller`), because a table cannot hold the list windower's divs; `ReturnsTable` is the
  example, and outside a frame it draws every row.
  `ChartSelectionLine.tsx` prints what a chart's selection holds, since a phone has no hover.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.

## Tests

`reportsPhoneTestKit.ts`, `frameTestKit.tsx` with `frameHarness.tsx`, and in `kinds/`
`kindsTestKit.ts` and `investmentTestKit.ts` render the pages with the stored layout set to
`phone`, mocked at `fetch`. Money and share figures use the boundary matrix; `kinds/boundaryKindFixtures.ts`
holds the fixtures.
