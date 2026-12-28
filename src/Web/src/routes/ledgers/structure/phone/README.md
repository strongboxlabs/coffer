# Phone layout of Structure

The phone drawing of the Structure page and of a tag's page
([ADR-0135](../../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)).
Structure is one page whose tabs are Accounts, Categories and Tags
([ADR-0111](../../../../../../../docs/decisions/0111-structure-is-one-page.md)).

## When it is drawn

`StructureRouter.tsx` draws `PhoneStructureFrame.tsx` when `useLayoutMode()` (`@/lib/layoutMode`)
says `phone`: the stacked tabs from `routes/ledgers/phone/` (`StackedTabs.tsx`) with their counts,
over the tab the route names. `AccountsRouter.tsx`, `CategoriesRouter.tsx` and `TagsRouter.tsx` draw
the tabs' own phone pages, which live beside their desktop pages (`../accounts/phone/`,
`../settings/phone/`). `TagPageRouter.tsx` draws `TagPagePhone.tsx`.

## Rules for code here

- **No operation of its own.** The tab counts are `useStructureTabCounts`; a tag's page is
  `useTagPage`.
- **One frame, shared pieces.** `PhoneStructureStates.tsx` draws the states of a list besides
  showing rows (on its way, searched into nothing, failed); `StructureCard.tsx`, `StructurePill.tsx`,
  `PhoneGroupHeading.tsx` and `StructureSearch.tsx` are the pieces the tabs share, and
  `StructureScroll.ts` hands the tab drawn inside the frame the one element of the page that
  scrolls and the slot beside it for the floating pill.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.
