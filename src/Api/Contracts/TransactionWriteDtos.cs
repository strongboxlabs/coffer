using System.Text.Json.Serialization;

namespace Coffer.Api.Contracts;

/// <summary>
/// Request body for
/// <c>PUT /api/ledgers/{ledgerId}/transactions/{headerId}/recon-status</c>.
/// Reconciliation is per-account (ADR-0082), so the body carries the
/// <see cref="AccountId"/> whose register is toggling the state — the status
/// is set on that account's leg of the transaction, not the header.
/// </summary>
public sealed class SetReconStatusRequest
{
    /// <summary>
    /// Must be one of <c>uncleared</c>, <c>reconciling</c>,
    /// <c>cleared</c>. Anything else returns
    /// <c>transaction-recon-status-invalid</c>.
    /// </summary>
    public string Status { get; init; } = string.Empty;

    /// <summary>
    /// The account whose reconciliation state is being set (ADR-0082). The
    /// register supplies the account it's showing; the status applies to that
    /// account's leg(s) of the transaction.
    /// </summary>
    public Guid AccountId { get; init; }
}

/// <summary>
/// Response body for the delete endpoint. The caller surfaces a
/// different confirmation toast depending on whether the row was
/// physically removed or hidden — see the API endpoint docs for the
/// policy.
/// </summary>
/// <param name="Kind">Either <c>"hard-deleted"</c> (header gone +
/// cascades) or <c>"soft-hidden"</c> (is_hidden=true; row preserved
/// for re-source idempotency).</param>
public sealed record DeleteTransactionResponse(string Kind);

/// <summary>
/// One row of <c>GET /api/ledgers/{ledgerId}/payees</c>. Built by
/// aggregating <c>txn_headers.payee</c>, which since migration 230 IS what
/// the user last typed — the feed's original moved to
/// <c>txn_header_originals</c> and the COALESCE went away with it.
/// </summary>
/// <param name="Name">The header's payee text.</param>
/// <param name="Count">Number of headers in this ledger that resolve
/// to this payee. Drives the primary sort.</param>
/// <param name="LastUsedAt">Most recent <c>posted_at</c> among the
/// headers with this payee. Drives the tiebreaker sort.</param>
public sealed record PayeeSuggestion(
    string Name,
    int Count,
    DateTime LastUsedAt);

/// <summary>
/// One posting in a transaction's create or edit shape (ADR-0025).
/// A transaction is a list of these — single-row when N=1, split
/// when N>1. Sign convention matches the register's signed Amount
/// column: <see cref="Amount"/> is on the source-side leg (the
/// account being viewed). The counterparty leg's amount is
/// <c>-Amount</c>, so the posting sums to zero (ADR-0019), except on a
/// posting between two real accounts in different currencies, whose
/// counterparty leg is <see cref="CounterpartyAmount"/> in its own
/// account's currency (ADR-0114 D13).
/// </summary>
public sealed class TransactionPosting
{
    /// <summary>
    /// PATCH only: the existing source-side leg id this posting
    /// preserves. When the value matches an existing leg on the
    /// header, that posting is kept (counterparty and amount updated
    /// as supplied). When <c>null</c>, a new posting is created. An id
    /// that matches no source-side leg of the header, or that two
    /// postings share, is refused with 422 and nothing is written.
    /// On <c>POST</c> this is always ignored. A bank reminder edit
    /// reads it the same way for the template's lines
    /// (<see cref="EditReminderRequest.Postings"/>), with one
    /// difference: each reminder save rebuilds the template's legs
    /// with new ids, so an id read before a save is refused after it.
    /// </summary>
    public Guid? LegId { get; init; }
    /// <summary>
    /// The "other side" of this posting — a category for income
    /// / expense, or another asset/liability account for
    /// transfers. Must live in the same ledger and differ from
    /// <c>sourceAccountId</c>.
    /// </summary>
    public Guid CounterpartyAccountId { get; init; }
    /// <summary>
    /// Signed amount on the source-side leg, in the source account's currency (a
    /// category's leg in the real side's). Negative = outflow. Checked at that
    /// currency's places (ADR-0114 D15): a typed figure with more is refused with
    /// <c>amount-places-exceed-currency</c>, and one resent equal to its stored leg passes.
    /// </summary>
    public decimal Amount { get; init; }

    /// <summary>
    /// The counterparty leg's own amount, signed, in the counterparty account's currency,
    /// on a posting between two real accounts in different currencies (ADR-0114 D13). It
    /// is required there, nonzero and opposite in sign to <see cref="Amount"/>
    /// (<c>transaction-posting-counterparty-amount-required</c>,
    /// <c>transaction-posting-two-amounts-nonzero</c>,
    /// <c>transaction-posting-two-amounts-sign</c>), and checked at the counterparty's
    /// places. Like the places rule, the nonzero and sign rules check only a pair the
    /// write changes: a pair resent equal to its two stored legs, on the same accounts,
    /// passes them, so a mirrored zero pair a move or a currency edit left across
    /// currencies can still be edited. On a posting with a category, or between accounts
    /// in one currency, it is dropped: that leg is <c>-Amount</c>.
    /// </summary>
    public decimal? CounterpartyAmount { get; init; }

