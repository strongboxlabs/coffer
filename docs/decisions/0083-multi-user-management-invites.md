# 0083 — Multi-user: role enforcement, per-ledger sharing, invite links, ledger lifecycle

* Status: Accepted — **fully shipped in 0.34.0**, including the members UI (`MembersPanel`) and invite links (`InvitesEndpoints`, `InvitesRepository`, the `invites` table, `InviteLinkModal`, `InvitePage`).
* Amended by: [ADR-0105](0105-a-cookie-alone-is-not-enough.md) (disable revokes everything held; an invite needs its issuer's authority at redemption; setup completes once); [ADR-0108](0108-memo-and-tags-per-side.md) (a tag merge's saved-report repoint checks ledger access itself); [ADR-0006](0006-simplefin-over-plaid.md) (renaming a bank connection is the owner's, at the API only); [ADR-0114](0114-benchmarks-and-currency-conversion.md) (2026-11-14: binding a SimpleFIN account in another currency than the Coffer account's is refused); [ADR-0104](0104-reports-are-a-place-you-go.md) (2026-11-25: a category merge's saved-report repoint is a second writing definer; a removed member's saved reports pass to an owner, as the Members tab says before the removal, and again after a snapshot restore brings them back); 2026-11-25, settled by Claude (an owner removing themselves is told what they lose, and the app then leaves the ledger as it leaves a deleted one, asking nothing more of it and keeping nothing of it)
* Date: 2026-07-23
* Related: ADR-0013 (WebAuthn auth + bootstrap ceremony — invites generalize its
  token), ADR-0020 (multi-ledger RLS + the owner/editor/viewer role matrix this
  finally enforces), ADR-0026 (ledger = crypto boundary; the LEK is wrapped by the
  deployment KEK, so sharing needs no per-user key exchange), ADR-0032 (triggers are
  a last resort — the ≥1-owner invariant stays API-side), ADR-0060 (admin role),
  ADR-0071 (a new ledger is owned by its creator)

## Context

The permission *model* already exists: `user_ledger_grants(user_id, ledger_id, role)`
with `role ∈ {owner, editor, viewer}` (ADR-0020), RLS filtering every domain table by
the caller's grants, and an `is_admin` operator flag (ADR-0060). But it is unmanaged
and under-enforced:

- **Role is not enforced.** RLS policies are `FOR ALL` on presence-of-grant, so *any*
  grant = full read+write — a `viewer` can write today. No API role check exists
  (nothing needed one yet). This is a latent security gap, not just a missing feature.
- **No management surface.** No way to list / invite / disable users, or to see /
  change / remove who has access to a ledger.
- **No invite path.** The only user-creation route is the bootstrap token, hardwired
  to the first user (it mints only while zero credentials exist).
- The "≥1 owner" invariant's DB trigger was dropped (ADR-0032) in favor of API-side
  enforcement that was never built.

The goal is real multi-user: invite people (e.g. another household member) to
specific ledgers with a role, manage users, and manage the ledgers themselves.

## Decisions

### D1 — Invite-only, two authority levels
No open registration; the only way in is an invite (or the first-user bootstrap).
- **Instance admin** (`is_admin`) — the operator: manages all users, issues instance
  invites, can grant/revoke admin.
- **Ledger owner** (grant `role='owner'`) — manages their ledger: shares it, changes
  members' roles, renames/deletes it, transfers ownership.

### D2 — Roles enforced in BOTH the API and RLS (defense in depth)
- **API**: a `LedgerAuthorizer` resolves the caller's role on the target ledger. Writes
  require `editor`|`owner`; share / rename / delete / transfer require `owner`; a
  `viewer` gets 403 on any mutation.
