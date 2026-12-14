using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Infra.TransactionIdSurface;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// Every route and connected-app tool that names a transaction by id answers a merged-away
/// one (<c>is_merged_into</c> set) as it answers an id that does not exist (decided by the
/// owner, 2026-11-18; ADR-0114 D15), or says why it need not. Fail closed in both
/// directions: a new route or tool that names a transaction by id fails until it is listed
/// here, and a listed one that no longer exists fails until it is removed.
/// </summary>
/// <remarks>
/// <para>The surface, and what counts as naming a transaction by id, is
/// <see cref="TransactionIdSurface"/>'s, shared with <see cref="InKindLockCatalogTests"/>.</para>
/// <para>Each guarded entry names its guard site; <see cref="MergedAwayRowWritesTests"/>
/// aims each guarded write at a merged-away row reached through real paths and holds its
/// answer to the one for an id that does not exist.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class MergedAwayGuardCatalogTests : DatabaseTest
{
    public MergedAwayGuardCatalogTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    /// <summary>Answers a merged-away transaction as an id that does not exist, and where.</summary>
    private static readonly Dictionary<string, string> Guarded = new(StringComparer.Ordinal)
    {
        [$"PATCH {Bank}/{{headerId:guid}}"] =
            "TransactionsRepository.PatchCoreAsync, and LegAccountIdsAsync / StoredPairsAsync for the posting validation",
        [$"PUT {Bank}/{{headerId:guid}}/recon-status"] = "TransactionsRepository.SetReconStatusAsync",
        [$"POST {Bank}/{{headerId:guid}}/approve"] = "TransactionsRepository.PatchCoreAsync",
        [$"DELETE {Bank}/{{headerId:guid}}"] = "TransactionsRepository.DeleteAsync",
        [$"GET {Bank}/{{headerId:guid}}/legs"] =
            "RegisterRepository.GetAllLegsForHeaderAsync: the read the editor loads a transaction from",
        [$"GET {Bank}/{{headerId:guid}}/similar-payees"] = "TransactionsRepository.GetSimilarPayeesAsync's anchor",
        [$"GET {Bank}/{{headerId:guid}}/merge-candidates"] =
            "TransactionsRepository.GetMergeCandidatesAsync's anchor (a live review row)",
        [$"PATCH {Investment}/{{headerId:guid}}"] = "InvestmentTransactionsRepository.PatchAsync",
        [$"DELETE {Investment}/{{headerId:guid}}"] = "InvestmentTransactionsRepository.DeleteAsync",
        [$"POST {Investment}/{{headerId:guid}}/approve"] = "InvestmentTransactionsRepository.ApproveAsync",
        [$"GET {Investment}/{{headerId:guid}}/merge-candidates"] =
            "InvestmentTransactionsRepository.GetMergeCandidatesAsync's anchor (a live review row)",
        [$"POST {Bank}/bulk-recon-status"] = "BulkTransactionsRepository.BuildSelectionQueryAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-approve"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-set-payee"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-set-memo"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-set-date"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-set-tags"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-set-category"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-delete"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-unhide"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/bulk-move-account"] =
            "BulkTransactionsRepository.BuildSelectionQueryAsync and HasReadOnlyRowAsync: an unknown id is ignored",
        [$"POST {Bank}/selection-summary"] = "BulkTransactionsRepository.BuildSelectionQueryAsync: an unknown id is not counted",
        ["mcp:set_transaction_category"] = "TransactionsRepository.RecategorizeAsync: rejected as not-in-ledger",
        ["mcp:set_split_posting_category"] =
            "TransactionsRepository.RecategorizeSplitPostingsAsync: rejected as not-in-ledger",
        ["mcp:set_transaction_tags"] = "TransactionsRepository.SetTransactionTagsAsync: reported as not in the ledger",
        ["mcp:convert_in_kind_transfer"] = "InvestmentTransactionsRepository.ConvertInKindTransferAsync: its members' read",
    };

    /// <summary>Names a transaction by id and need not answer a merged-away one as absent, and why.</summary>
    private static readonly Dictionary<string, string> Exempt = new(StringComparer.Ordinal)
    {
        [$"POST {Bank}/{{headerId:guid}}/merge"] =
            "the merge's own gate refuses a tombstone at either end (merge-source-invalid), as it did before",
        [$"POST {Investment}/{{headerId:guid}}/merge"] =
            "the merge's own gate refuses a tombstone at either end (merge-source-invalid), as it did before",
        [$"POST {Bank}/balances"] =
            "a read of stored balances for the rows a register window already shows; it writes nothing and loads no editor",
        ["GET /api/ledgers/{ledgerId:guid}/accounts/{accountId:guid}/securities/{securityId:guid}/lots/"] =
            "a read: exclude_header_id leaves one transaction out of the holdings walk, which already leaves "
            + "merged-away rows out, so a merged-away id excludes nothing, as an unknown id does",
        [$"POST {Bank}/"] = "a create: a posting's legId is ignored on create, so it names no stored transaction",
        ["POST /api/ledgers/{ledgerId:guid}/reminders/"] =
            "a reminder create: a posting's legId is ignored, so it names no stored transaction",
        ["POST /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}/fire/bank"] =
            "fires an occurrence through the bank create, where a posting's legId is ignored",
        ["PATCH /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}"] =
            "a posting's legId may name only a line of the reminder's own template (RemindersRepository.LineIdRefusal); "
            + "any other id, a register row's leg included, is refused as not in the template",
    };

    [Fact]
    public async Task Every_route_and_tool_that_names_a_transaction_by_id_is_guarded_or_exempt_with_a_reason()
    {
        var found = await FindAsync(Db);
        AssertCatalogued(found, Guarded, Exempt, "MergedAway");
    }
}