    // A posting carries shape only. Its memo and tags are a line's notes, sent in the
    // body's `notes.lines` by index, so a client that echoes back the postings it read
    // cannot strip or overwrite them by omission.
}

/// <summary>
/// Request body for
/// <c>POST /api/ledgers/{ledgerId}/transactions</c> — create a
/// manual transaction with one or more postings (ADR-0025).
///
/// <c>postings.Count == 1</c> creates a single-row transaction;
/// <c>postings.Count &gt; 1</c> creates a multi-split. There is no
/// separate "create split" endpoint — the schema treats them
/// identically and so does this surface.
/// </summary>
public sealed class CreateTransactionRequest
{
    public DateTime PostedAt { get; init; }
    public string? Payee { get; init; }
    /// <summary>
    /// Optional check number — short free-text matching what MD writes
    /// to <c>txn.chk</c>. Persisted on the new header.
    /// </summary>
    public string? CheckNumber { get; init; }
    /// <summary>
    /// The tax date as entered (ADR-0116). Null or omitted means not entered and
    /// is stored as NULL; the implied tax date is then the posted date, derived
    /// and never stored. Any value, one on the posted day included, counts as
    /// entered and is stored as sent.
    /// </summary>
    public DateTime? TransactedAt { get; init; }
    /// <summary>
    /// The register's account — every posting's source-side leg
    /// goes here. All postings share this single source account
    /// (mirroring how a many-split paycheck in MD has every posting
    /// touching one bank account on the source side).
    /// </summary>
    public Guid SourceAccountId { get; init; }
    /// <summary>
    /// One or more postings. Each <c>(source, counterparty)</c> pair
    /// sums to zero, except a pair between real accounts in different
    /// currencies, which sums to zero within neither and carries both
    /// amounts (ADR-0114 D13). The total of the transaction is whatever
    /// the source-side amounts sum to.
    /// </summary>
    public IReadOnlyList<TransactionPosting> Postings { get; init; }
        = Array.Empty<TransactionPosting>();

    /// <summary>
    /// The memo and tags, written from <see cref="TransactionNotesRequest.Side"/>,
    /// which must be <see cref="SourceAccountId"/>. On one posting they are that side's
    /// own; on several, the whole transaction's, with per-line notes in
    /// <c>lines</c>. Omitted: a transaction with no notes.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public TransactionNotesRequest? Notes { get; init; }
}

/// <summary>
/// The postings sub-shape of <see cref="PatchTransactionRequest"/>.
/// When present, replaces the header's postings list wholesale —
/// existing legs whose <see cref="TransactionPosting.LegId"/> is
/// referenced by an item are preserved (with the supplied
/// fields applied); existing legs not referenced are deleted;
/// items without <c>legId</c> become new postings. Order in
/// <see cref="Items"/> determines the new <c>posting_index</c>.
/// </summary>
public sealed class PatchTransactionPostings
{
    /// <summary>
    /// The register's account. Must match every existing
    /// source-side leg's account (the SPA can't move a
    /// transaction across accounts via this endpoint — that's a
    /// distinct operation that doesn't exist yet).
    /// </summary>
    public Guid SourceAccountId { get; init; }
    public IReadOnlyList<TransactionPosting> Items { get; init; }
        = Array.Empty<TransactionPosting>();
}

/// <summary>
/// Request body for
/// <c>PATCH /api/ledgers/{ledgerId}/transactions/{headerId}</c>.
///
/// Header fields (optional) + an optional <see cref="Postings"/>
/// reshape (ADR-0025). When <c>postings</c> is supplied the server
/// reconciles the existing legs to match the requested list —
/// covering single ↔ split conversion, posting add / remove,
/// reorder, and amount / counterparty / memo edits inside one
/// atomic Postgres transaction. When <c>postings</c> is omitted
/// the postings are untouched and only header fields update.
/// </summary>
public sealed class PatchTransactionRequest
{
    // ------------------------------------------------------------------
    // Header fields: PRESENCE decides, not nullness (migration 230).
    //
    // "null = leave this column alone" would make a CLEARED field
    // unreachable: the editor sends null for an emptied payee and the server
    // would read it as "no change", so the old text comes straight back and a
    // payee, memo or check number on a bank row cannot be cleared.
    //
    // System.Text.Json calls a property's setter only when the JSON carries
    // the key, so the setter itself is the presence signal — an omitted key
    // leaves the flag false, an explicit `"payee": null` sets it true with a
    // null value and CLEARS the column. That distinction is the whole point;
    // a plain nullable property cannot express it.
    //
    // This is also why the flags are set rather than derived: every existing
    // caller that names one field keeps working unchanged, and no caller has
    // to send a whole header block to edit one column.
    // ------------------------------------------------------------------
    // WhenWritingNull on each of the four: the server only ever DESERIALIZES
    // this type, but tests and any .NET client serialize it, and
    // System.Text.Json writes nulls by default — so `new
    // PatchTransactionRequest { Payee = "x" }` would go over the wire with three
    // explicit nulls and clear the other fields. The condition affects writing
    // only, so it cannot weaken the presence detection on the read side. The
    // cost is that a serialized DTO can no longer SAY "clear this"; a caller
    // that means it writes the JSON (see the tests' PatchJson helper).
    //
    // The memo is not a header field: it is a side's, or the whole transaction's,
    // and travels in Notes.
    private readonly string? _payee;
    private readonly string? _checkNumber;
    private readonly DateTime? _postedAt;
    private readonly DateTime? _transactedAt;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Payee
    {
        get => _payee;
        init { _payee = value; HasPayee = true; }
    }
    /// <summary>
    /// Check number. Since migration 230 this lands on
    /// <c>txn_headers.check_number</c> like every other header edit, with the
    /// feed's value captured to <c>txn_header_originals</c> on the first edit.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CheckNumber
    {
        get => _checkNumber;
        init { _checkNumber = value; HasCheckNumber = true; }
    }
    /// <summary>
    /// Bank-side posted date (the register's primary date column). The column
    /// is NOT NULL, so unlike the other header fields an explicit null here is
    /// rejected (<c>transaction-date-null</c>, 422) rather than silently
    /// ignored — a no-op is the failure mode this whole change exists to
    /// remove.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTime? PostedAt
    {
        get => _postedAt;
        init { _postedAt = value; HasPostedAt = true; }
    }
    /// <summary>
    /// The tax date as entered (ADR-0116; NULL = not entered, nullable since
    /// migration 305). An omitted key leaves it alone. An explicit
    /// <c>"transactedAt": null</c> CLEARS an entered value, so the implied tax
    /// date falls back to <c>posted_at</c>; on a row with none it is a no-op. A
    /// value is stored as entered, one on the posted day included; a value on
    /// the stored tax date's own day keeps the stored timestamp
    /// (<c>HeaderDates</c>). Because of WhenWritingNull, a serialized DTO
    /// cannot say "clear"; a caller that means it writes the JSON.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTime? TransactedAt
    {
        get => _transactedAt;
        init { _transactedAt = value; HasTransactedAt = true; }
    }

