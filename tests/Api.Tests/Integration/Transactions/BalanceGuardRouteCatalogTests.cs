using Coffer.Api.Db.Guard;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Infra.TransactionIdSurface;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// Every route and connected-app tool that names a transaction by id maps to the balance
/// guard's writer it reaches (ADR-0119), or says why it reaches none: a read, a create's
/// own rows, a reminder's template, or a change to no frame field. Fail closed in both
/// directions over <see cref="TransactionIdSurface"/>'s surface.
/// </summary>
/// <remarks>The writers themselves are held to the whole ledger by the tests that name them
/// (<c>AssertBalanceEffectAsync</c>), and to their guard by the source catalog
/// (<c>BalanceGuardCatalogTests</c>).</remarks>
[Collection(ApiCollection.Name)]
public sealed class BalanceGuardRouteCatalogTests : DatabaseTest
{
    public BalanceGuardRouteCatalogTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static string Writers(params BalanceWriter[] writers) => string.Join(", ", writers);

    /// <summary>Reaches a guarded writer, and which.</summary>
    private static readonly Dictionary<string, string> Guarded = new(StringComparer.Ordinal)
    {
        [$"PATCH {Bank}/{{headerId:guid}}"] = Writers(BalanceWriter.BankPatch),
        [$"PUT {Bank}/{{headerId:guid}}/recon-status"] = Writers(BalanceWriter.ReconStatusSet),
        [$"POST {Bank}/{{headerId:guid}}/approve"] = Writers(BalanceWriter.BankPatch),
        [$"DELETE {Bank}/{{headerId:guid}}"] = Writers(BalanceWriter.BankDelete),
        [$"POST {Bank}/{{headerId:guid}}/merge"] = Writers(BalanceWriter.BankMerge),
        [$"PATCH {Investment}/{{headerId:guid}}"] = Writers(BalanceWriter.InvestmentPatch),
        [$"DELETE {Investment}/{{headerId:guid}}"] = Writers(BalanceWriter.InvestmentDelete, BalanceWriter.InKindUndo),
        [$"POST {Investment}/{{headerId:guid}}/merge"] = Writers(BalanceWriter.InvestmentMerge),
        [$"POST {Bank}/bulk-recon-status"] = Writers(BalanceWriter.BulkReconStatus),
        [$"POST {Bank}/bulk-delete"] = Writers(BalanceWriter.BulkDelete),
        [$"POST {Bank}/bulk-unhide"] = Writers(BalanceWriter.BulkUnhide),
        [$"POST {Bank}/bulk-move-account"] = Writers(BalanceWriter.BulkMove),
        [$"POST {Bank}/bulk-set-payee"] = Writers(BalanceWriter.BulkEdit),
        [$"POST {Bank}/bulk-set-memo"] = Writers(BalanceWriter.BulkEdit),
        [$"POST {Bank}/bulk-set-date"] = Writers(BalanceWriter.BulkEdit),
        [$"POST {Bank}/bulk-set-tags"] = Writers(BalanceWriter.BulkEdit),
        [$"POST {Bank}/bulk-set-category"] = Writers(BalanceWriter.BulkEdit),
        [$"POST {Bank}/"] = Writers(BalanceWriter.Create),
        ["POST /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}/fire/bank"] = Writers(BalanceWriter.Create),
        ["mcp:set_transaction_category"] = Writers(BalanceWriter.Recategorize),
        ["mcp:set_split_posting_category"] = Writers(BalanceWriter.SplitPostingRecategorize),
        ["mcp:convert_in_kind_transfer"] = Writers(BalanceWriter.InKindConvert),
    };

    /// <summary>Reaches no guarded writer, and why.</summary>
    private static readonly Dictionary<string, string> Exempt = new(StringComparer.Ordinal)
    {
        [$"GET {Bank}/{{headerId:guid}}/legs"] = "a read",
        [$"GET {Bank}/{{headerId:guid}}/similar-payees"] = "a read",
        [$"GET {Bank}/{{headerId:guid}}/merge-candidates"] = "a read",
        [$"GET {Investment}/{{headerId:guid}}/merge-candidates"] = "a read",
        [$"POST {Bank}/selection-summary"] = "a read",
        [$"POST {Bank}/balances"] = "a read",
        ["GET /api/ledgers/{ledgerId:guid}/accounts/{accountId:guid}/securities/{securityId:guid}/lots/"] = "a read",
        [$"POST {Investment}/{{headerId:guid}}/approve"] = "it clears the review flag, which is no frame field",
        [$"POST {Bank}/bulk-approve"] = "it clears the review flag, which is no frame field",
        ["mcp:set_transaction_tags"] = "tags, which are no frame field",
        ["POST /api/ledgers/{ledgerId:guid}/reminders/"] = "a reminder's template rows, which no balance includes",
        ["PATCH /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}"] = "a reminder's template rows, which no balance includes",
    };

    [Fact]
    public async Task Every_route_and_tool_that_names_a_transaction_by_id_maps_to_its_writer()
    {
        var found = await FindAsync(Db);
        AssertCatalogued(found, Guarded, Exempt, "a balance guard's writer");
    }
}
