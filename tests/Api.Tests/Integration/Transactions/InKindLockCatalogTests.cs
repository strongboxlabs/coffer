using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Infra.TransactionIdSurface;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// Every route and connected-app tool that names a transaction by id keeps an in-kind
/// conversion's rows as the conversion wrote them (ADR-0065 D4 amended, InKindLinks), or
/// says why it need not. An original and a correction are locked; the transfer takes memo
/// and tag edits only, and its delete is the undo. Fail closed in both directions over the
/// surface <see cref="TransactionIdSurface"/> scans: a new route or tool fails until it is
/// listed here, and a listed one that no longer exists fails until it is removed.
/// </summary>
/// <remarks>Each guarded entry names its guard site; <see cref="InKindLockedRowWritesTests"/>
/// aims each guarded write at a conversion's rows, reached through real paths, and holds
/// its answer and the rows.</remarks>
[Collection(ApiCollection.Name)]
public sealed class InKindLockCatalogTests : DatabaseTest
{
    public InKindLockCatalogTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Refuses = "InKindLinks.RefuseLockedAsync refuses an original or a correction (in-kind-row-locked)";
    private const string Selection =
        "HasInKindLinkedRowAsync refuses an explicit selection that names a linked row; "
        + "BuildSelectionQueryAsync and EditableFrom leave every linked row out of a select-all";

    /// <summary>Keeps a conversion's rows as written, and where.</summary>
    private static readonly Dictionary<string, string> Guarded = new(StringComparer.Ordinal)
    {
        [$"PATCH {Bank}/{{headerId:guid}}"] = $"TransactionsRepository.PatchCoreAsync: {Refuses}",
        [$"PUT {Bank}/{{headerId:guid}}/recon-status"] =
            "TransactionsRepository.SetReconStatusAsync: an original is refused; a correction's status is its account's to set",
        [$"POST {Bank}/{{headerId:guid}}/approve"] = $"TransactionsRepository.PatchCoreAsync: {Refuses}",
        [$"DELETE {Bank}/{{headerId:guid}}"] = $"TransactionsRepository.DeleteAsync: {Refuses}",
        [$"POST {Bank}/{{headerId:guid}}/merge"] =
            $"TransactionsRepository.PatchCoreAsync: {Refuses}; a linked winner is merge-source-invalid",
        [$"GET {Bank}/{{headerId:guid}}/merge-candidates"] =
            "TransactionsRepository.GetMergeCandidatesAsync: no linked row is offered as a winner",
        [$"PATCH {Investment}/{{headerId:guid}}"] =
            $"InvestmentTransactionsRepository.PatchAsync: {Refuses}; a converted transfer takes memo and tag edits only",
        [$"DELETE {Investment}/{{headerId:guid}}"] =
            $"InvestmentTransactionsRepository.DeleteAsync: {Refuses}; deleting a converted transfer is the undo",
        [$"POST {Investment}/{{headerId:guid}}/approve"] = $"InvestmentTransactionsRepository.ApproveAsync: {Refuses}",
        [$"POST {Investment}/{{headerId:guid}}/merge"] =
            $"InvestmentTransactionsRepository.PatchAsync: {Refuses}; a linked winner, or a converted transfer as the editor row, is merge-source-invalid",
        [$"GET {Investment}/{{headerId:guid}}/merge-candidates"] =
            "InvestmentTransactionsRepository.GetMergeCandidatesAsync: no linked row is offered as a winner",
        [$"POST {Bank}/bulk-recon-status"] =
            "BulkTransactionsRepository.BulkSetReconStatusAsync: an explicit selection naming an original is refused, a select-all "
            + "leaves originals out; a correction's status is its account's to set",
        [$"POST {Bank}/bulk-approve"] = $"BulkTransactionsRepository: {Selection}",
        [$"POST {Bank}/bulk-set-payee"] = $"BulkTransactionsRepository.BulkEditAsync: {Selection}",
        [$"POST {Bank}/bulk-set-memo"] = $"BulkTransactionsRepository.BulkEditAsync: {Selection}",
        [$"POST {Bank}/bulk-set-date"] = $"BulkTransactionsRepository.BulkEditAsync: {Selection}",
        [$"POST {Bank}/bulk-set-tags"] = $"BulkTransactionsRepository.BulkEditAsync: {Selection}",
        [$"POST {Bank}/bulk-set-category"] = $"BulkTransactionsRepository.BulkEditAsync: {Selection}",
        [$"POST {Bank}/bulk-delete"] = $"BulkTransactionsRepository: {Selection}",
        [$"POST {Bank}/bulk-unhide"] = $"BulkTransactionsRepository: {Selection}",
        [$"POST {Bank}/bulk-move-account"] = $"BulkTransactionsRepository: {Selection}",
        [$"POST {Bank}/selection-summary"] = "BulkTransactionsRepository.EditableFrom: a linked row is counted read-only",
        ["mcp:set_transaction_category"] = $"TransactionsRepository.RecategorizeAsync: {Refuses}, a reject of the batch",
        ["mcp:set_split_posting_category"] =
            $"TransactionsRepository.RecategorizeSplitPostingsAsync: {Refuses}, a reject of the batch",
        ["mcp:set_transaction_tags"] = $"TransactionsRepository.SetTransactionTagsAsync: {Refuses}",
        ["mcp:convert_in_kind_transfer"] =
            "InvestmentTransactionsRepository.ConvertInKindTransferAsync: a member a conversion names is already-converted",
    };

    /// <summary>Names a transaction by id and writes none of a conversion's rows, and why.</summary>
    private static readonly Dictionary<string, string> Exempt = new(StringComparer.Ordinal)
    {
        [$"GET {Bank}/{{headerId:guid}}/legs"] =
            "a read: the editor loads any row, and every write it leads to is guarded here",
        [$"GET {Bank}/{{headerId:guid}}/similar-payees"] = "a read of payees like the row's; it writes nothing",
        [$"POST {Bank}/balances"] =
            "a read of stored balances for the rows a register window already shows; it writes nothing",
        ["GET /api/ledgers/{ledgerId:guid}/accounts/{accountId:guid}/securities/{securityId:guid}/lots/"] =
            "a read: exclude_header_id leaves one transaction out of the holdings walk; it writes nothing",
        [$"POST {Bank}/"] = "a create: a posting's legId is ignored on create, so it names no stored transaction",
        ["POST /api/ledgers/{ledgerId:guid}/reminders/"] =
            "a reminder create: a posting's legId is ignored, so it names no stored transaction",
        ["POST /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}/fire/bank"] =
            "fires an occurrence through the bank create, where a posting's legId is ignored",
        ["PATCH /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}"] =
            "a posting's legId may name only a line of the reminder's own template (RemindersRepository.LineIdRefusal)",
    };

    [Fact]
    public async Task Every_route_and_tool_that_names_a_transaction_by_id_keeps_a_conversions_rows_or_is_exempt_with_a_reason()
    {
        var found = await FindAsync(Db);
        AssertCatalogued(found, Guarded, Exempt, "InKindLinks");
    }
}
