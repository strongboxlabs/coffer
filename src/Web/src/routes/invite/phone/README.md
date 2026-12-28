# Phone layout of the invite page

The phone drawing of the page an invite link opens
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)). The page
names the account the invite joins.

## When it is drawn

`InviteRouter.tsx` draws `InvitePhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says `phone`,
and the desktop page otherwise. The page has no rail, so every state of it (checking, unavailable,
accept, redeem and its result) draws inside `PublicPhoneFrame` from `routes/ledgers/phone/`.

## Rules for code here

- **No operation of its own.** Lookup, form and accept go through `useInviteLookup`,
  `useInviteForm` and `useAcceptInvite`; the card bodies are the ones `InvitePage.tsx` draws.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.
