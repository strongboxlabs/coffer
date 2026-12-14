using Microsoft.Extensions.DependencyInjection;

using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// Flips a brokerage's trade-commission flag the way the application does: through
/// <see cref="AccountsRepository.SetIsTradeCommissionAsync"/>, in the host's own scope. The HTTP
/// route that used to drive it is removed (the SPA never called it, ADR-0126); the Demo's
/// seeding is the one production caller, so the tests that exercise the flag as a guarded
/// writer (the re-plan of later transfers, the ledger lock, the recompute) call it here.
/// </summary>
internal static class TradeCommission
{
    /// <summary>
    /// <see cref="SetAsync"/> answered as the removed route did, for the tests that drive the
    /// flip concurrently with other writes: 204 when it is set, 422 when the account is no
    /// investment account or the ledger's lock stayed held past the wait, 500 with the error's
    /// text for any other failure.
    /// </summary>
    public static async Task<HttpResponseMessage> PatchAsync(
        ApiFactory factory, Guid ledgerId, Guid accountId, bool enabled)
    {
        try
        {
            return await SetAsync(factory, ledgerId, accountId, enabled) switch
            {
                AccountsRepository.SetIsTradeCommissionResult.Ok => new HttpResponseMessage(System.Net.HttpStatusCode.NoContent),
                _ => new HttpResponseMessage(System.Net.HttpStatusCode.UnprocessableEntity),
            };
        }
        catch (Coffer.Api.Db.LedgerWriteBusyException e)
        {
            return new HttpResponseMessage(System.Net.HttpStatusCode.UnprocessableEntity) { Content = new StringContent(e.Message) };
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            return new HttpResponseMessage(System.Net.HttpStatusCode.InternalServerError) { Content = new StringContent(e.ToString()) };
        }
    }

    public static async Task<AccountsRepository.SetIsTradeCommissionResult> SetAsync(
        ApiFactory factory, Guid ledgerId, Guid accountId, bool enabled)
    {
        ArgumentNullException.ThrowIfNull(factory);
        // Row-level security shows the app role only what its user is granted, so the call
        // runs as the ledger's owning member, on a context wired as a request's is.
        var userId = OwnerOf(factory.Database, ledgerId);
        await using var db = factory.Database.NewRequestDbContextAsUser(userId);
        return await new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System)
            .SetIsTradeCommissionAsync(ledgerId, accountId, enabled);
    }

    private static Guid OwnerOf(TestDatabase database, Guid ledgerId)
    {
        using var connection = database.OpenServiceConnection();
        using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT user_id FROM user_ledger_grants WHERE ledger_id = $1 AND role = 'owner' AND user_id <> $2 LIMIT 1";
        command.Parameters.AddWithValue(ledgerId);
        command.Parameters.AddWithValue(Coffer.Api.Db.Entities.UserRow.SystemUserId);
        return (Guid)command.ExecuteScalar()!;
    }
}
