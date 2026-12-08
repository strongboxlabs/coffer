# 0081 — MCP write control-plane (making writes safe to enable)

* Status: Accepted (amended 2026-11-25 with [ADR-0063](0063-mcp-server.md): a refused write reaches the client as its message, audited `error` with the text and logged at Warning; the ledger refusal reads the same for a viewer and a caller with no grant)
* Date: 2026-07-20
* Amends: [0068](0068-mcp-write-surface.md) (D4 — see D6 below)
* Relates to: [0063](0063-mcp-server.md) (MCP server, §D7 audit), [0068](0068-mcp-write-surface.md) (write surface + the `mcp.writes_enabled` gate)

## Context

The MCP write surface (ADR-0068) ships off by default behind `mcp.writes_enabled`.
Before it can be responsibly turned on, the control-plane around it needs real
access control. The load-bearing gap: **token scopes are decorative** — every MCP
token is minted `coffer.read`, the `"scope"` claim is written but never read, and the
write tools carry no authorization check — so the moment the global switch flips on,
*any* authenticated token can call *every* write tool. Secondary gaps: the gate is
read only at startup (off needs a restart); there is no per-call audit; anonymous
Dynamic Client Registration (`/oauth/register`) is unrate-limited; and OpenIddict
DCR clients can't be listed / revoked / pruned without direct DB access (and the
50-client cap is a hard block).

Everything here **strengthens** authentication, logging, and access control. Writes
remain **off by default**; this makes them *safe to enable*, it does not enable them.

## Decisions

### D1 — Real `coffer.write` scope + per-tool enforcement
Add a `coffer.write` scope. The MCP write tools require it; a token without it is
rejected with a clear error (not a silent no-op). Read remains the default; a token
carries `coffer.write` only via an **explicit opt-in**: the manual-bearer mint
(`McpTokensEndpoints`) takes a `Writable` flag, and an OAuth client requests the scope
at authorize with the user consenting. The gate on *actual* writes is the kill-switch
(D2) + `McpWriteGuard`, not the OAuth scope permission. A `coffer.read` token can never
write — a real check (`McpWriteGuard`, both auth paths), not the absence of the tool.
(The OAuth scope is NOT gated per-client — see the 0.30.1 revision below.)

### D2 — Hot kill-switch
The `writes_enabled` gate moves from startup-registration to a **per-request** check:
the write tools are always registered, but each rejects when writes are disabled,
reading a runtime flag the admin toggle updates immediately. Turning writes off in
Settings takes effect at once — no restart. (The master `mcp.enabled` switch may keep
its restart semantics.)

