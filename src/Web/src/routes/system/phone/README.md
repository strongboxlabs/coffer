# Phone layout of System

The phone drawing of System: an index of sections, each its own page
([ADR-0135](../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)). It is a
second drawing over the same hooks as the desktop sections.

## When it is drawn

`SystemRouter.tsx` draws `SystemPhone.tsx` when `useLayoutMode()` (`@/lib/layoutMode`) says
`phone`, and the desktop page otherwise. `SystemPhone.tsx` shows the index while the address
names no section and the section it names otherwise, drawn with `PhoneSectionIndex` and
`PhoneSectionPage` from `routes/ledgers/phone/`.

## Rules for code here

- **No operation of its own.** Each section sits over the hook the desktop section uses:
  `useAboutVersion`, `useAppearanceDrafts`, `useBackups`, `useRetentionEditor`,
  `useDriveSync`, `useMasterKey`, `useMcpSetting`, `useMcpAudit`, `useMcpConnectedApps`,
  `useNotificationTargets`, `useAddTarget`, `useUsers`, `useCheckForUpgrade`, `useUpgradeAttempt`
  and `useUpgradeStatus`.
- **Sections:** About (`AboutPhone.tsx`), Appearance (`AppearancePhone.tsx`, with its draft footer
  docked to the page), Backups (`BackupsPhone.tsx`, `BackupCard.tsx`, `DriveCardPhone.tsx`),
  Encryption (`EncryptionPhone.tsx`, with `PassphraseSheets.tsx`), MCP (`McpPhone.tsx`,
  `McpSettingsPhone.tsx`, `McpAuditPhone.tsx`, `McpConnectedAppsPhone.tsx`, `McpRenameSheet.tsx`),
  Notifications (`NotificationsPhone.tsx`), Upgrade (`UpgradePhone.tsx`, `UpgradeCards.tsx`,
  `upgradeNotes.ts`) and Users (`UsersPhone.tsx`, `UserParts.tsx`, `userActions.ts`).
- **Once-shown values** (a key, a passphrase, an invite link, an issued token) draw in
  `OnceShownSecretSheet` from `routes/ledgers/phone/`, which does not keep them past closing.
- **The same words** as the desktop for the same thing.
- The full list of rules for phone code is in `routes/ledgers/register/investment/phone/README.md`.

## Tests

`systemPhoneTestKit.tsx`, `backupsTestKit.tsx` and `sysCTestKit.tsx` render the sections with the
stored layout set to `phone`, mocked at `fetch`; a contract suite holds the Backups request
bodies equal to the desktop's.