    /// <summary>True when the request CARRIED <c>payee</c>, whatever its value.</summary>
    [JsonIgnore] public bool HasPayee { get; private init; }
    /// <inheritdoc cref="HasPayee"/>
    [JsonIgnore] public bool HasCheckNumber { get; private init; }
    /// <inheritdoc cref="HasPayee"/>
    [JsonIgnore] public bool HasPostedAt { get; private init; }
    /// <inheritdoc cref="HasPayee"/>
    [JsonIgnore] public bool HasTransactedAt { get; private init; }
    /// <summary>
    /// When supplied, replaces the postings list wholesale per the
    /// reconcile rules in <see cref="PatchTransactionPostings"/>.
    /// When <c>null</c> / omitted, the postings list is untouched.
    /// </summary>
    public PatchTransactionPostings? Postings { get; init; }

    /// <summary>
    /// The edit version (ADR-0125) of the transaction as the client read it
    /// (<c>RegisterRowDto.Version</c>). Required by the HTTP route
    /// (<c>transaction-version-required</c>). Not the stored version, the write is refused with a 409
    /// <c>transaction-version-conflict</c>, nothing written. Not a field edit: it names no
    /// new state of the row.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? Version { get; init; }

    /// <summary>
    /// Slice 2c.6a: when <c>true</c>, also clears
    /// <c>needs_review</c> on this header inside the same Postgres
    /// transaction. Lets the SPA collapse the "edit + approve a
    /// bank-feed row" flow into one round-trip. Idempotent when
    /// the row is already approved.
    /// </summary>
    public bool? Approve { get; init; }

    /// <summary>
    /// The memo and tags, written from <see cref="TransactionNotesRequest.Side"/>
    /// (which must be <see cref="PatchTransactionPostings.SourceAccountId"/> when
    /// postings are sent): that side's own on a one-posting result, the whole
    /// transaction's on a multi-posting one, with per-line notes in <c>lines</c>.
    /// Each field follows the presence rule: omitted leaves it, null or empty clears it.
    /// Omitted entirely: no note changes, and a reshape is made from the postings'
    /// source account.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public TransactionNotesRequest? Notes { get; init; }

    /// <summary>
    /// Fold this PATCH's target into the header named here. Direction is
    /// INVERTED (post "merge-direction-invert"): the URL <c>headerId</c> (this
    /// PATCH's target) is the LOSER — the server stamps
    /// <c>is_merged_into = &lt;this MergeFromHeaderId&gt;</c> on it — and
    /// <c>MergeFromHeaderId</c> is the surviving WINNER (marked
    /// <c>is_merge_winner=true</c>, adopting the loser's posted date). The user
    /// picked the canonical row in the candidates panel; the fresh needs_review
    /// editor row vanishes from the register (its <c>external_id</c> is kept so
    /// future syncs dedup against it). Only the merge route sets it, on a
    /// request carrying nothing else; no postings — the loser is tombstoned,
    /// not reshaped.
    ///
    /// <para>Validation (all → 422 <c>merge-source-invalid</c>): the editor row
    /// must still be a fresh <c>needs_review</c>, un-merged, visible row; the
    /// candidate must exist in the same ledger and be settled
    /// (<c>!needs_review</c>), un-merged, visible (a prior merge WINNER is
    /// allowed — one-hop collapse), and not a reminder's template; and the two
    /// must differ. Origin is NOT
    /// constrained — a candidate may be manual, bank-fed, or imported.</para>
    /// </summary>
    /// <remarks>
    /// <para><b>Not settable from the wire.</b> Merging is a COMMAND and has its
    /// own route; this property survives only so that route can reuse the one
    /// repository method that performs the fold. <c>[JsonIgnore]</c> is what
    /// makes the extraction real rather than advisory — without it the old
    /// merge-by-PATCH shape keeps working, and a second way to do one thing is
    /// a second place for its invariants to drift.</para>
    /// </remarks>
    [JsonIgnore]
    public Guid? MergeFromHeaderId { get; init; }
}