### D3 — Per-call write audit
A new `mcp_tool_invocations` table (the `mcp_access_tokens` pattern — service-role
writes + own-user RLS as defence-in-depth): user, tool name, bounded/serialized args,
outcome (a `status` lifecycle field + a bounded result summary; ADR-0086), a best-effort `ledger_id` lift, and a
timestamp. Recorded by `McpAuditRecorder` from a single **CallTool request filter**
(the SDK's `WithRequestFilters` → `AddCallToolFilter` pipeline) that wraps every tool
call and records the WRITE ones — matched by `McpWriteTools.ToolNames`, so a new write
tool is audited automatically. Reads are not recorded (high volume, low audit value).
The recorder's logic (arg summarization/bounding, ledgerId lift, scope) is unit-tested;
that the SDK routes registered-tool calls through the filter is validated end-to-end on
dev with a real MCP client — the project's MCP test convention (see McpEndpointTests),
since there is no in-process pipeline harness. Admin-viewable (D5 surfaces it). Satisfies
ADR-0063 §D7 / ADR-0068 D6.

### D4 — Rate-limit anonymous DCR
A per-IP fixed-window rate-limit policy on `/oauth/register` (the recovery-login
limiter is the template). The 50-client cap stays as a separate ceiling.

### D5 — OAuth/DCR client management
Admin endpoints (`/api/admin/mcp/*`, RequireAdmin) + a Settings surface to **list /
revoke / prune** OpenIddict applications (revoke deletes the app plus its
authorizations + tokens; prune removes clients with no authorizations, recovering the
50-cap) + the **D3 audit log** (view + clear). So a rogue or stale DCR client can be
seen and killed without DB access. (No per-client write grant — see the 0.30.1
revision below.) (Npgsql has no MARS, so each endpoint materializes an OpenIddict
enumeration before issuing nested store commands.)

### D6 — `set_transaction_tags` is BULK (amends ADR-0068 D4)
ADR-0068 D4 mandated "one entity per call, no batch." Tags are the deliberate
exception: `set_transaction_tags` accepts **multiple transactions** in one call.
Rationale — tag assignment is an idempotent replace-set on a junction table (low
blast radius, no cascade), and bulk tagging is the natural LLM use ("tag these as
X"). The riskier structural writes (category/security/transfer mutations) keep
one-entity-per-call. Backed by a new public `TransactionsRepository`
tag-assignment method extracted from the existing private replace-set logic (with a
header-in-ledger guard), run under RLS like the other write tools (ADR-0068 D5).

*Amended 2026-10-27 (ADR-0108 D17): tags are written from a side.* Each side of a
transaction carries its own tags, so the tool gains a REQUIRED `accountId`, the register
the tags are written from; a breaking change for any caller. The set lands on that
account's own leg of a one-posting transaction (the brokerage leg of a one-posting
event), and on the header of a split or a multi-posting event. Writes go through the
write primitive, so the stored presentation is recomputed in the same transaction. The
bulk call still fails whole: if any target is outside the ledger, not on that account,
or read-only in that account's register, nothing is tagged. `dryRun` reports, per
transaction, where the set would land (`side` or `transaction`) or why it would not.

## Consequences

- MCP writes become safe to enable: read tokens can't write, off is immediate, every
  write is audited, DCR is bounded + its clients manageable.
- One PR (control-plane spans backend security + a settings UI + a schema + the tag
  tool); dev-validated before merge. Writes stay off by default.
- ADR-0068 D4's no-batch rule now reads "one entity per call, **except tags** (D6)."

## Revision — write gating is the kill-switch, not per-client (0.30.1)

D1/D5 originally gated OAuth write **per-client** (DCR clients read-only; an admin
grants `coffer.write` per client via D5). `mcp-remote` requests **every** advertised
scope, so with `coffer.write` advertised (0.30.0) a read-only DCR client requesting it
is rejected by OpenIddict (ID2051) — breaking the *entire* connection, not just writes.

Reconciled in **0.30.1**: `IgnoreScopePermissions()` lets any client request
`coffer.write` without a per-client rejection, so the connection succeeds; the **sole
write gate is the runtime kill-switch (D2) + `McpWriteGuard`** — the token must carry
`coffer.write` (opted in via the OAuth request+consent, or the mint `Writable` flag)
AND writes must be enabled deployment-wide. The per-client write-grant endpoint +
Settings toggle were removed. `coffer.read`-only tokens still can't write, and writes
stay off by default — the opt-in is now consent/`Writable`, not an admin per-client
grant. The rule: an advertised scope is one every client will request — don't advertise
what only some clients may use.

Follow-up in **0.30.2**: the OAuth consent screen (`ConsentPage`) now derives its copy
from the granted scope instead of hardcoding "read-only". When the token carries
`coffer.write` it says so plainly (full read+write access), with the caveat that writes
are subject to the global admin switch (off by default); a `coffer.read`-only token
still shows the read-only copy. This closes the gap where the screen claimed "no
changes" while handing out the write scope — consent is now accurate to what is
granted, and the kill-switch remains the runtime gate on whether writes execute.

## Amendment, 2026-10-19 — the ledger check fails closed (FU-093)

The per-ledger write check (`McpLedgerWriteAuthFilter`) passed any write call whose
`ledgerId` argument was missing, misnamed or not a GUID, and left it to RLS. It now
refuses such a call, and refuses when no authorizer is available to answer. Every write
tool must take a `Guid ledgerId`. `McpWriteGuardTests` picks the write tools by their
`McpServerTool` attribute: picking them by return type misses the two bulk recategorize
tools. It checks that set against `ToolNames` and holds each tool to the `ledgerId`
parameter. The settings panel now says, beside the writes switch, that payee and memo text
from the bank reaches the AI. That switch is what stops a crafted payee from changing data.

## Amendment, 2026-11-25 — a refused write says why (ADR-0063)

D1's clear error did not reach the client. `McpWriteGuard` and `McpLedgerWriteAuthFilter`
threw plain exceptions, which the MCP SDK passes on only as "An error occurred invoking" the
tool, so a model could not tell writes switched off from a read-only token or a ledger it may
not write. Each of their refusals is now an `McpRefusalException`, whose message the client
reads ([ADR-0063](0063-mcp-server.md), amended the same day): writes switched off (D2) and a
read-only token (D1), from the guard; a write with no readable `ledgerId` and a caller who
cannot write to the ledger, from the per-ledger check (failing closed since the 2026-10-19
amendment). The access refusal reads "You cannot write to this ledger: writing needs editor
or owner access to it." for a viewer and for a caller with no grant on the ledger alike, so
it never says whether the ledger exists; it named a viewer for both. Nothing is refused
less: each check runs where it ran, before the tool touches anything. A refused write's D3
audit row is finalized `error` with the refusal's text, as every refusal's is, and the
refusal is logged at Warning rather than as a fault. No authorizer to ask is a fault of the host, not of the call: it is still
refused, with the SDK's generic error, and logged as an error. `McpRefusalTextTests` holds each
text on the wire through `/mcp`, with the write left undone, the audit row and the log level;
`McpWriteGuardTests` holds the exception each refusal throws.
