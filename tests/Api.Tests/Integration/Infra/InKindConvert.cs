using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// The in-kind convert as the MCP tool runs it (ADR-0065 D4 amended), on a context wired
/// as a request's is, for a test that converts a sale and its buy or buys. The app has no
/// route for it.
/// </summary>
internal static class InKindConvert
{
    public static Task<InKindConversionResult> ConvertAsync(
        TestDatabase db, SyntheticLedger ledger, Guid sell, Guid buy, bool dryRun = false) =>
        ConvertAsync(db, ledger.UserId, ledger.LedgerId, sell, [buy], dryRun);

    public static async Task<InKindConversionResult> ConvertAsync(
        TestDatabase db, Guid userId, Guid ledgerId, Guid sell, IReadOnlyList<Guid> buys, bool dryRun = false)
    {
        await using var context = db.NewRequestDbContextAsUser(userId);
        return await new InvestmentTransactionsRepository(context, TimeProvider.System)
            .ConvertInKindTransferAsync(ledgerId, sell, buys, dryRun)
            .ConfigureAwait(false);
    }
}
