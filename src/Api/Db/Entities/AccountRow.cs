namespace Coffer.Api.Db.Entities;

/// <summary>
/// Persistable shape of a row in <c>accounts</c>. The unified table
/// holds both real accounts (bank, credit_card, investment, asset,
/// liability, loan) and budget categories — the discriminator is
/// <see cref="AccountType"/> (ADR-0002, ADR-0017).
/// </summary>
/// <remarks>
/// <para>Class with init-only properties for EF Core compatibility (the
/// same reason <see cref="UserRow"/> is a class). Public because the API
/// maps it through to the per-ledger accounts endpoint; the trimmed
/// wire shape lives in the Accounts feature folder as <c>AccountSummary</c>.</para>
///
/// <para>Distinct from <c>Coffer.Importer.Moneydance.Db.AccountRow</c>:
/// the importer's row carries upsert-time fields (e.g. seed ids) the API
/// never needs. Keeping the namespaces separate avoids a shared library
/// before there's a concrete reason for one (ADR-0005 boundary).</para>
/// </remarks>
public sealed class AccountRow
{
    public Guid Id { get; init; }
    public Guid LedgerId { get; init; }
    public Guid? ParentId { get; init; }
    public string Name { get; init; } = string.Empty;
    public string AccountType { get; init; } = string.Empty;
    public string? CategoryKind { get; init; }
    public string CurrencyCode { get; init; } = "USD";
    public decimal OpeningBalance { get; init; }
    /// <summary>The account's "Start Date" — the as-of date of the opening
    /// balance (migration 127, ADR-0050). MD records it for every account type;
    /// seeded on import, editable in Coffer. NULL when unknown.</summary>
    public DateOnly? OpenedOn { get; init; }
    public bool IsActive { get; init; }
    /// <summary>How the account is taxed (ADR-0066): taxable / tax_deferred /
    /// tax_free / other; NULL = unknown. Orthogonal to <see cref="AccountType"/>.
    /// Mutable — set via the account-settings PATCH.</summary>
    public string? TaxStatus { get; set; }
    /// <summary>Whether the account counts in net worth (FU-113, ADR-0118, mig 308): false
    /// leaves it out of net worth, its history and the Net worth reports, while its balance
    /// stays in its register and in the sidebar's totals. True for every account unless an
    /// owner unticks it; inert on a category and a holdings sibling, whose value folds into
    /// its brokerage. Initialised true here, as the column's default, so an account EF
    /// inserts counts.</summary>
    public bool CountsInNetWorth { get; init; } = true;
    /// <summary>The category a new dividend in this investment account starts on (FU-055,
    /// mig 315). NULL = not set. Prefills the investment editor only. Set on an investment
    /// account alone (a CHECK); cleared when the category is deleted, moved to the survivor
    /// when it is merged.</summary>
    public Guid? DefaultDividendCategoryId { get; init; }
    /// <summary>The category a fee typed in this investment account starts on (FU-055,
    /// mig 315); the same rules as <see cref="DefaultDividendCategoryId"/>.</summary>
    public Guid? DefaultFeeCategoryId { get; init; }
    public Guid? FeedConnectionId { get; init; }
    public string? ExternalId { get; init; }

    /// <summary>
    /// The file-import provider this account was last imported with (mig 223).
    /// </summary>
    /// <remarks>
    /// A memory rather than a setting: the brokerage picker preselects it so saying
    /// "this account is at that brokerage" is a once-only act. NULL until the first such
    /// import, and an unrecognised value degrades to an unselected picker rather than
    /// an error — the set of providers is owned by application code, not the schema.
    /// </remarks>
    public string? ImportProviderKey { get; init; }
    public bool IsSystem { get; init; }
    public Guid? HoldingsAccountId { get; init; }
    public string? Notes { get; init; }
    public string? AccountNumber { get; init; }
    public string? InstitutionName { get; init; }
    public string? RoutingNumber { get; init; }
    public string? AccountUrl { get; init; }
    public DateTime CreatedAt { get; init; }

    /// <summary>
    /// Per-account SimpleFIN sync watermark (slice 2c.5). The sync
    /// algorithm uses (this - 7d) as the desired start date for THIS
    /// account; NULL means "no successful sync yet, ask for the full
    /// 90-day window." Mutable: sync writes through, the user can
    /// also reset via /accounts/{id}/sync-from-date.
    /// </summary>
    public DateTime? LastSimpleFinSyncAt { get; set; }

    /// <summary>
    /// Migration 054/056 (slice B0.4): on an investment (brokerage)
    /// account, when TRUE the recompute function adds fee-marked
    /// postings (<c>posting_role='fee'</c>) in this account's
    /// transactions to cost basis. Default FALSE. CHECK constraint
    /// restricts TRUE to <c>account_type='investment'</c>. Mutable
    /// because the user flips it via the account-settings PATCH;
    /// the endpoint runs <c>recompute_holdings_cost_basis</c> in
    /// the same transaction so the hero card and lots converge
    /// before the response returns.
    /// </summary>
    public bool IsTradeCommission { get; set; }

    /// <summary>
    /// Mig 110 / ADR-0035 §3: verbatim per-account JSON from the
    /// source provider — populated by the MD importer with the MD
    /// `acct` item's raw JSON for bootstrap accounts. The classifier
    /// reads this to distinguish online OFX feeds (`olbfi` set on
    /// the MD acct) from QFX file imports (`ofx_import_acct_num`
    /// set) when the per-txn `ol_fi_id` shape is the same for both.
    /// NULL on Coffer-native accounts created via the API.
    /// </summary>
    public string? ProviderRawPayload { get; init; }

    /// <summary>Migration 317 (ADR-0126): the account's, or the category's, edit version. 1 when
    /// created; the repositories add 1, in the same save, to each write an editor could have
    /// loaded the row for, inside the ledger write lock, through <see cref="BumpVersion"/> or a
    /// set-based <c>Version + 1</c>; so does a feed sync that moves the last-sync stamp, which the
    /// sync-from editor shows. The import-provider memory does not. Not an EF concurrency token: the check is the
    /// repository's, made under the lock.</summary>
    public long Version { get; private set; } = 1;

    /// <summary>Count one write to this row (ADR-0126).</summary>
    internal void BumpVersion() => Version += 1;
}