/// <summary>
/// Body of
/// <c>POST /api/ledgers/{ledgerId}/transactions/{headerId}/merge</c> and its
/// investment twin.
/// </summary>
/// <remarks>
/// Direction is INVERTED, and the field is named to say so: the URL's
/// <c>headerId</c> is the LOSER and <see cref="FromHeaderId"/> is the surviving
/// WINNER. The user picked the canonical row in the candidates panel, so that is
/// the row that keeps its identity, its postings and any losers it has already
/// absorbed; the fresh review row is what disappears.
/// </remarks>
public sealed class MergeTransactionRequest
{
    /// <summary>The SURVIVING transaction — see the type's remarks.</summary>
    public Guid FromHeaderId { get; init; }

    /// <summary>The edit version (ADR-0125) of the row at the route, the one folded away, as
    /// the client read it. Required by the HTTP route (<c>transaction-version-required</c>);
    /// the property is nullable so a body without it can be answered rather than misread.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? Version { get; init; }

    /// <summary>The edit version (ADR-0125) of <see cref="FromHeaderId"/>, the survivor, as
    /// the client read it. Required by the HTTP route, like <see cref="Version"/>. Either one stale
    /// refuses the merge with a 409, nothing written; a merge bumps both rows.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? FromVersion { get; init; }
}

// ----------------------------------------------------------------------
// Bulk selection (ADR-0024)
// ----------------------------------------------------------------------

/// <summary>
/// Maximum number of header ids the SPA may carry in
/// <see cref="SelectionRequest.ExcludeIds"/> (in <c>"all"</c> kind) or
/// <see cref="SelectionRequest.HeaderIds"/> (in <c>"explicit"</c> kind).
/// Caps the request payload at ~360 KB worst case and pre-empts the
/// pathological "select all then individually uncheck 50K rows" shape
/// — past this point the SPA should encourage the user to refine the
/// filter instead.
/// </summary>
public static class SelectionLimits
{
    public const int MaxIds = 10_000;
}

/// <summary>
/// Discriminated request shape for the bulk-action endpoints. Carries
/// the user's selection across two distinct modes:
///
/// <list type="bullet">
///   <item><b>"explicit"</b> — the user clicked specific row
///   checkboxes. <see cref="HeaderIds"/> enumerates the chosen header
///   ids; <see cref="StatusFilter"/>, <see cref="SelectedAt"/>, and
///   <see cref="ExcludeIds"/> are ignored.</item>
///   <item><b>"all"</b> — the user clicked the header "select all"
///   checkbox. The selection is <i>everything in the current view
///   filter as of <see cref="SelectedAt"/>, minus <see cref="ExcludeIds"/></i>.
///   <see cref="HeaderIds"/> is ignored.</item>
/// </list>
///
/// The <c>"all"</c> shape captures Gmail-style "all 1247 selected"
/// semantics in one round-trip — the SPA never enumerates ids, the
/// server resolves the predicate. <see cref="SelectedAt"/> pins the
/// predicate to the moment the user clicked select-all, so rows
/// created after that point (manual entry, feed sync) do NOT silently
/// join the selection.
/// </summary>
public sealed class SelectionRequest
{
    /// <summary>Discriminator: <c>"explicit"</c> or <c>"all"</c>. Any other
    /// value returns <c>selection-kind-invalid</c>.</summary>
    public string Kind { get; init; } = string.Empty;

    /// <summary>
    /// Header ids the user explicitly selected (in
    /// <c>kind="explicit"</c> mode). Capped at
    /// <see cref="SelectionLimits.MaxIds"/>. Ignored in <c>"all"</c>
    /// mode.
    /// </summary>
    public IReadOnlyList<Guid> HeaderIds { get; init; } = Array.Empty<Guid>();

    /// <summary>
    /// The edit version (ADR-0125) of each selected header as the client read it, keyed by
    /// header id. In <c>"explicit"</c> mode on a versioned bulk route it must hold an entry for
    /// every id in <see cref="HeaderIds"/> and for no other (<c>bulk-version-required</c>, 422);
    /// when any entry differs from the stored version, the whole batch is refused with a 409
    /// <c>bulk-version-conflict</c> and nothing is written. Select-all (<c>"all"</c>) is exempt:
    /// its rows are resolved by a predicate at apply time, so no version a client could hold
    /// describes them, and a refusal there would make a large selection unusable.
    /// </summary>
    public IReadOnlyDictionary<Guid, long>? HeaderVersions { get; init; }

    /// <summary>
    /// The register's account, required in both modes: a selection is made on
    /// one register (a missing one is <c>account-not-in-ledger</c>). In
    /// <c>"all"</c> mode it scopes the predicate to that account's rows. In
    /// <c>"explicit"</c> mode the bulk-apply query ignores it (it acts on
    /// <see cref="HeaderIds"/>), but the summary still uses it to compute the
    /// account-scoped Σ shown in the footer.
    /// </summary>
    public Guid? AccountId { get; init; }

