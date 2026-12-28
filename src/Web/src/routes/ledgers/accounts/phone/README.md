# Phone layout of the account list

The phone drawing of the account list and of the account editor
([ADR-0135](../../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)). It is
a second drawing over the same hooks as the desktop page, not a narrower copy.

## When it is drawn

`structure/AccountsRouter.tsx` draws `AccountsPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`)
says `phone`; the list is the Accounts tab of the Structure page, so it sits under the stacked tabs
(`structure/phone/`). The editor opens as a sheet from the list.

## Rules for code here

- **No operation of its own.** The list reads `useAccountsList`; the editor is `useAccountEditor`
  over `accountEditorModel`, the model the desktop dialog uses. A contract suite runs both drawings
  over the same drafts and expects identical request bodies.
- **Sheets, not dialogs.** `AccountEditorSheet.tsx` is the editor; its fields are split into
  `AccountIdentityFields.tsx`, `AccountDetailsFields.tsx` and `AccountLoanTermsFields.tsx`, and the
  sheet's Done after a currency change that leaves transfers with two amounts is
  `AccountTwoAmountDone.tsx`. `accountSheetChoices.ts` holds the choices its pickers offer.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.

## Tests

`accountsPhoneTestKit.tsx` renders the list and the editor with the stored layout set to `phone`,
mocked at `fetch`.
