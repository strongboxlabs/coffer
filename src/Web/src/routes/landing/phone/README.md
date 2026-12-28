# Phone layout of the hub

The phone drawing of the ledger hub, the page that lists your ledgers and offers a new one
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)).

## When it is drawn

`HubRouter.tsx` draws `HubPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says `phone`, and
the desktop page otherwise.

## Rules for code here

- **No operation of its own.** Creating a ledger and building a Demo go through `useCreateLedger`
  and `useDemoBuild`; `NewLedgerSheet.tsx` is the sheet that asks for the name.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.

## Tests

`hubTestKit.tsx` renders the hub with the stored layout set to `phone`, mocked at `fetch`.