    /// <summary>
    /// Status filter for <c>"all"</c> mode — one of <c>"all"</c>,
    /// <c>"cleared"</c>, <c>"uncleared"</c>, <c>"scheduled"</c>,
    /// <c>"reconciling"</c>, <c>"needs_review"</c>, <c>"hidden"</c>.
    /// The recon-status views and <c>"scheduled"</c> are the register's own
    /// rule, evaluated by its own filter (<c>RegisterQuery.Filtered</c>):
    /// scheduled is a posted date after <see cref="Today"/>; the recon views
    /// exclude scheduled and pending rows.
    /// <c>"needs_review"</c> matches the bank-feed review flag
    /// (<c>needs_review</c>, migration 037) — a separate dimension from
    /// the recon status, mirroring the register's "Needs review" tab.
    /// </summary>
    public string StatusFilter { get; init; } = "all";

    /// <summary>
    /// Selection-time anchor for <c>"all"</c> mode. The predicate
    /// only includes rows whose <c>created_at &lt;= SelectedAt</c>
    /// — newly inserted rows after this moment are excluded. The
    /// SPA captures this when the user clicks the select-all
    /// checkbox.
    /// </summary>
    public DateTime SelectedAt { get; init; }

    /// <summary>
    /// The user's local calendar date in <c>"all"</c> mode, captured with
    /// <see cref="SelectedAt"/>. The register decides "scheduled" by it, so the
    /// selection must too: an instant would disagree near midnight. Optional for
    /// API callers; absent, the server's UTC date is used, as the register's
    /// counts do.
    /// </summary>
    public DateOnly? Today { get; init; }

    /// <summary>
    /// Header ids the user individually unchecked while in
    /// <c>"all"</c> mode. Capped at <see cref="SelectionLimits.MaxIds"/>.
    /// Ignored in <c>"explicit"</c> mode.
    /// </summary>
    public IReadOnlyList<Guid> ExcludeIds { get; init; } = Array.Empty<Guid>();

    // Structured / search filter (mig 164) for <c>"all"</c> mode — mirrors the
    // register's active filter so a select-all covers exactly what the register
    // shows (not the whole account). Ignored in <c>"explicit"</c> mode (those
    // ids already ARE what the user checked). Status is carried by
    // <see cref="StatusFilter"/>; these are the non-status dimensions.
    public string? Search { get; init; }
    public DateOnly? DateFrom { get; init; }
    public DateOnly? DateTo { get; init; }
    public decimal? AmountMin { get; init; }
    public decimal? AmountMax { get; init; }
    // Each is a list: within one dimension the values are OR'd, the dimensions AND'd;
    // null or empty = no filter on that dimension.
    public IReadOnlyList<Guid>? SecurityIds { get; init; }
    public IReadOnlyList<string>? Tags { get; init; }
    public IReadOnlyList<Guid>? CategoryIds { get; init; }

    /// <summary>
    /// The register was widened to the category's DESCENDANTS (mig 226), so the
    /// selection must be too.
    /// </summary>
    /// <remarks>
    /// This is the fourth consumer of the shared register filter (ADR-0076),
    /// and the one that must not drift: the other three only DISPLAY. A
    /// select-all that ignored this would show the reader every row from a
    /// category's sub-categories and then hand a bulk delete a different,
    /// nearly-empty set — the parent's own postings, of which a rollup parent
    /// has none. In <c>"explicit"</c> mode it is the scope the read-only refusal
    /// (<c>selection-includes-read-only</c>) judges the rows in.
    /// </remarks>
    public bool IncludeSubcategories { get; init; }
}