- **RLS (DB backstop)**: migrations 071/072 already flattened the child tables to filter
  by `ledger_id` *directly* (planner speed), so there is **no FK-composition backstop** —
  every ledger-scoped, `coffer_app`-writable table (~30) must be covered. Per table,
  replace the single `FOR ALL` `<t>_per_user` policy with two: `<t>_read`
  (`FOR SELECT USING (ledger_id IN <any-grant>)`) and `<t>_write`
  (`FOR ALL USING (ledger_id IN <owner/editor grant>) WITH CHECK (<same>)`). Postgres
  OR-combines permissive policies, so SELECT passes via `_read` (viewers see data) while
  INSERT/UPDATE/DELETE satisfy only `_write` (owner/editor). Applied uniformly by a
  PL/pgSQL loop over the table list, reusing the current inlined-subquery predicate shape
  for planner parity. Identity/self tables (`users`, `auth_*`, `webauthn_*`,
  `recovery_codes`, `user_preferences`, `user_account_groups` (dropped 2026-10-20,
  ADR-0106; its replacement, `account_folders`, is ledger data and role-gated)) are user-scoped, not
  ledger-role-scoped, and are untouched; `ledgers` + `user_ledger_grants` stay
  SELECT-only for `coffer_app` (grant/lifecycle writes go through the service role, gated
  by the API authority checks). A missing API check can never grant a viewer a write.

### D3 — Invites are a generalized, scoped bootstrap token
New table `invites`: `id`, `token_hash` (SHA-256; plaintext shown once), `issued_by_user_id`,
`ledger_id` (nullable — null = instance-only), `role` (nullable grant role),
`grants_admin` (bool), `expires_at` (default +7d), `consumed_at`, `created_at`.
Single-use, expiring, rate-limited on redeem.
- **Issue**: owner → `POST /api/ledgers/{id}/invites {role}`; admin →
  `POST /api/admin/invites {ledgerId?, role?, grantsAdmin?}`.
