# Pieces shared by the phone pages

The phone pieces that belong to no one page
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md), and
[ADR-0134](../../../../../../docs/decisions/0134-phone-layout-for-bank-registers-the-overview-and-reminders.md)
for the first three). A change here is a change to every phone page that imports it. The rules for
phone code are in `register/investment/phone/README.md`; this folder adds the page-level pieces.

## What is here

- **Navigation:** `GoToSheet.tsx` and `GoToMenu.tsx` (the Menu button's sheet; `goToEntries.ts`
  builds its entries in the rail's order, `GoToLeave.ts` gives a sheet's history entries back before a
  link out of the sheet navigates), `ActionsSheet.tsx`.
- **Page frames:** `PhoneSectionPage.tsx` and `PhoneSectionIndex.tsx` (a section as its own route,
  with an index of sections), `StackedTabs.tsx`, `PageFooterDock.tsx` (the stacked footer docked
  to the bottom of a page), `PublicPhoneFrame.tsx` with
  `usePublicPhone.ts` (the pages that have no rail: sign-in, setup, invite, consent; a card body both
  layouts share reads the context to draw its touch form).
- **Fields and rows:** `PhoneFieldScope.tsx` (wraps a desktop form so its controls take the phone's
  field sizes), `SettingRow.tsx`, `SwitchRow.tsx`, `KeyValueRow.tsx`, `StatGrid.tsx`,
  `NotificationTargetParts.tsx`.
- **Choosing and filtering:** `SearchableChoiceSheet.tsx` with `searchableChoices.ts`,
  `FilterListPage.tsx`, `TableFilterSheet.tsx` with `tableFilterModel.ts`.
- **Secrets and copying:** `OnceShownSecretSheet.tsx` (a value shown once and never kept past
  closing), `CodeBlock.tsx`, `CopyBlock.tsx`, `useCopy.ts`.
- **Long lists:** `useWindowedList.ts`, which draws only the rows near the screen.
- **Desktop-only sentences:** `DesktopOnlyNote.tsx`, a sentence with a link for a step the phone
  does not offer.

## Rules

- A shared piece takes parameters whose defaults are the values its first user passed; a second
  user passes its own. The first user's tests stay unedited.
- A piece here names no page. If it must know which page it is on, the page passes that in.
- A page that hides the rail writes the last-ledger memory the rail would have written, so a reload
  returns to the same ledger. `RailProbe.tsx` and `reloadedRailProbe.tsx` are the test support for
  that check; a new page's tests use them rather than re-deriving it.

## Tests

`pagePiecesTestKit.tsx` renders these pieces with the stored layout set to `phone`. The windowed
list is also run against the real list library in a test of its own; every other test uses the
stand-in in `vitest.setup`.