/// <summary>
/// Response body for
/// <c>POST /api/ledgers/{ledgerId}/transactions/selection-summary</c>.
/// Drives the bulk-action footer's "N selected · M read-only · Σ $X.XX" readout in
/// both selection modes — server is the source of truth so the SPA
/// doesn't need to keep parallel state and stays correct even when
/// some selected rows have been evicted from the windowed register.
/// </summary>
/// <param name="Count">Number of headers a bulk change acts on: a select-all's
/// editable rows, or every row an explicit selection names. The delete and move
/// confirmations state it.</param>
/// <param name="TotalCount">Number of headers the selection covers, read-only rows
/// included — the footer's "N selected".</param>
/// <param name="ReadOnlyCount">How many of <paramref name="TotalCount"/> the
/// register shows read-only — the footer's "· M read-only".</param>
/// <param name="SumOnAccount">Signed sum of the selected rows' own legs in the
/// register's scope, over every row <paramref name="TotalCount"/> counts, read-only
/// rows included, in both selection modes, in <paramref name="CurrencyCode"/>. On a
/// real account's register it is the native sum. A category's legs are each in the
/// currency of the real account on the other side of their posting, so on a category's
/// register whose selected legs are in more than one currency each leg converts at its
/// transaction's date into the ledger's reporting currency and the sum is rounded once,
/// as the register's Balance converts (ADR-0114 D7). Null when one of those rates is
/// missing, with <paramref name="RateUnavailable"/> naming each (ADR-0114 D9).</param>
/// <param name="CurrencyCode">The currency <paramref name="SumOnAccount"/> is in: the
/// account's own on a real account's register; on a category's, the one currency its
/// selected legs are in, or the reporting currency when they are in several.</param>
/// <param name="RateUnavailable">Every missing rate the sum needed; absent from the
/// JSON when nothing is missing.</param>
public sealed record SelectionSummary(
    int Count,
    int TotalCount,
    int ReadOnlyCount,
    decimal? SumOnAccount,
    string CurrencyCode,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>
/// Request body for
/// <c>POST /api/ledgers/{ledgerId}/transactions/bulk-recon-status</c>.
/// Applies <see cref="Status"/> to every header resolved by
/// <see cref="Selection"/> inside a single Postgres transaction.
/// </summary>
public sealed class BulkReconStatusRequest
{
    public SelectionRequest Selection { get; init; } = new();

    /// <summary>One of <c>uncleared</c>, <c>reconciling</c>,
    /// <c>cleared</c>. Same validation as the single-row endpoint.</summary>
    public string Status { get; init; } = string.Empty;

    /// <summary>
    /// The account whose reconciliation state is being set (ADR-0082). Recon
    /// is per-account, so the status applies to each selected transaction's
    /// leg on this account — required for both explicit and all-mode
    /// selections (the register supplies the account it's showing).
    /// </summary>
    public Guid AccountId { get; init; }
}

/// <summary>
/// Response body for
/// <c>POST /api/ledgers/{ledgerId}/transactions/bulk-recon-status</c>.
/// Returns the count actually updated — equal to the predicate's
/// resolved count unless rows changed concurrently. Useful for the
/// SPA's "updated N rows" toast.
/// </summary>
public sealed record BulkReconStatusResponse(int Updated);

/// <summary>
/// Request body for
/// <c>POST /api/ledgers/{ledgerId}/transactions/bulk-delete</c>.
/// Resolves <see cref="Selection"/>, then applies the per-row
/// hard-delete-vs-soft-hide policy (manual entries with
/// <c>external_id IS NULL</c> are hard-deleted; everything else is
/// soft-hidden so re-source / re-sync doesn't resurrect them).
/// Both branches run in one Postgres transaction.
/// </summary>
public sealed class BulkDeleteRequest
{
    public SelectionRequest Selection { get; init; } = new();
}

/// <summary>
/// Response body for
/// <c>POST /api/ledgers/{ledgerId}/transactions/bulk-delete</c>.
/// </summary>
/// <param name="HardDeleted">Headers physically removed (manual
/// entries).</param>
/// <param name="SoftHidden">Headers flagged <c>is_hidden=true</c>
/// (feed / import rows).</param>
public sealed record BulkDeleteResponse(int HardDeleted, int SoftHidden);

/// <summary>
/// Request body for <c>POST /api/ledgers/{ledgerId}/transactions/bulk-unhide</c>
/// (ADR-0072 D2). The selection is an explicit list of ids (a restore of one row
/// is a selection of one) or a select-all over its view, usually the Hidden view.
/// Only the selected rows that are soft-hidden are restored; a visible, unknown or
/// merged-away id is left as it is.
/// </summary>
public sealed class BulkUnhideRequest
{
    public SelectionRequest Selection { get; init; } = new();
}

/// <summary>Response for bulk-unhide: number of headers un-hidden.</summary>
public sealed record BulkUnhideResponse(int Unhidden);

/// <summary>
/// Request body for <c>POST /api/ledgers/{ledgerId}/transactions/bulk-approve</c>
/// (FU-030). The selection is an explicit list of ids or a select-all over its view,
/// usually the Needs review view. Only a selected row that still needs review is
/// approved; an approved, hidden, unknown or merged-away id is left as it is.
/// </summary>
public sealed class BulkApproveRequest
{
    public SelectionRequest Selection { get; init; } = new();
}

/// <summary>Response for bulk-approve: the number of headers approved.</summary>
public sealed record BulkApproveResponse(int Approved);

/// <summary>
/// Request body for <c>POST /api/ledgers/{ledgerId}/transactions/bulk-set-payee</c>
/// (FU-027). The selection is an explicit list of ids or a select-all over its view
/// (ADR-0024). An empty payee clears it, as the editor's does; the field itself must be
/// sent, so a body that names none changes nothing.
/// </summary>
public sealed class BulkSetPayeeRequest
{
    public SelectionRequest Selection { get; init; } = new();

    private readonly string? _payee;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Payee
    {
        get => _payee;
        init { _payee = value; HasPayee = true; }
    }

    /// <summary>True when the body carried <c>payee</c>, null included.</summary>
    [JsonIgnore] public bool HasPayee { get; private init; }
}

/// <summary>
/// Request body for <c>POST /api/ledgers/{ledgerId}/transactions/bulk-set-memo</c>
/// (FU-027). The memo is written on the side of the register the selection's account
/// names; empty clears it. The field itself must be sent.
/// </summary>
public sealed class BulkSetMemoRequest
{
    public SelectionRequest Selection { get; init; } = new();

    private readonly string? _memo;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Memo
    {
        get => _memo;
        init { _memo = value; HasMemo = true; }
    }

    /// <summary>True when the body carried <c>memo</c>, null included.</summary>
    [JsonIgnore] public bool HasMemo { get; private init; }
}

/// <summary>
/// Request body for <c>POST /api/ledgers/{ledgerId}/transactions/bulk-set-date</c>
/// (FU-027): the posted date of every selected bank-shape row. The date column is NOT
/// NULL, so an explicit null is refused (<c>transaction-date-null</c>), as the single
/// edit refuses it.
/// </summary>
public sealed class BulkSetDateRequest
{
    public SelectionRequest Selection { get; init; } = new();

    private readonly DateOnly? _date;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateOnly? Date
    {
        get => _date;
        init { _date = value; HasDate = true; }
    }

    /// <summary>True when the body carried <c>date</c>, null included.</summary>
    [JsonIgnore] public bool HasDate { get; private init; }
}

/// <summary>
/// Request body for <c>POST /api/ledgers/{ledgerId}/transactions/bulk-set-tags</c>
/// (FU-027): the complete tag set each selected row's side gets (a replace-set; an empty
/// list clears it), written from the register the selection's account names.
/// </summary>
public sealed class BulkSetTagsRequest
{
    public SelectionRequest Selection { get; init; } = new();
    public IReadOnlyList<string> Tags { get; init; } = [];
}

/// <summary>
/// Request body for <c>POST /api/ledgers/{ledgerId}/transactions/bulk-set-category</c>
/// (FU-027): the category of every selected single-posting banking row.
/// </summary>
public sealed class BulkSetCategoryRequest
{
    public SelectionRequest Selection { get; init; } = new();
    public Guid CategoryId { get; init; }
}

/// <summary>One reason a select-all left rows out of a bulk edit, with how many.</summary>
public sealed record BulkEditExclusion(string Reason, int Count);

/// <summary>
/// Response for the bulk edits: <see cref="Changed"/> rows written, <see cref="Unchanged"/>
/// rows that already held the value, and, for a select-all, <see cref="Excluded"/> rows
/// that cannot take the edit and were left out, by reason. An explicit selection that names
/// such a row is refused whole instead, so its <see cref="Excluded"/> is 0.
/// </summary>
public sealed record BulkEditResponse(
    int Changed, int Unchanged, int Excluded, IReadOnlyList<BulkEditExclusion> ExcludedBy);

/// <summary>
/// Request body for
/// <c>POST /api/ledgers/{ledgerId}/transactions/bulk-move-account</c>
/// (ADR-0072 D3). The selection is account-scoped — its <c>AccountId</c> is the
/// source account. A move of one transaction is an explicit selection of one.
/// </summary>
public sealed class BulkMoveAccountRequest
{
    public SelectionRequest Selection { get; init; } = new();
    public Guid TargetAccountId { get; init; }
}

/// <summary>Response for bulk-move-account: how many legs moved onto the target. A move
/// relabels: every stored figure is kept and reads in the target's currency
/// (ADR-0114 D13).</summary>
/// <param name="Moved">Legs moved from the source account onto the target: one per
/// transaction unless a transaction has more than one leg on the source. Zero when the
/// selection named nothing movable, such as an id not in the ledger or one merged into
/// another, which the selection ignores rather than refuses.</param>
/// <param name="BecameTwoAmount">How many mirrored pairs the move left across currencies,
/// so each now carries two amounts, equal in magnitude and opposite in sign. Zero when the
/// target is in the source's currency.</param>
public sealed record BulkMoveAccountResponse(int Moved, int BecameTwoAmount = 0);

/// <summary>
/// One similar-payee suggestion (slice 2c.6c — Tier 1 recall). Backs
/// <c>GET /api/ledgers/{ledgerId}/transactions/{headerId}/similar-payees</c>.
///
/// <para>Tier 1 anchors on <i>same online payee within the same
/// provider</i>: the server reads the current bank-feed row's raw
/// <c>txn_headers.payee</c> + <c>provider_key</c> and finds prior
/// approved rows from THE SAME PROVIDER where that exact raw value
/// matches. For each such prior row, the SPA gets back the user's
/// chosen <c>(payee, counterparty)</c> pair — clicking the suggestion
/// in the editor pre-fills both into the form so the user can
/// categorize a recurring bank charge in one click. Manual rows
/// (null provider_key) participate as neither anchor nor candidate.</para>
///
/// <para>The counterparty is whatever sits on the prior row's other
/// leg, relative to the anchor's money-side account: a category on an
/// ordinary expense, a real account when the user settles the charge
/// as a TRANSFER. Both are things the editor's AccountCategoryPicker
/// accepts, so both are recallable.</para>
///
/// <para>Aggregated server-side: grouped by
/// <c>(resolved_payee, counterparty_account_id)</c>, ordered by use
/// count then recency, capped at a small N. Only single-posting
/// prior rows participate — splits are excluded as Tier 1 candidates
/// (their multi-leg structure doesn't fit the one-chip = one-pair
/// shape; a future slice could surface "use prior split structure"
/// separately).</para>
/// </summary>
/// <param name="Payee">The resolved payee text the user chose on
/// prior rows (override.payee falling back to the raw bank
/// payee). What the suggestion offers to populate.</param>
/// <param name="CounterpartyAccountId">The other leg's account id on
/// the prior rows — a <c>category</c> account or, on a transfer, a
/// real one.</param>
/// <param name="UseCount">Number of prior rows where the user
/// chose this <c>(payee, counterparty)</c> pair. Suggestions sort by
/// this descending then by recency.</param>
/// <param name="LastUsedAt">The latest <c>posted_at</c> among the
/// matching prior rows. Tie-breaker.</param>
public sealed record SimilarPayeeDto(
    string Payee,
    Guid CounterpartyAccountId,
    string CounterpartyAccountName,
    int UseCount,
    DateTime LastUsedAt);

/// <summary>
/// One merge-candidate suggestion (slice 2c.6d). Backs
/// <c>GET /api/ledgers/{ledgerId}/transactions/{headerId}/merge-candidates</c>.
///
/// <para>The editor's "Merge candidates" strip renders a chip per
/// candidate. Picking one arms the merge for the next save, which goes
/// through <c>POST /api/ledgers/{ledgerId}/transactions/{headerId}/merge</c>
/// with <c>fromHeaderId = HeaderId</c>: the edited feed row is folded
/// into the candidate (stamped <c>is_merged_into</c>, it leaves the
/// register) and the candidate survives with its own payee, postings and
/// notes, taking the feed row's posted date. Nothing is copied into the
/// editor. The chip shows <see cref="PostedAt"/>, <see cref="Payee"/> and
/// the counterparty account of the one posting in <see cref="Postings"/>,
/// or their count on a split; <see cref="Origin"/> names the row in its
/// tooltip. The response carries nothing else, since nothing else is
/// shown.</para>
///
/// <para>Match rule the server enforced: same ledger, posted
/// within ±7 days of the target, and the candidate's aggregated
/// amount on the target's source account exactly matches the
/// target's source-account amount. Candidate state must be
/// "settled" — <c>needs_review=false</c>, <c>is_merged_into IS
/// NULL</c>, and not hidden. A prior merge winner qualifies (the graph
/// stays one hop), and so does any origin: a manual row, or a feed or
/// imported row already accepted. Pending rows and folded-away rows do
/// not.</para>
/// </summary>
public sealed record MergeCandidateDto(
    Guid HeaderId,
    string? Payee,
    DateTime PostedAt,
    IReadOnlyList<MergeCandidatePostingDto> Postings,
    /// <summary>How the candidate came into the ledger, the value its
    /// register row's <c>origin</c> carries: <c>manual</c>,
    /// <c>online_import</c> or <c>file_import</c>. The chip's tooltip
    /// names the row a merge keeps by it: the person's own entry, or a
    /// row imported earlier.</summary>
    string Origin,
    /// <summary>The candidate's edit version (ADR-0125): the merge's
    /// <c>fromVersion</c>, as the register row carries it.</summary>
    long Version);

/// <summary>
/// One leg of a merge candidate's posting list: the candidate's
/// counterparty side, the account the merge chip names. The merge keeps the
/// candidate's postings as they are; nothing here is copied into the
/// editor.
/// </summary>
public sealed record MergeCandidatePostingDto(
    Guid CounterpartyAccountId,
    string CounterpartyAccountName);

/// <summary>
/// Outcome of undoing one import (mig 221).
/// </summary>
/// <param name="Found">Transactions still carrying this import's stamp.</param>
///
/// <remarks>
/// NO "Edited" COUNT, deliberately — how many of the found rows have a
/// <c>txn_header_originals</c> row, so the confirm dialog could say "N of them
/// have been edited".
///
/// <para>Undo is offered in a modal immediately after the import that created
/// the rows. Nobody has edited them yet, so the warning would answer a question
/// nobody is in a position to have: it is reliably zero, and the one thing that
/// makes it non-zero is a merge stamping the winner's date. Wipe the import out;
/// that is what undo is for.</para>
///
/// <para>It would also make <c>txn_header_originals</c> mean two things at once —
/// "the feed's value before the user changed it", which is its ADR-0100
/// purpose, and "the user edited this in Coffer", which is what the count reads
/// it as. Those diverge because the Moneydance importer seeds the originals it
/// already has (it keeps the bank's string beside the user's cleaned one;
/// ADR-0100, 2026-10-21 amendment), so the count would report every imported
/// row whose feed text differs as edited.</para>
/// </remarks>
/// <param name="Deleted">
/// Rows removed outright. An undo does NOT hide: a hidden row keeps its
/// <c>external_id</c>, the import dedup matches on that and never on <c>is_hidden</c>,
/// so hiding would make the same file un-importable — the re-import would count every
/// row already-known and insert nothing. The file is the backup for a file import,
/// which is a better recovery than a row nothing can bring back.
/// </param>
/// <param name="TooLarge">
/// The import exceeds <see cref="SelectionLimits.MaxIds"/> and was NOT touched. A
/// partial undo would leave a half-removed import that no longer matches its own
/// operation, so it refuses instead.
/// </param>
/// <param name="InKindConverted">
/// An in-kind conversion holds one of the import's rows, and the import was NOT touched:
/// the conversion hid that row, so only undoing the conversion brings it back, and
/// removing the rest would be a partial undo (InKindLinks).
/// </param>
public sealed record UndoImportResult(
    int Found,
    int Deleted,
    bool TooLarge,
    bool InKindConverted);
