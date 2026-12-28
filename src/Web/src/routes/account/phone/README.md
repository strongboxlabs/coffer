# Phone layout of account security

The phone drawing of the Account security page: passkeys, recovery codes, sessions and connected
apps as one page of sections
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)). It is a
second drawing over the same hooks as the desktop page.

## When it is drawn

`AccountSecurityRouter.tsx` draws `AccountSecurityPhone.tsx` when `useLayoutMode()`
(`@/lib/layoutMode`) says `phone`, and the desktop page otherwise.

## Rules for code here

- **No operation of its own.** Reads and writes go through `usePasskeys`, `useRecoveryCodes`,
  `useSessions` and `useConnectedApps`; a rule the desktop held inline is extracted into the hook
  and both drawings call it.
- **Sheets, not dialogs.** Adding a passkey (`AddPasskeySheet.tsx`) and renaming a connection
  (`RenameConnectionSheet.tsx`) are sheets; recovery codes are shown once in
  `OnceShownSecretSheet` from `routes/ledgers/phone/`, which does not keep them past closing.
- **The same words** as the desktop for the same thing.
- Shared pieces (field scope, rows, once-shown sheet) come from `routes/ledgers/phone/`; the full
  list of rules is in `routes/ledgers/register/investment/phone/README.md`.

## Files

```
phone/
├── AccountSecurityPhone.tsx   the page: it composes the sections below
├── SecuritySection.tsx        the frame one section is drawn in
├── securityText.ts            the text faces the sections share (note, failure, block caption)
├── PasskeysPhone.tsx, RecoveryCodesPhone.tsx, SessionsPhone.tsx, ConnectedAppsPhone.tsx
│                              the four sections
└── AddPasskeySheet.tsx, RenameConnectionSheet.tsx   the sheets they open
```

## Tests

`accountSecurityTestKit.tsx` renders the page with the stored layout set to `phone`, mocked at
`fetch`, so a test holds the request bodies equal to the desktop's.