- **Redeem** (`/invite/{token}`): a new person runs the WebAuthn registration ceremony,
  reusing the ADR-0013 bootstrap machinery (user + credential + 10 recovery codes + the
  invite's grant, one service-role transaction, token consumed); an already-signed-in
  user hits `POST /api/auth/invite/{token}/accept` to apply the grant. Because the LEK is
  wrapped by the deployment KEK (ADR-0026), a grant row alone gives full ledger access —
  no per-user key exchange.
- **Manage**: a pending (unconsumed, unexpired) invite is **listable + revocable** by its
  public `id` (never the token hash) — an owner over their own ledger's invites
  (`GET`/`DELETE /api/ledgers/{id}/invites[/{inviteId}]`), an admin over all
  (`GET`/`DELETE /api/admin/invites[/{inviteId}]`). Revoke hard-deletes the row (an unused
  handle, no audit value). Expiry (default 7d) is the passive backstop; revoke is the
  active kill switch for a link sent to the wrong place.
- **Delivery & trust — no email/OTP.** Coffer has no email subsystem and accounts carry
  no email address (passkey-only auth, ADR-0013), so there is no activation email or
  one-time code. The link's assurance is the high-entropy single-use token + expiry +
  revoke + the *mandatory* passkey registration; the issuer delivers it out-of-band to a
  known person, exactly as the operator receives the first-run bootstrap URL. Email-based
  verification (an email-address column + an SMTP/mail dependency + a verification
  round-trip) is a deliberate future decision if invites ever need to survive a
  less-trusted channel — explicitly out of scope here.

### D4 — Invariants enforced API-side (ADR-0032), self-action guarded
- **≥1 HUMAN owner per ledger**: demoting / removing the last human owner is rejected.
  The synthetic system service identity holds an owner grant on every ledger (for the
  service-role flows — importer, bootstrap) but is **hidden from the Members surface and
  cannot be changed or removed**, and its grant does NOT satisfy this invariant — so a
  ledger always keeps a real human owner, never just the service account.
- **≥1 admin instance-wide**: demoting / disabling / deleting the last admin is rejected.
- **No self-lockout**: you can't demote / disable / remove yourself as the last
  owner/admin.
- **Disable** (`is_disabled`) is the reversible primary action (keeps grants, blocks
  login). Hard-delete is admin-only and blocked while the user is any ledger's last
  owner (reassign first).
- `is_admin` and grant rows are written via the **service role** (mig-138 already
  restricts `is_admin`; `user_ledger_grants` is SELECT-only for `coffer_app`), gated by
  the API authority checks — the established ledger-create escalation pattern.

### D5 — Ledger lifecycle
`POST /api/ledgers {name}` create (caller becomes owner; seeds starter categories,
ADR-0071 D5); `PATCH /api/ledgers/{id} {name}` rename (owner); `DELETE /api/ledgers/{id}`
delete (owner; typed-confirm, cascades). Ownership transfer = promote another member to
owner (± demote self) via the members endpoint under the ≥1-owner guard — no separate
transfer endpoint. Wires the existing General-settings rename/delete stubs.

## UI flow

- **System → Users** (admin-only tab): user table (name, username, status, admin, ledger
  count); "Invite user" → dialog (instance-only, or initial ledger+role, or grant admin)
  → one-time link + Copy; row actions Disable/Enable, Make/Remove admin.
- **Ledger → Settings → Members** (owner-gated mutations; members see it read-only):
  member table with a per-row role dropdown + Remove; "Invite to this ledger [role]" →
  one-time link; the last-owner row is locked with an explanatory tooltip.
- **`/invite/{token}`** (anonymous): "You've been invited to *[Ledger]* as *[role]*";
  not-signed-in → passkey registration → account + grant + recovery codes; signed-in →
  Accept. Invalid / expired / consumed → a clear error state.
- **Ledger lifecycle**: "+ New ledger" in the ledger switcher; rename / delete wired into
  General settings (owner; typed-confirm on delete).

## Slices

- **A — Enforce roles + manage what exists.** `LedgerAuthorizer` + role-aware RLS write
  policies (migration on the anchor tables) + admin Users list (view, disable/enable) +
  ledger Members panel (list, change role, remove; ≥1-owner guard) + ledger
  create/rename/delete. Makes today's latent multi-user safe and manageable; ships the
  security fix.
- **B — Invites & onboarding.** `invites` table + issue (owner/admin) + redeem (register /
  accept) + the `/invite/{token}` page + admin invite + admin promote/demote. The "bring
  people in" story.
- **Deferred**: SSE live-edit notifications across users on one ledger (follow-ups, Phase 5+).

## Consequences

- The dormant owner/editor/viewer model (ADR-0020) becomes real and enforced at both
  layers; a viewer can no longer write — a latent security gap closes.
- Coffer becomes genuinely multi-user (households) while staying invite-only and
  single-instance. RLS remains the cross-user boundary and is now exercised by more than
  one user — the follow-ups' "RLS is untested (tests bypass it via the service role)"
  note gets addressed by multi-user integration tests that run under `coffer_app`.
- The bootstrap token generalizes into invites; the first-user ceremony is unchanged.
- New surfaces are admin- or owner-gated at the API (the real boundary); the UI gates are
  cosmetic (ADR-0060 pattern).

## Amendment, 2026-10-19 — the RLS backstop is checked whole (FU-086)

D2 made RLS the backstop, and nothing checked that the backstop stood. Migration 017's
`ALTER DEFAULT PRIVILEGES` gave `coffer_app` full rights on every later table, so a table
that ships without RLS is open to every request while the API's checks hide it. Five such
gaps stood, all unreachable through the API and all open at the database:
- `txn_leg_tags` (created after 174) let a viewer write;
- `user_account_group_members` had lost its group-owner check in 072;
- `saved_reports` let any member delete a shared report, since its read rule was its
  `USING`;
- `invites` carried a write policy for editors that nothing used;
- the snapshot tables accepted any grant, and a part exposed every member's private rows.

Migration 254 closes them and changes the rule for every table after it:
- **No default grant.** A table is closed to `coffer_app` until its migration grants
  what its policies serve, and privileges no policy could use were revoked.
- **Service-only where the request path never goes.** `invites` and
  `ledger_snapshot_parts` have no `coffer_app` policy or privilege.
- **Every write policy admits a ledger role, an admin, or the writer's own rows.** 174's
  exclusions for the operation log and schedules rested on "only the service role writes
  them", which was untrue for manual syncs, imports and quote refreshes. They are
  role-gated now.
- **`RlsCatalogTests` holds it, fail-closed, over the migrated catalog.** RLS on every
  table `coffer_app` reaches; grants that follow policies; no TRUNCATE; write policies
  gated as above; `security_invoker` views that are read-only; a declared list of
  `SECURITY DEFINER` functions with pinned search paths; no default ACL. Each exception is
  named with its reason, the four `OpenIddict*` tables among them. `RlsWriteBoundaryTests`
  attacks each of the five gaps directly as `coffer_app`.

## Amendment, 2026-10-19 — D4's last-owner rule cannot be raced (FU-090)

Counting owners, then demoting, in two statements under READ COMMITTED lets two owners
demoting each other at once each count two and leave the ledger with none. The same holds
for the last admin. Role changes, removals, disabling a user and revoking admin now count
and change in one SERIALIZABLE transaction (`SerializableTransaction`), retried on a
serialization failure: Postgres aborts one of the two, and the retry finds the last owner
and refuses. No row lock and no raw SQL. A race test of twenty rounds reaches zero owners
under READ COMMITTED and never under this. Each privilege change is now also an
`admin_audit_events` row, naming the target and never a token: admin granted or revoked,
user disabled or enabled, member role changed or removed, invite issued or revoked. A
no-op is not audited.

## Amendment, 2026-10-19 — a ledger's members, bank and notification targets are its owners' (FU-095)

Two decisions narrow what D1 and D2 gave out.

**Only an owner grants access to a ledger, admins included.** D1 let an admin issue an
invite into any ledger through `POST /api/admin/invites`, and the owners were not told.
An admin could give themselves any ledger that way. Now an admin invite that names a
ledger needs its issuer to own that ledger, like an owner's invite. An instance-only
invite, with no ledger, is still an admin's to send. ADR-0105 D4's check at redemption
applies the same rule. A ledger invite an admin sent before this, to a ledger they do not
own, no longer redeems. The link shows as invalid, and the issuer can revoke it.

**Bank connections and notification targets are the owner's.** D2 gave editors every
ledger write. Of those, three now need an owner:
- connecting or disconnecting a bank;
- mapping or unmapping an account to a bank account, and moving its sync-from date;
- adding or removing a notification target.

A connection holds credentials to the owner's accounts at the bank. A target receives the
ledger's events, and an editor could point them at an address of their own. Editors still
**sync**, and keep everything else the editor role covered:
- schedules, auto-post included;
- undoing imports;
- deleting snapshots;
- repairs.

The routes carry `AsLedgerOwner()`. The settings panels show these controls to owners
only and tell an editor why. That is cosmetic: the API is the boundary.

Migration 255 is the RLS half:
- `ledger_notification_subscribers_write` is owner-only.
- `feed_connections` has an owner-only INSERT and DELETE, and an owner-or-editor UPDATE,
  because a sync records its status on the row.

**An exception to D2: the account mapping is enforced at the API only.** The mapping is
two columns on `accounts`, which editors write. RLS gates rows, not columns, and a sync
also writes `last_simplefin_sync_at`. Nothing outside those two owner-only routes writes
the mapping. An editor who maps an account wrongly does harm of the same kind they could
already do by editing its transactions; the credentials stay out of reach either way.
`OwnerOnlyAccessTests` holds both layers.

*(Amended 2026-11-14, [ADR-0114](0114-benchmarks-and-currency-conversion.md) D13.)* Binding a SimpleFIN account
(`BindFeedMappingAsync`) whose currency differs from the Coffer account's is refused.

## Amendment, 2026-10-27 — a second ledger-access check, for tag merges (ADR-0108)

A tag merge has to repoint every member's saved reports that filter on the merged-away
tag (ADR-0108 D12), and saved-report writes are owner-only under RLS. So the repoint runs
in one narrow `SECURITY DEFINER` function, `saved_reports_repoint_tag` (migration 263),
the one place a write reaches past RLS. It checks the caller's owner or editor grant on
the ledger itself before writing, requires the two tags to be distinct tags of that
ledger, and rewrites only the tag reference inside `saved_reports.spec`; everything else
in the merge stays under RLS. That is a second place that decides ledger write access
beside D2's policies, so it has to follow any change to the write-role predicate.
`RlsCatalogTests` lists it as the only writing definer, which must not be executable by
PUBLIC, and `SavedReportsRepointTagTests` holds the grant check, including a caller with
no owner or editor grant on the ledger, who is refused and changes nothing.

*(Amended 2026-11-25, [ADR-0104](0104-reports-are-a-place-you-go.md) D3.)* There are three
writing definers now. A category merge repoints saved reports' category filters through
`saved_reports_repoint_category` (migration 306), the tag repoint's twin with the same grant
and same-ledger checks; a security merge adds `saved_reports_repoint_security` (migration 308,
[ADR-0118](0118-investment-balance-and-loan-reports.md)), with the same checks; and
`RlsCatalogTests` lists all three. `CategoryMergeSavedReportsTests`
holds its checks as the tag repoint's tests hold theirs.

## Amendment, 2026-11-25 — a removed member's saved reports pass to an owner (ADR-0104)

Only a saved report's owner may write it, so a member removed from a ledger left their
shared reports readable by everyone and writable by no one. Removing a member now hands
their reports over in the removal's own transaction (`saved_reports_hand_over`, migration
306; [ADR-0104](0104-reports-are-a-place-you-go.md) D3, amended the same day): the shared
ones pass to the owner who removed them, or, when an owner removes themselves, to the
ledger's longest-standing other human owner, never the system identity; the private ones and
the member's pins on the ledger are deleted. The function is not a definer: the removal runs
on the service role, which owns it and bypasses RLS, and no role a request runs as may
execute it. It refuses while the member still holds a grant, so it cannot move a current
member's reports, and a removal whose hand-over fails leaves the member in place. A ledger
snapshot carries the reports and pins but not the grants, so restoring one taken before a
removal brings the member's reports and pins back under no grant; the restore's fix-up hands
them over again, to the ledger's longest-standing human owner
([ADR-0037](0037-snapshots-and-backups.md), amended the same day).

