# Phone layout of the import page

The phone drawing of the import page
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)).

## When it is drawn

`ImportRouter.tsx` draws `ImportPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says `phone`,
and the desktop page otherwise. The phone page offers nothing the desktop page does not, and what
it does not offer it says in the desktop-only note from `routes/ledgers/phone/`
(`DesktopOnlyNote.tsx`).

## Rules for code here

- **No operation of its own.** Whatever the page reads or writes goes through the hooks the desktop
  page uses; nothing is copied here.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.
