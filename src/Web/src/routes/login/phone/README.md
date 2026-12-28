# Phone layout of sign-in

The phone drawing of sign-in and of sign-in with a recovery code
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)).

## When it is drawn

`LoginRouter.tsx` draws `LoginPhone.tsx` and `RecoveryLoginRouter.tsx` draws
`RecoveryLoginPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says `phone`; the desktop pages
otherwise. Neither has a rail, so both draw inside `PublicPhoneFrame` from `routes/ledgers/phone/`.

## Rules for code here

- **No operation of its own.** The card is the desktop page's (`LoginCard` in `LoginPage.tsx`,
  `RecoveryLoginCard` in `RecoveryLoginPage.tsx`); a card body both layouts share reads
  `usePublicPhone` to draw its touch form, where the desktop drawing passes nothing.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.