The Members tab says what a removal does to the member's reports before it is done. Removing
someone else, its confirmation adds to "They lose access to this ledger. You can invite them
back later." the sentence "Their shared reports pass to you, renamed where you already have a
report of that name, and their private reports and their pins are deleted." Removing oneself
is the next amendment.

## Amendment, 2026-11-25 — removing oneself (settled by Claude)

An owner may remove themselves while another human owner remains (D4). The Members tab tells
them what that does in the second person: "Remove yourself from this ledger?", then "You lose
access to this ledger. Another owner can invite you back later. Your shared reports pass to
the ledger’s longest-standing other owner, renamed where that owner already has a report of
that name, and your private reports and your pins are deleted." Once the removal succeeds,
the app leaves the ledger the way it leaves a deleted one (`useLeaveLedger`): it takes the
ledger off the ledger list it holds, so nothing offers it at any moment, and lands on Manage
ledgers. Nothing on screen reads the ledger on the way out, so the app sends no read of it,
which the server would refuse. Once the list shows, the app clears its cache and mounts the
signed-in shell afresh (`ShellRemount`), so nothing of the ledger is kept (going Back to one
of its pages asks the server, which refuses, and draws nothing of it) and the rail and the
list read anew what the ledger fed: the list, and which ledger needs attention, so no dot
stays lit for a ledger the reader can no longer open. The sidebar uses the last ledger viewed
only while the list still offers it, so it moves to a ledger the reader can still open
([ADR-0090](0090-ledger-management-entry.md), amended the same day).

## Amendment, 2026-11-06 — renaming a bank connection is the owner's (ADR-0006)

ADR-0006's 2026-11-06 amendment adds a rename of a bank connection. It is a fourth thing
only an owner does, beside the three of the 2026-10-19 amendment: it sits with
disconnecting, so the route carries `AsLedgerOwner()` and the settings panel draws its
pencil only where it draws Disconnect. Like the account mapping, it is enforced at the API
only: the name is a column of `feed_connections`, whose UPDATE policy lets editors write
the row because a sync records its status there. `OwnerOnlyAccessTests` and
`FeedConnectionRenameTests` hold it.
