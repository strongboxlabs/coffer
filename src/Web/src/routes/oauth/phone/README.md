# Phone layout of the consent page

The phone drawing of the page that asks you to allow a connected app
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)).

## When it is drawn

`ConsentRouter.tsx` draws `ConsentPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says
`phone`, and the desktop page otherwise. The page has no rail, so it draws inside
`PublicPhoneFrame` from `routes/ledgers/phone/`, with Allow kept reachable.

## Rules for code here

- **No operation of its own.** The card is `ConsentCard` from `ConsentPage.tsx`, the one the
  desktop page draws; a test holds the request bodies equal.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.
