# Phone layout of first-run setup

The phone drawing of the first-run setup page
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)).

## When it is drawn

`SetupRouter.tsx` draws `SetupPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says `phone`,
and the desktop page otherwise. The page has no rail, so every state of it (verifying, unavailable,
the chooser, the form and the result) draws inside `PublicPhoneFrame` from `routes/ledgers/phone/`.

## Rules for code here

- **No operation of its own.** Reads and writes go through `useSetupInfo` and `useSetupForm`; the
  cards are the ones `SetupPage.tsx` draws.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.
