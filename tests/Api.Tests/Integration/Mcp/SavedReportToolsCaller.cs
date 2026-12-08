using Coffer.Api.Auth;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Mcp;

/// <summary>
/// The saved-report tools as one bearer calls them: every repository on one RLS-scoped
/// context acting as <paramref name="userId"/>, built as the app's container builds them,
/// and the bearer as the current user.
/// </summary>
internal sealed class SavedReportToolsCaller : IAsyncDisposable
{
    private readonly AppDbContext _db;
    private readonly TimeProvider _clock;
    private readonly TestDatabase _database;
    private readonly ICurrentUserAccessor _bearer;

    public SavedReportToolsCaller(TestDatabase database, Guid userId, TimeProvider? clock = null)
    {
        _database = database;
        _clock = clock ?? TimeProvider.System;
        _db = database.NewAppDbContextAsUser(userId);
        _bearer = new Bearer(userId);
    }

    private SavedReportsRepository SavedReports() =>
        new(_db, _clock, new UsersRepository(_db, _database.NewServiceFactory()));

    private AccountsRepository Accounts() => new(_db, new LegDerivedRecomputeService(_db), _clock);

    private LedgersRepository Ledgers() =>
        new(_db, _database.NewServiceFactory(), _database.NewLedgerKeyService(), _clock);

    private InvestmentReportingRepository Investments() => new(_db, _clock);

    private AccountsReportingRepository AccountsReporting()
    {
        var balances = new AccountBalancesRepository(_db, _clock);
        var investments = Investments();
        return new AccountsReportingRepository(_db, balances, investments, new OverviewRepository(_db, balances, investments));
    }

    public Task<IReadOnlyList<McpSavedReport>> ListAsync(Guid ledgerId) =>
        SavedReportTools.ListSavedReports(
            SavedReports(), Accounts(), new TagsRepository(_db), Ledgers(), Investments(), _bearer, _clock, ledgerId);

    public Task<McpSavedReportRun> RunAsync(Guid ledgerId, Guid reportId, int offset = 0) =>
        SavedReportTools.RunSavedReport(
            SavedReports(), new ReportingRepository(_db, _clock), Investments(), AccountsReporting(),
            new LoanScheduleRepository(_db, _clock), Accounts(), new TagsRepository(_db), Ledgers(), _bearer, _clock,
            ledgerId, reportId, offset);

    public ValueTask DisposeAsync() => _db.DisposeAsync();

    /// <summary>The bearer an MCP token resolves to.</summary>
    private sealed class Bearer(Guid userId) : ICurrentUserAccessor
    {
        public bool IsAuthenticated => true;
        public Guid UserId => userId;
    }
}
