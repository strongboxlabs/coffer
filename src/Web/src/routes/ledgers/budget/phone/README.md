# Phone layout of the Budget

The phone drawing of the Budget page
([ADR-0135](../../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)). It is
a second drawing over the same hooks as the desktop page.

## When it is drawn

`BudgetRouter.tsx` draws `BudgetPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says
`phone`, and the desktop page otherwise.

## Rules for code here

- **No operation of its own.** The month is `useBudgetMonth`; a category's transactions are
  `useBudgetCategoryTransactions` over `budgetTransactionsModel`.
- **Cards and sheets.** `ByCategoryPanel.tsx` and `AllCategoriesPanel.tsx` are the two views;
  `CategoryCard.tsx` draws a category and `CategorySheet.tsx` opens it (its transactions in
  `CategoryTransactions.tsx`, its target in `TargetEditor.tsx`).
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.

## Tests

`budgetPhoneTestKit.tsx` renders the page with the stored layout set to `phone`, mocked at `fetch`.
Money figures use the boundary matrix.
