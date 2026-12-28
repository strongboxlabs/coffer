# Phone layout of Settings

The phone drawing of a ledger's Settings: an index of sections, each its own page, and the
Categories and Tags tabs of Structure
([ADR-0135](../../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)). It is
a second drawing over the same hooks as the desktop sections.

## When it is drawn

`SettingsRouter.tsx` draws `SettingsPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says
`phone`, and the desktop page otherwise. `SettingsPhone.tsx` shows `SettingsIndex.tsx` while the
address names no section and the section the address names otherwise, so every link that
names a section lands where it did. `structure/CategoriesRouter.tsx` and `structure/TagsRouter.tsx`
draw `CategoriesPhone.tsx` and `TagsPhone.tsx` as tabs of Structure.

## Rules for code here

- **No operation of its own.** Each section sits over the hook the desktop section uses:
  `useGeneralSettings`, `useMembers`, `useLedgerNotifications`, `useExchangeRates`,
  `useMarketData`, `useFeedConnections`, `useImportLayouts`, `useActivity`, `useSnapshots`,
  `useCreateSnapshot`, `useRestoreSnapshot`, `useCategoriesList`, `useCategoryDialogs`,
  `useTagsList` and `useTagDialogs`. A contract suite per section runs the desktop section and the
  phone section over the same drafts and expects identical request bodies.
- **Sheets, not dialogs.** Everything a section opens is a sheet: `CategorySheets.tsx`,
  `CategoryCreateSheet.tsx`, `CategoryMergeSheet.tsx`, `TagSheets.tsx`, `ConnectionSheets.tsx`,
  `AddRateSheet.tsx`, `PairRatesSheet.tsx`, `MismatchSheet.tsx` and `SnapshotSheets.tsx`.
- **Cards for lists.** `CategoryCard.tsx` and `ConnectionCard.tsx` draw a row; `TagColourSwatches.tsx`
  is the tag colour picker.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.

## Tests

`categoriesPhoneTestKit.ts`, `tagsPhoneTestKit.tsx` and `generalMembersTestKit.tsx` render the
sections with the stored layout set to `phone`, mocked at `fetch`; `settingsPhoneFixtures.tsx` and
`settingsRestFixtures.tsx` hold the fixtures.
