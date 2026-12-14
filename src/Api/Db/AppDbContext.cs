using System.Reflection;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db;

/// <summary>
/// EF Core context covering the entire API persistence surface. Per
/// ADR-0005 (as realigned in PR 3.6.5 and PR 3.7), the API runs on EF
/// Core end-to-end: routine CRUD, transactional inserts,
/// <c>ExecuteUpdate</c>/<c>ExecuteDelete</c> for set-based mutations,
/// view-backed reads, and the register-query keyset pagination, which is LINQ
/// over the view (<c>RegisterQuery</c>), not a library. Dapper stays in the
/// importer for its bulk-insert hot path.
/// </summary>
/// <remarks>
/// <para>Schema is owned by the SQL files under <c>db/migrations/</c>;
/// EF Core is configured here as a query/CRUD layer only. Never run
/// <c>dotnet ef migrations add</c> against this context — DbUp is the
/// migration runner. The Fluent API mapping below tells EF Core what
/// the existing schema looks like so it can generate valid SQL against
/// it.</para>
///
/// <para>Naming: column names map snake_case → property PascalCase via
/// explicit <c>HasColumnName</c> calls. Adding a snake-case naming
/// convention package is a future cleanup; for the column counts today,
/// explicit mapping is the readable choice.</para>
///
/// <para>Foreign keys: every <c>REFERENCES</c> clause in the schema is
/// configured on the entity up-front (engineering-standards §4.2.2).
/// Without it, EF picks an arbitrary INSERT order and a multi-entity
/// <c>SaveChangesAsync</c> can hit Postgres FK violations.</para>
/// </remarks>
public sealed class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    /// <summary>
    /// The balance guard open on this context's transaction (ADR-0119), if any: set by
    /// <see cref="Guard.BalanceGuard.BeginAsync"/>, cleared when the ledger write scope that
    /// opened the transaction ends it. A save that changes a transaction while none is open
    /// is refused (<see cref="Guard.BalanceGuardTouchInterceptor"/>).
    /// </summary>
    internal Guard.BalanceGuard? ActiveBalanceGuard { get; set; }

    /// <summary>
    /// While set, a recompute of stored holdings, lots and realized gains, or of stored
    /// balances, collects what it was asked for here instead of running, and the scope that set
    /// it recomputes each once at its end (<see cref="Repositories.DerivedRecomputeDeferral"/>):
    /// the later transfers' step, whose re-plans read only the FIFO walk and the legs.
    /// </summary>
    internal Repositories.DerivedRecomputeDeferral? DeferredRecompute { get; set; }

    /// <summary>
    /// A save, and on any failure the end of the transaction the stored-notes
    /// interceptor opened for it: EF reports a concurrency failure without raising
    /// <c>SaveChangesFailed</c>, which would otherwise leave this context inside that
    /// transaction, and its next save in it uncommitted (<see cref="LegNotesRecomputeInterceptor.EndFailedSave"/>).
    /// </summary>
    /// <remarks>A save that lost a race for a new tag's name (the tag's unique index
    /// refused it) re-reads the name and saves once more
    /// (<see cref="TagDictionary.ReResolvePendingAsync"/>); any other failure, and a
    /// second refusal, is the caller's.</remarks>
    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        try
        {
            return SaveOnce(acceptAllChangesOnSuccess);
        }
        catch (DbUpdateException ex) when (TagDictionary.IsNameConflict(ex))
        {
            if (!TagDictionary.ReResolvePendingAsync(this, CancellationToken.None).GetAwaiter().GetResult()) throw;
            return SaveOnce(acceptAllChangesOnSuccess);
        }
    }

    private int SaveOnce(bool acceptAllChangesOnSuccess)
    {
        try
        {
            return base.SaveChanges(acceptAllChangesOnSuccess);
        }
        catch
        {
            LegNotesRecomputeInterceptor.EndFailedSave(this);
            throw;
        }
    }

    /// <inheritdoc cref="SaveChanges(bool)"/>
    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        try
        {
            return await SaveOnceAsync(acceptAllChangesOnSuccess, cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException ex) when (TagDictionary.IsNameConflict(ex))
        {
            if (!await TagDictionary.ReResolvePendingAsync(this, cancellationToken).ConfigureAwait(false)) throw;
            return await SaveOnceAsync(acceptAllChangesOnSuccess, cancellationToken).ConfigureAwait(false);
        }
    }

    private async Task<int> SaveOnceAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken)
    {
        try
        {
            return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            await LegNotesRecomputeInterceptor.EndFailedSaveAsync(this).ConfigureAwait(false);
            throw;
        }
    }

    public DbSet<UserRow> Users => Set<UserRow>();
    public DbSet<WebAuthnCredentialRow> WebAuthnCredentials => Set<WebAuthnCredentialRow>();
    public DbSet<SessionRow> AuthSessions => Set<SessionRow>();
    public DbSet<McpAccessTokenRow> McpAccessTokens => Set<McpAccessTokenRow>();
    public DbSet<OAuthConnectionMetaRow> OAuthConnectionMeta => Set<OAuthConnectionMetaRow>();
    public DbSet<McpToolInvocationRow> McpToolInvocations => Set<McpToolInvocationRow>();
    public DbSet<BootstrapTokenRow> BootstrapTokens => Set<BootstrapTokenRow>();
    public DbSet<InviteRow> Invites => Set<InviteRow>();
    public DbSet<WebAuthnPendingChallengeRow> PendingChallenges => Set<WebAuthnPendingChallengeRow>();
    public DbSet<RecoveryCodeRow> RecoveryCodes => Set<RecoveryCodeRow>();
    public DbSet<LedgerRow> Ledgers => Set<LedgerRow>();
    public DbSet<UserLedgerGrantRow> UserLedgerGrants => Set<UserLedgerGrantRow>();
    public DbSet<AccountRow> Accounts => Set<AccountRow>();
    // Sidebar folders (mig 258, FU-006). Read and written through AccountFoldersRepository.
    internal DbSet<AccountFolderRow> AccountFolders => Set<AccountFolderRow>();
    internal DbSet<AccountFolderMemberRow> AccountFolderMembers => Set<AccountFolderMemberRow>();

    // Investment surface (read-only at this layer; the importer owns
    // writes through Dapper). Internal — the Portfolio View / holdings
    // endpoints read through HoldingsRepository, callers don't touch
    // these DbSets directly.
    internal DbSet<SecurityRow> Securities => Set<SecurityRow>();
    // security_components (mig 150, ADR-0067): multi-asset look-through sleeves.
    internal DbSet<SecurityComponentRow> SecurityComponents => Set<SecurityComponentRow>();
    internal DbSet<HoldingRow> Holdings => Set<HoldingRow>();
    internal DbSet<SecurityPriceRow> SecurityPrices => Set<SecurityPriceRow>();
    // The outside market series (mig 280, ADR-0114 D6): a ledger's benchmark symbols,
    // their daily growth, exchange rates and how far each pair's fetches have covered.
    internal DbSet<LedgerBenchmarkRow> LedgerBenchmarks => Set<LedgerBenchmarkRow>();
    internal DbSet<BenchmarkGrowthRow> BenchmarkGrowth => Set<BenchmarkGrowthRow>();
    internal DbSet<FxRateRow> FxRates => Set<FxRateRow>();
    internal DbSet<FxPairCoverageRow> FxPairCoverage => Set<FxPairCoverageRow>();
    internal DbSet<BenchmarkCoverageRow> BenchmarkCoverage => Set<BenchmarkCoverageRow>();
    // Per-acquisition lot audit (migration 049). The recompute function
    // (migration 056) owns the writes — the API endpoint queries open
    // lots for the editor's FIFO preview (ADR-0029).
    internal DbSet<LotRow> Lots => Set<LotRow>();
    // realized_gains (mig 148, ADR-0064): per-sale FIFO realized gains.
    // Owned by recompute_holdings_cost_basis; read-only here.
    internal DbSet<RealizedGainRow> RealizedGains => Set<RealizedGainRow>();
    public DbSet<FeedConnectionRow> FeedConnections => Set<FeedConnectionRow>();
    // Slice 2c.4: per-connection bank-side account directory. Sync
    // upserts; the GET endpoint joins to `accounts` for the Coffer
    // binding.
    internal DbSet<FeedConnectionAccountRow> FeedConnectionAccounts => Set<FeedConnectionAccountRow>();
    // Sync activity log (slice 2c.1, migration 038). Internal —
    // writes are driven by the ingest orchestrator (ADR-0031 Phase 2
    // replaced the pre-Phase-2 SimpleFinSyncService), reads by the
    // Provider-run audit (ADR-0055; formerly sync_runs).
    internal DbSet<LedgerOperationRow> LedgerOperations => Set<LedgerOperationRow>();
    // mig 242 (FU-012): the latest consistency verdict per ledger.
    internal DbSet<LedgerConsistencyStateRow> LedgerConsistencyStates =>
        Set<LedgerConsistencyStateRow>();
    internal DbSet<LedgerOperationErrorRow> LedgerOperationErrors => Set<LedgerOperationErrorRow>();
    internal DbSet<LedgerOperationPromotionRow> LedgerOperationPromotions => Set<LedgerOperationPromotionRow>();
    // ADR-0031 Phase 3a: provider security id → securities.id map
    // used by the orchestrator's brokerage branch to auto-resolve
    // known tickers without re-prompting the user.
    internal DbSet<ProviderSecurityMappingRow> ProviderSecurityMappings => Set<ProviderSecurityMappingRow>();
    // ADR-0037: server-side capped snapshots of the user-curated
    // ledger graph. Repository enforces the 5-cap + eviction rule.
    internal DbSet<LedgerSnapshotRow> LedgerSnapshots => Set<LedgerSnapshotRow>();

    // DbUp-managed migration tracking. Read-only from the API side —
    // surfaced for the snapshots repo to stamp the current schema
    // version onto each snapshot.
    internal DbSet<SchemaMigrationRow> SchemaMigrations => Set<SchemaMigrationRow>();

    // ADR-0022 normalised tables. Internal access only — the public
    // register surface reads through resolved_transactions (still
    // backed by `transactions` until migration 023 swings the view
    // onto these tables).
    internal DbSet<TxnHeaderRow> TxnHeaders => Set<TxnHeaderRow>();
    internal DbSet<TxnLegRow> TxnLegs => Set<TxnLegRow>();
    internal DbSet<TxnHeaderOriginalRow> TxnHeaderOriginals => Set<TxnHeaderOriginalRow>();
    internal DbSet<TxnLegReconRow> TxnLegRecon => Set<TxnLegReconRow>();
    internal DbSet<InKindConversionRow> InKindConversions => Set<InKindConversionRow>();
    internal DbSet<InKindConversionOriginalRow> InKindConversionOriginals => Set<InKindConversionOriginalRow>();
    internal DbSet<TxnHeaderTagRow> TxnHeaderTags => Set<TxnHeaderTagRow>();
    internal DbSet<TxnLegTagRow> TxnLegTags => Set<TxnLegTagRow>();
    // Migration 264: what the memo-and-tags rule produces per leg, stored at write time.
    internal DbSet<TxnLegNoteTagRow> TxnLegNoteTags => Set<TxnLegNoteTagRow>();
    internal DbSet<TagRow> Tags => Set<TagRow>();
    internal DbSet<SavedReportRow> SavedReports => Set<SavedReportRow>();
    internal DbSet<ReportPinRow> ReportPins => Set<ReportPinRow>();
    // ADR-0047 / migration 124: recurring-reminder series (recurrence
    // metadata + a pointer to the template txn_header). No EF entity existed
    // before — the table was importer-write-only; the reminders feature reads
    // + writes it now.
    internal DbSet<RecurringTransactionRow> RecurringTransactions => Set<RecurringTransactionRow>();
    // ADR-0047 D6 / migration 125: per-(series, date) skip suppressions. A row
    // hides one expanded occurrence from the upcoming agenda and blocks firing
    // it. Repository read+write.
    internal DbSet<RecurringOccurrenceExceptionRow> RecurringOccurrenceExceptions => Set<RecurringOccurrenceExceptionRow>();

    internal DbSet<LoanTermsRow> LoanTerms => Set<LoanTermsRow>();

    /// <summary>user_preferences (ADR-0057 / mig 134) — general per-(user, ledger) prefs.</summary>
    internal DbSet<UserPreferenceRow> UserPreferences => Set<UserPreferenceRow>();

    /// <summary>scheduled_jobs (mig 136) — per-(ledger, job_type) daily scheduler.</summary>
    internal DbSet<ScheduledJobRow> ScheduledJobs => Set<ScheduledJobRow>();

    /// <summary>global_scheduled_jobs (mig 139) — deployment-wide (non-ledger)
    /// daily schedules, e.g. the whole-DB backup; service-role only.</summary>
    internal DbSet<GlobalScheduledJobRow> GlobalScheduledJobs => Set<GlobalScheduledJobRow>();

    /// <summary>drive_sync (mig 142, ADR-0062) — deployment-wide singleton
    /// Google Drive backup-destination config. Service-role only.</summary>
    internal DbSet<DriveSyncRow> DriveSync => Set<DriveSyncRow>();

    /// <summary>drive_mirrored_backups (mig 251, FU-064) — the backups this install put
    /// on Google Drive; the mirror deletes only those. Service-role only.</summary>
    internal DbSet<DriveMirroredBackupRow> DriveMirroredBackups => Set<DriveMirroredBackupRow>();

    /// <summary>oidc_server_keys (mig 253, FU-069) — the OAuth server's signing and
    /// encryption keys, sealed under the master KEK. Singleton; service-role only.</summary>
    internal DbSet<OidcServerKeysRow> OidcServerKeys => Set<OidcServerKeysRow>();

    /// <summary>upgrade_repo_token (mig 269, ADR-0110) — the private-fork release token,
    /// sealed under the master KEK. Singleton; service-role only.</summary>
    internal DbSet<UpgradeRepoTokenRow> UpgradeRepoToken => Set<UpgradeRepoTokenRow>();

    /// <summary>backup_settings (mig 161, ADR-0074) — deployment-wide singleton
    /// backup retention policy (GFS tiers). Service-role only.</summary>
    internal DbSet<BackupSettingsRow> BackupSettings => Set<BackupSettingsRow>();

    /// <summary>backup_pins (mig 144, ADR-0062) — "never delete" pins keyed by
    /// backup artifact id. Service-role only.</summary>
    internal DbSet<BackupPinRow> BackupPins => Set<BackupPinRow>();

    /// <summary>system_settings (mig 147, ADR-0063 §D8) — deployment-global
    /// key/value settings (e.g. mcp.enabled). Service-role only.</summary>
    internal DbSet<SystemSettingRow> SystemSettings => Set<SystemSettingRow>();
    // ADR-0092 D2 / migration 191: deployment-level admin audit. Append-only.
    internal DbSet<AdminAuditEventRow> AdminAuditEvents => Set<AdminAuditEventRow>();

    /// <summary>Deployment-scope notifications (mig 207, ADR-0096 D1).</summary>
    internal DbSet<SystemEventRow> SystemEvents => Set<SystemEventRow>();

    /// <summary>Configured notification delivery targets (mig 207, ADR-0096 D7).</summary>
    internal DbSet<NotificationSubscriberRow> NotificationSubscribers =>
        Set<NotificationSubscriberRow>();

    /// <summary>Ledger-scope notifications (mig 208, ADR-0096 D1).</summary>
    internal DbSet<LedgerEventRow> LedgerEvents => Set<LedgerEventRow>();

    /// <summary>A ledger's own delivery targets, for mode 'own' (mig 208).</summary>
    internal DbSet<LedgerNotificationSubscriberRow> LedgerNotificationSubscribers =>
        Set<LedgerNotificationSubscriberRow>();
    // ADR-0031 Phase 5 / migration 222: hand-editable descriptions of an institution's
    // delimited export. The definition is a YAML document, not parsed columns.
    internal DbSet<FeedCsvMappingRow> FeedCsvMappings => Set<FeedCsvMappingRow>();

    internal DbSet<BudgetTargetRow> BudgetTargets => Set<BudgetTargetRow>();
    // ADR-0034 / migration 089: per-(header, account) running balance.
    // Read-only from the API perspective; the header-walk trigger family
    // (mig 090) owns the writes.
    internal DbSet<TxnHeaderAccountBalanceRow> TxnHeaderAccountBalances => Set<TxnHeaderAccountBalanceRow>();

    /// <summary>
    /// View-backed read model for <c>user_visible_ledgers</c>. Mapped as
    /// a keyless query type (no PK, read-only) so EF Core won't try to
    /// generate writes against the view. Repositories project from this
    /// to the public <see cref="LedgerSummary"/> DTO.
    /// </summary>
    internal DbSet<UserVisibleLedgerView> UserVisibleLedgers => Set<UserVisibleLedgerView>();

    /// <summary>
    /// View-backed read model for <c>resolved_transactions</c> (migration
    /// 005). Application code reads the register through this view so
    /// the COALESCE-with-overrides logic is centralised in SQL.
    /// </summary>
    internal DbSet<ResolvedTransactionView> ResolvedTransactions => Set<ResolvedTransactionView>();
    internal DbSet<StoredLegNotesView> StoredLegPresentations => Set<StoredLegNotesView>();

    /// <summary>account_current_balances view (migration 133) — current balance per account.</summary>
    internal DbSet<AccountCurrentBalanceView> AccountCurrentBalances => Set<AccountCurrentBalanceView>();


    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // OpenIddict (ADR-0063) maps its OAuth AS entities onto this context.
        // Registered in the model (not just on one options builder) so every
        // AppDbContext instance — DI-scoped and ServiceDbContextFactory-built —
        // shares one consistent model; EF caches the model per context type, so
        // a divergent model between the two would conflict. Schema is migration
        // 146 (hand-authored from OpenIddict's own create script).
        modelBuilder.UseOpenIddict();

        modelBuilder.Entity<UserRow>(b =>
        {
            b.ToTable("users");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.DisplayName).HasColumnName("display_name");
            b.Property(x => x.Username).HasColumnName("username");
            b.Property(x => x.CreatedBy).HasColumnName("created_by");
            b.Property(x => x.IsDisabled).HasColumnName("is_disabled");
            b.Property(x => x.IsAdmin).HasColumnName("is_admin");
            b.Property(x => x.LastOpenedLedgerId).HasColumnName("last_opened_ledger_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            // users.last_opened_ledger_id → ledgers(id) ON DELETE SET NULL
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LastOpenedLedgerId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<WebAuthnCredentialRow>(b =>
        {
            b.ToTable("webauthn_credentials");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.CredentialId).HasColumnName("credential_id");
            b.Property(x => x.PublicKey).HasColumnName("public_key");
            b.Property(x => x.SignatureCounter).HasColumnName("signature_counter");
            b.Property(x => x.Aaguid).HasColumnName("aaguid");
            b.Property(x => x.Transports).HasColumnName("transports");
            b.Property(x => x.Nickname).HasColumnName("nickname");
            b.Property(x => x.RpId).HasColumnName("rp_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.LastUsedAt).HasColumnName("last_used_at");
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<SessionRow>(b =>
        {
            b.ToTable("auth_sessions");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.SessionHash).HasColumnName("session_hash");
            b.Property(x => x.UserAgent).HasColumnName("user_agent");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.LastSeenAt).HasColumnName("last_seen_at").ValueGeneratedOnAdd();
            b.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            b.Property(x => x.RevokedAt).HasColumnName("revoked_at");
            b.Property(x => x.AuthMethod).HasColumnName("auth_method");
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<McpAccessTokenRow>(b =>
        {
            b.ToTable("mcp_access_tokens");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.TokenHash).HasColumnName("token_hash");
            b.Property(x => x.Scopes).HasColumnName("scopes");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.LastUsedAt).HasColumnName("last_used_at");
            b.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            b.Property(x => x.RevokedAt).HasColumnName("revoked_at");
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<OAuthConnectionMetaRow>(b =>
        {
            b.ToTable("oauth_connection_meta");
            b.HasKey(x => x.AuthorizationId);
            b.Property(x => x.AuthorizationId).HasColumnName("authorization_id");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.Label).HasColumnName("label");
            b.Property(x => x.LastUsedAt).HasColumnName("last_used_at");
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<McpToolInvocationRow>(b =>
        {
            b.ToTable("mcp_tool_invocations");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.ToolName).HasColumnName("tool_name");
            b.Property(x => x.Arguments).HasColumnName("arguments");
            b.Property(x => x.Result).HasColumnName("result");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.Status).HasColumnName("status");
            b.Property(x => x.CompletedAt).HasColumnName("completed_at");
            b.Property(x => x.TraceId).HasColumnName("trace_id");
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<BootstrapTokenRow>(b =>
        {
            b.ToTable("bootstrap_tokens");
            // bootstrap_tokens primary key is token_hash (BYTEA), not a
            // generated UUID — the table holds at most one valid token at
            // a time and the hash is the natural identifier.
            b.HasKey(x => x.TokenHash);
            b.Property(x => x.TokenHash).HasColumnName("token_hash");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            b.Property(x => x.ConsumedAt).HasColumnName("consumed_at");
        });

        modelBuilder.Entity<InviteRow>(b =>
        {
            b.ToTable("invites");
            // Like bootstrap_tokens, the PK is the token's SHA-256 (BYTEA).
            b.HasKey(x => x.TokenHash);
            b.Property(x => x.TokenHash).HasColumnName("token_hash");
            b.Property(x => x.Id).HasColumnName("id");
            b.HasAlternateKey(x => x.Id);
            b.Property(x => x.IssuedByUserId).HasColumnName("issued_by_user_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Role).HasColumnName("role");
            b.Property(x => x.GrantsAdmin).HasColumnName("grants_admin");
            b.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            b.Property(x => x.ConsumedAt).HasColumnName("consumed_at");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.IssuedByUserId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<RecoveryCodeRow>(b =>
        {
            b.ToTable("recovery_codes");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.CodeHash).HasColumnName("code_hash");
            b.Property(x => x.UsedAt).HasColumnName("used_at");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<WebAuthnPendingChallengeRow>(b =>
        {
            b.ToTable("webauthn_pending_challenges");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.Flow).HasColumnName("flow");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.OptionsJson).HasColumnName("options_json");
            b.Property(x => x.MetadataJson).HasColumnName("metadata_json");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.ExpiresAt).HasColumnName("expires_at");
            b.Property(x => x.ConsumedAt).HasColumnName("consumed_at");
            // user_id → users(id) ON DELETE CASCADE; nullable during the
            // bootstrap setup flow (the user row doesn't exist yet at
            // /begin time).
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<LedgerRow>(b =>
        {
            b.ToTable("ledgers");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            // ADR-0026 / migration 035: per-ledger LEK columns.
            // Nullable until the lazy backfill catches every existing
            // row; a follow-up migration sets NOT NULL.
            b.Property(x => x.WrappedLek).HasColumnName("wrapped_lek");
            b.Property(x => x.LekKekId).HasColumnName("lek_kek_id");
            b.Property(x => x.LekCreatedAt).HasColumnName("lek_created_at");
            // Migration 280 (ADR-0114 D7): the reporting currency.
            b.Property(x => x.CurrencyCode).HasColumnName("currency_code");
        });

        modelBuilder.Entity<UserLedgerGrantRow>(b =>
        {
            b.ToTable("user_ledger_grants");
            b.HasKey(x => new { x.UserId, x.LedgerId });
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Role).HasColumnName("role");
            b.Property(x => x.GrantedAt).HasColumnName("granted_at").ValueGeneratedOnAdd();

            // FKs on this junction matter for EF's insert ordering: a
            // SaveChanges that adds a user + ledger + grant together
            // (e.g. SyntheticLedger.CreateAsync in tests) must INSERT
            // the user and ledger before the grant, or Postgres rejects
            // the grant on FK violation. Configure both FKs explicitly
            // so EF generates the correct topological order.
            b.HasOne<UserRow>()
                .WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<LedgerRow>()
                .WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // account_folders + account_folder_members (mig 258) — sidebar folders.
        // Every column named explicitly, for the reason stated on FeedCsvMappingRow
        // below. The database references compose on (id, ledger_id, account_type);
        // EF is told the simple shape only so it orders inserts and deletes of
        // tracked rows correctly.
        modelBuilder.Entity<AccountFolderRow>(b =>
        {
            b.ToTable("account_folders");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.AccountType).HasColumnName("account_type");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.ParentId).HasColumnName("parent_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();

            b.HasOne<AccountFolderRow>()
                .WithMany()
                .HasForeignKey(x => x.ParentId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<AccountFolderMemberRow>(b =>
        {
            b.ToTable("account_folder_members");
            b.HasKey(x => x.AccountId);
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.FolderId).HasColumnName("folder_id");
            b.Property(x => x.AccountType).HasColumnName("account_type");

            b.HasOne<AccountFolderRow>()
                .WithMany()
                .HasForeignKey(x => x.FolderId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<AccountRow>()
                .WithMany()
                .HasForeignKey(x => x.AccountId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // user_visible_ledgers: read-only join of user_ledger_grants and
        // ledgers per migration 014. Mapped as keyless so EF Core treats
        // it as a query type only.
        modelBuilder.Entity<UserVisibleLedgerView>(b =>
        {
            b.HasNoKey();
            b.ToView("user_visible_ledgers");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.LedgerName).HasColumnName("ledger_name");
            b.Property(x => x.Role).HasColumnName("role");
            b.Property(x => x.GrantedAt).HasColumnName("granted_at");
        });

        modelBuilder.Entity<FeedConnectionRow>(b =>
        {
            b.ToTable("feed_connections");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Provider).HasColumnName("provider");
            b.Property(x => x.ProviderItemId).HasColumnName("provider_item_id");
            b.Property(x => x.Status).HasColumnName("status");
            b.Property(x => x.LastSyncedAt).HasColumnName("last_synced_at");
            b.Property(x => x.TokenExpiresAt).HasColumnName("token_expires_at");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            // Migration 036: per-ADR-0026 sealed access URL + audit
            // fields for the SimpleFIN slice-1 endpoint.
            b.Property(x => x.AccessUrlCiphertext).HasColumnName("access_url_ciphertext");
            b.Property(x => x.InstitutionName).HasColumnName("institution_name");
            b.Property(x => x.CreatedByUserId).HasColumnName("created_by_user_id");
            // feed_connections.ledger_id → ledgers(id) ON DELETE RESTRICT
            // (ADR-0020 Phase A anchor: a ledger with feed connections must
            // be explicitly emptied before it can be deleted).
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Restrict);
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.CreatedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // Slice 2c.4 (migration 041): per-connection account
        // directory. Composite UNIQUE on (feed_connection_id,
        // external_id) backs the upsert key. Cascade-deletes
        // with the parent feed_connection.
        modelBuilder.Entity<FeedConnectionAccountRow>(b =>
        {
            b.ToTable("feed_connection_accounts");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.FeedConnectionId).HasColumnName("feed_connection_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.ExternalId).HasColumnName("external_id");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.OrgName).HasColumnName("org_name");
            b.Property(x => x.Currency).HasColumnName("currency");
            b.Property(x => x.Balance).HasColumnName("balance");
            b.Property(x => x.BalanceAt).HasColumnName("balance_at");
            b.Property(x => x.LastSeenAt).HasColumnName("last_seen_at");
            // Migration 080 — ADR-0031 follow-up: per-account raw JSON.
            // JSONB so `last_provider_raw_payload->'holdings'` works for
            // ad-hoc classifier-iteration queries.
            b.Property(x => x.LastProviderRawPayload)
                .HasColumnName("last_provider_raw_payload")
                .HasColumnType("jsonb");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<FeedConnectionRow>()
                .WithMany()
                .HasForeignKey(x => x.FeedConnectionId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasIndex(x => new { x.FeedConnectionId, x.ExternalId })
                .IsUnique()
                .HasDatabaseName("uq_feed_connection_accounts_external");
        });

        // Sync activity log (slice 2c.1, migration 038). Three
        // tables: parent run + two child detail tables (errors
        // + promotions). All cascade-delete on the parent.
        modelBuilder.Entity<LedgerConsistencyStateRow>(b =>
        {
            b.ToTable("ledger_consistency_state");
            // The ledger IS the key — one row per ledger, overwritten. A surrogate
            // id would permit two verdicts for one ledger, which is precisely the
            // ambiguity this table exists to remove.
            b.HasKey(x => x.LedgerId);
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.LastCheckedAt).HasColumnName("last_checked_at");
            b.Property(x => x.Healthy).HasColumnName("healthy");
            b.Property(x => x.FailingProjections).HasColumnName("failing_projections");
            b.Property(x => x.LastRepairedAt).HasColumnName("last_repaired_at");
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at").ValueGeneratedOnAdd();
            // The system column every write changes, so a save against the version it
            // read fails when another writer saved in between (ConsistencyVerdicts).
            b.Property(x => x.Version).HasColumnName("xmin").HasColumnType("xid").IsRowVersion();
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<LedgerOperationRow>(b =>
        {
            b.ToTable("ledger_operations");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Family).HasColumnName("family");
            b.Property(x => x.ProviderKey).HasColumnName("provider_key");
            b.Property(x => x.TriggeredVia).HasColumnName("triggered_via");
            b.Property(x => x.FeedConnectionId).HasColumnName("feed_connection_id");
            b.Property(x => x.TriggeredByUserId).HasColumnName("triggered_by_user_id");
            b.Property(x => x.Status).HasColumnName("status");
            b.Property(x => x.DetailsJson).HasColumnName("details").HasColumnType("jsonb");
            b.Property(x => x.ErrorMessage).HasColumnName("error_message");
            b.Property(x => x.StartedAt).HasColumnName("started_at").ValueGeneratedOnAdd();
            b.Property(x => x.CompletedAt).HasColumnName("completed_at");
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Restrict);
            // Mig 121 (ledger isolation Phase 2): the DB enforces a
            // COMPOSITE FK (feed_connection_id, ledger_id) →
            // feed_connections(id, ledger_id) with
            // `ON DELETE SET NULL (feed_connection_id)` — only the FK
            // column is nulled, ledger_id (NOT NULL) is untouched.
            // EF can't model a composite SetNull where one component
            // (LedgerId) is non-nullable, so we keep the single-column
            // navigation here; isolation is fully enforced by the DB
            // composite FK regardless of EF's model.
            b.HasOne<FeedConnectionRow>().WithMany()
                .HasForeignKey(x => x.FeedConnectionId)
                .OnDelete(DeleteBehavior.SetNull);
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.TriggeredByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<LedgerOperationErrorRow>(b =>
        {
            b.ToTable("ledger_operation_errors");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerOperationId).HasColumnName("ledger_operation_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Code).HasColumnName("code");
            b.Property(x => x.Message).HasColumnName("message");
            b.Property(x => x.SimpleFinConnectionId).HasColumnName("simplefin_connection_id");
            b.Property(x => x.SimpleFinAccountId).HasColumnName("simplefin_account_id");
            b.Property(x => x.ProviderKey).HasColumnName("provider_key");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<LedgerOperationRow>().WithMany()
                .HasForeignKey(x => x.LedgerOperationId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<LedgerOperationPromotionRow>(b =>
        {
            b.ToTable("ledger_operation_promotions");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerOperationId).HasColumnName("ledger_operation_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.WasAmount).HasColumnName("was_amount");
            b.Property(x => x.BecameAmount).HasColumnName("became_amount");
            b.Property(x => x.PromotedAt).HasColumnName("promoted_at").ValueGeneratedOnAdd();
            b.HasOne<LedgerOperationRow>().WithMany()
                .HasForeignKey(x => x.LedgerOperationId)
                .OnDelete(DeleteBehavior.Cascade);
            // Mig 121 (ledger isolation Phase 2): composite FK
            // (header_id, ledger_id) → txn_headers(id, ledger_id) so a
            // promotion can only reference a header in its own ledger.
            // CASCADE has no NOT-NULL-column conflict (it deletes the
            // whole row), so EF models the composite directly.
            b.HasOne<TxnHeaderRow>().WithMany()
                .HasForeignKey(x => new { x.HeaderId, x.LedgerId })
                .HasPrincipalKey(h => new { h.Id, h.LedgerId })
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<AccountRow>(b =>
        {
            b.ToTable("accounts");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.ParentId).HasColumnName("parent_id");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.AccountType).HasColumnName("account_type");
            b.Property(x => x.CategoryKind).HasColumnName("category_kind");
            b.Property(x => x.CurrencyCode).HasColumnName("currency_code");
            b.Property(x => x.OpeningBalance).HasColumnName("opening_balance");
            b.Property(x => x.OpenedOn).HasColumnName("opened_on");
            b.Property(x => x.IsActive).HasColumnName("is_active");
            b.Property(x => x.TaxStatus).HasColumnName("tax_status");   // ADR-0066 / mig 149
            b.Property(x => x.CountsInNetWorth).HasColumnName("counts_in_net_worth"); // FU-113 / mig 308
            b.Property(x => x.DefaultDividendCategoryId).HasColumnName("default_dividend_category_id"); // FU-055 / mig 315
            b.Property(x => x.DefaultFeeCategoryId).HasColumnName("default_fee_category_id");           // FU-055 / mig 315
            b.Property(x => x.FeedConnectionId).HasColumnName("feed_connection_id");
            b.Property(x => x.ExternalId).HasColumnName("external_id");
            b.Property(x => x.ImportProviderKey).HasColumnName("import_provider_key");
            b.Property(x => x.IsSystem).HasColumnName("is_system");
            b.Property(x => x.HoldingsAccountId).HasColumnName("holdings_account_id");
            b.Property(x => x.Notes).HasColumnName("notes");
            b.Property(x => x.AccountNumber).HasColumnName("account_number");
            b.Property(x => x.InstitutionName).HasColumnName("institution_name");
            b.Property(x => x.RoutingNumber).HasColumnName("routing_number");
            b.Property(x => x.AccountUrl).HasColumnName("account_url");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.LastSimpleFinSyncAt).HasColumnName("last_simplefin_sync_at");
            b.Property(x => x.IsTradeCommission).HasColumnName("is_trade_commission");
            // Mig 110 / ADR-0035 §3: verbatim per-account provider JSON.
            b.Property(x => x.ProviderRawPayload).HasColumnName("provider_raw_payload").HasColumnType("jsonb");
            b.Property(x => x.Version).HasColumnName("version"); // ADR-0126 / mig 317; not a concurrency token

            // accounts.ledger_id → ledgers(id) ON DELETE RESTRICT
            // (ADR-0020 Phase A anchor).
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Restrict);

            // accounts.parent_id → accounts(id) ON DELETE SET NULL
            // (self-FK; only legal on category rows).
            //
            // Mig 121 (ledger isolation Phase 2): the DB enforces a
            // COMPOSITE FK (parent_id, ledger_id) → accounts(id, ledger_id)
            // with `ON DELETE SET NULL (parent_id)` — Postgres nulls only
            // the FK column, leaving the row's NOT-NULL ledger_id intact.
            // EF cannot model a composite SetNull when one component
            // (LedgerId) is non-nullable (and this is a self-ref to boot),
            // so we keep the single-column navigation. The DB composite FK
            // fully enforces cross-ledger isolation; EF just models the
            // column nav for change-tracking.
            b.HasOne<AccountRow>().WithMany()
                .HasForeignKey(x => x.ParentId)
                .OnDelete(DeleteBehavior.SetNull);

            // accounts.feed_connection_id → feed_connections(id) ON DELETE SET NULL
            //
            // Mig 121: DB enforces COMPOSITE FK (feed_connection_id,
            // ledger_id) → feed_connections(id, ledger_id) with
            // `ON DELETE SET NULL (feed_connection_id)`. Single-column nav
            // kept for the same non-nullable-LedgerId reason as above; DB
            // composite FK enforces isolation.
            b.HasOne<FeedConnectionRow>().WithMany()
                .HasForeignKey(x => x.FeedConnectionId)
                .OnDelete(DeleteBehavior.SetNull);

            // accounts.holdings_account_id → accounts(id) ON DELETE SET NULL
            // (self-FK linking a brokerage to its system-managed holdings
            // sibling per ADR-0019). Distinct relationship from parent_id
            // — both are self-FKs but mean different things, so they get
            // separate HasOne configurations.
            //
            // Mig 121: DB enforces COMPOSITE FK (holdings_account_id,
            // ledger_id) → accounts(id, ledger_id) with
            // `ON DELETE SET NULL (holdings_account_id)`. Single-column nav
            // kept (non-nullable LedgerId + self-ref); DB composite FK
            // enforces isolation.
            b.HasOne<AccountRow>().WithMany()
                .HasForeignKey(x => x.HoldingsAccountId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // loan_terms (migration 127, ADR-0050). The importer seeds it (Dapper);
        // the API reads it to compute the loan split AND (slice 3) writes it from
        // the account editor — "import seeds once, Coffer owns it" (ADR-0050 D10). Writes
        // go through Add (insert) / ExecuteUpdateAsync (update); the create path
        // saves the loan account BEFORE its terms, so the (account_id, ledger_id)
        // FK is satisfied without an EF navigation (the interest/escrow FKs point
        // at pre-existing accounts). FKs remain DB-enforced.
        modelBuilder.Entity<LoanTermsRow>(b =>
        {
            b.ToTable("loan_terms");
            b.HasKey(x => x.AccountId);
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.OriginalPrincipal).HasColumnName("original_principal");
            b.Property(x => x.AnnualInterestRate).HasColumnName("annual_interest_rate");
            b.Property(x => x.Points).HasColumnName("points");
            b.Property(x => x.PaymentCount).HasColumnName("payment_count");
            b.Property(x => x.PaymentsPerYear).HasColumnName("payments_per_year");
            b.Property(x => x.FirstPaymentDate).HasColumnName("first_payment_date");
            b.Property(x => x.EscrowAmount).HasColumnName("escrow_amount");
            b.Property(x => x.InterestAccountId).HasColumnName("interest_account_id");
            b.Property(x => x.EscrowAccountId).HasColumnName("escrow_account_id");
            b.Property(x => x.PaymentIsComputed).HasColumnName("payment_is_computed");
            b.Property(x => x.FixedPayment).HasColumnName("fixed_payment");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
        });

        // user_preferences (ADR-0057 / mig 134): general per-(user, ledger)
        // preference store. Composite key (user, ledger, namespace); value is a
        // namespace-typed jsonb document.
        modelBuilder.Entity<UserPreferenceRow>(b =>
        {
            b.ToTable("user_preferences");
            b.HasKey(x => new { x.UserId, x.LedgerId, x.Namespace });
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Namespace).HasColumnName("namespace");
            b.Property(x => x.ValueJson).HasColumnName("value").HasColumnType("jsonb");
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.HasOne<UserRow>().WithMany().HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<LedgerRow>().WithMany().HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // scheduled_jobs (mig 136): per-(ledger, job_type) daily scheduler.
        modelBuilder.Entity<ScheduledJobRow>(b =>
        {
            b.ToTable("scheduled_jobs");
            b.HasKey(x => new { x.LedgerId, x.JobType });
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.JobType).HasColumnName("job_type");
            b.Property(x => x.Enabled).HasColumnName("enabled");
            b.Property(x => x.HourLocal).HasColumnName("hour_local");
            b.Property(x => x.MinuteLocal).HasColumnName("minute_local");
            b.Property(x => x.Timezone).HasColumnName("timezone");
            b.Property(x => x.ConfiguredByUserId).HasColumnName("configured_by_user_id");
            b.Property(x => x.LastRunAt).HasColumnName("last_run_at");
            b.Property(x => x.NextRunAt).HasColumnName("next_run_at");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.Property(x => x.ConsecutiveFailures).HasColumnName("consecutive_failures");
            b.Property(x => x.DisabledReason).HasColumnName("disabled_reason");
            b.Property(x => x.LastError).HasColumnName("last_error");
            b.Property(x => x.LastFailureAt).HasColumnName("last_failure_at");
            b.Property(x => x.LastSuccessAt).HasColumnName("last_success_at");
            b.HasOne<LedgerRow>().WithMany().HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<UserRow>().WithMany().HasForeignKey(x => x.ConfiguredByUserId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // global_scheduled_jobs (mig 139): deployment-wide (non-ledger) daily
        // schedules, keyed by job_type alone. The backup row also holds the
        // master-KEK-sealed backup passphrase. Service-role only (no per-ledger
        // RLS predicate); the user FK is SET NULL on delete (nullable).
        modelBuilder.Entity<GlobalScheduledJobRow>(b =>
        {
            b.ToTable("global_scheduled_jobs");
            b.HasKey(x => x.JobType);
            b.Property(x => x.JobType).HasColumnName("job_type");
            b.Property(x => x.Enabled).HasColumnName("enabled");
            b.Property(x => x.HourLocal).HasColumnName("hour_local");
            b.Property(x => x.MinuteLocal).HasColumnName("minute_local");
            b.Property(x => x.Timezone).HasColumnName("timezone");
            b.Property(x => x.PassphraseCiphertext).HasColumnName("passphrase_ciphertext");
            b.Property(x => x.ConfiguredByUserId).HasColumnName("configured_by_user_id");
            b.Property(x => x.LastRunAt).HasColumnName("last_run_at");
            b.Property(x => x.NextRunAt).HasColumnName("next_run_at");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.Property(x => x.ConsecutiveFailures).HasColumnName("consecutive_failures");
            b.Property(x => x.DisabledReason).HasColumnName("disabled_reason");
            b.Property(x => x.LastError).HasColumnName("last_error");
            b.Property(x => x.LastFailureAt).HasColumnName("last_failure_at");
            b.Property(x => x.LastSuccessAt).HasColumnName("last_success_at");
            b.HasOne<UserRow>().WithMany().HasForeignKey(x => x.ConfiguredByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // drive_sync (mig 142, ADR-0062): deployment-wide singleton Google
        // Drive backup-destination config. Service-role only; the OAuth blob is
        // master-KEK-sealed.
        modelBuilder.Entity<DriveSyncRow>(b =>
        {
            b.ToTable("drive_sync");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.Enabled).HasColumnName("enabled");
            b.Property(x => x.OauthCiphertext).HasColumnName("oauth_ciphertext");
            b.Property(x => x.FolderId).HasColumnName("folder_id");
            b.Property(x => x.FolderName).HasColumnName("folder_name");
            b.Property(x => x.InstallId).HasColumnName("install_id");
            b.Property(x => x.ConnectedEmail).HasColumnName("connected_email");
            b.Property(x => x.LastSyncAt).HasColumnName("last_sync_at");
            b.Property(x => x.LastSyncStatus).HasColumnName("last_sync_status");
            b.Property(x => x.LastSyncError).HasColumnName("last_sync_error");
            b.Property(x => x.ConfiguredByUserId).HasColumnName("configured_by_user_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.HasOne<UserRow>().WithMany().HasForeignKey(x => x.ConfiguredByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // drive_mirrored_backups (mig 251, FU-064): the ids this install uploaded to
        // Drive. Service-role only.
        modelBuilder.Entity<DriveMirroredBackupRow>(b =>
        {
            b.ToTable("drive_mirrored_backups");
            b.HasKey(x => x.BackupId);
            b.Property(x => x.BackupId).HasColumnName("backup_id");
            b.Property(x => x.MirroredAt).HasColumnName("mirrored_at").ValueGeneratedOnAdd();
            b.Property(x => x.DeletedAt).HasColumnName("deleted_at");
        });

        // oidc_server_keys (mig 253, FU-069): the OAuth server's keys, master-KEK-sealed.
        // Service-role only.
        modelBuilder.Entity<OidcServerKeysRow>(b =>
        {
            b.ToTable("oidc_server_keys");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
            b.Property(x => x.SigningKeyCiphertext).HasColumnName("signing_key_ciphertext");
            b.Property(x => x.EncryptionKeyCiphertext).HasColumnName("encryption_key_ciphertext");
            b.Property(x => x.CreatedAt).HasColumnName("created_at");
        });

        // upgrade_repo_token (mig 269, ADR-0110): the private-fork release token, master-KEK-sealed.
        // Service-role only.
        modelBuilder.Entity<UpgradeRepoTokenRow>(b =>
        {
            b.ToTable("upgrade_repo_token");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
            b.Property(x => x.TokenCiphertext).HasColumnName("token_ciphertext");
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.Property(x => x.UpdatedBy).HasColumnName("updated_by");
        });

        // backup_settings (mig 161, ADR-0074): singleton retention policy that
        // governs local pruning + the Drive mirror. Service-role only.
        modelBuilder.Entity<BackupSettingsRow>(b =>
        {
            b.ToTable("backup_settings");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.RetentionDaily).HasColumnName("retention_daily");
            b.Property(x => x.RetentionWeekly).HasColumnName("retention_weekly");
            b.Property(x => x.RetentionMonthly).HasColumnName("retention_monthly");
            b.Property(x => x.ConfiguredByUserId).HasColumnName("configured_by_user_id");
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.HasOne<UserRow>().WithMany().HasForeignKey(x => x.ConfiguredByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<BackupPinRow>(b =>
        {
            b.ToTable("backup_pins");
            b.HasKey(x => x.ArtifactId);
            b.Property(x => x.ArtifactId).HasColumnName("artifact_id");
            b.Property(x => x.PinnedByUserId).HasColumnName("pinned_by_user_id");
            b.Property(x => x.Kind).HasColumnName("kind");
            b.Property(x => x.Label).HasColumnName("label");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<UserRow>().WithMany().HasForeignKey(x => x.PinnedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // system_settings (mig 147, ADR-0063 §D8): deployment-global key/value
        // settings store, keyed by `key`; `value` is JSONB (raw text on the
        // entity). Service-role only; updated_by SET NULL on user delete.
        modelBuilder.Entity<SystemSettingRow>(b =>
        {
            b.ToTable("system_settings");
            b.HasKey(x => x.Key);
            b.Property(x => x.Key).HasColumnName("key");
            b.Property(x => x.ValueJson).HasColumnName("value").HasColumnType("jsonb");
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.Property(x => x.UpdatedBy).HasColumnName("updated_by");
            b.HasOne<UserRow>().WithMany().HasForeignKey(x => x.UpdatedBy)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // Deployment-level admin audit (ADR-0092 D2, migration 191). Append-only:
        // the entity is init-only and nothing here updates or deletes.
        modelBuilder.Entity<AdminAuditEventRow>(b =>
        {
            b.ToTable("admin_audit_events");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.OccurredAt).HasColumnName("occurred_at");
            b.Property(x => x.Action).HasColumnName("action");
            b.Property(x => x.ActorUserId).HasColumnName("actor_user_id");
            b.Property(x => x.Detail).HasColumnName("detail");
            b.HasOne<UserRow>().WithMany().HasForeignKey(x => x.ActorUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // Migration 207 — deployment-scope notifications (ADR-0096 D1). No
        // ledger_id: this table is about the installation, so its rows outlive
        // every ledger and its authorization question is admin, not grant.
        modelBuilder.Entity<SystemEventRow>(b =>
        {
            b.ToTable("system_events");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.OccurredAt).HasColumnName("occurred_at").ValueGeneratedOnAdd();
            b.Property(x => x.Severity).HasColumnName("severity");
            b.Property(x => x.Topic).HasColumnName("topic");
            b.Property(x => x.EventKey).HasColumnName("event_key");
            b.Property(x => x.Summary).HasColumnName("summary");
            b.Property(x => x.DetailJson).HasColumnName("detail").HasColumnType("jsonb");
        });

        // Migration 207 — delivery targets. config_ciphertext is sealed with the
        // master key (ADR-0096 D8); nothing here ever holds it in plain text.
        modelBuilder.Entity<NotificationSubscriberRow>(b =>
        {
            b.ToTable("notification_subscribers");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.SubscriberKey).HasColumnName("subscriber_key");
            b.Property(x => x.DisplayName).HasColumnName("display_name");
            b.Property(x => x.IsEnabled).HasColumnName("is_enabled");
            b.Property(x => x.MinSeverity).HasColumnName("min_severity");
            b.Property(x => x.Topics).HasColumnName("topics");
            b.Property(x => x.Monitors).HasColumnName("monitors");
            b.Property(x => x.ConfigCiphertext).HasColumnName("config_ciphertext");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.Property(x => x.LastSuccessAt).HasColumnName("last_success_at");
            b.Property(x => x.LastFailureAt).HasColumnName("last_failure_at");
            b.Property(x => x.LastError).HasColumnName("last_error");
            b.Property(x => x.ConsecutiveFailures).HasColumnName("consecutive_failures");
        });

        // Migration 208 — the ledger half. Same shape as the system tables plus a
        // ledger_id, and RLS-gated by grant rather than admin.
        modelBuilder.Entity<LedgerEventRow>(b =>
        {
            b.ToTable("ledger_events");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.OccurredAt).HasColumnName("occurred_at").ValueGeneratedOnAdd();
            b.Property(x => x.Severity).HasColumnName("severity");
            b.Property(x => x.Topic).HasColumnName("topic");
            b.Property(x => x.EventKey).HasColumnName("event_key");
            b.Property(x => x.Summary).HasColumnName("summary");
            b.Property(x => x.DetailJson).HasColumnName("detail").HasColumnType("jsonb");
        });

        modelBuilder.Entity<FeedCsvMappingRow>(b =>
        {
            b.ToTable("feed_csv_mappings");
            b.HasKey(x => x.Id);
            // Every column named explicitly. EF's default would emit "DefinitionYaml",
            // which matches no column in the snake_case schema, so a missing
            // HasColumnName fails every write to the table.
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.DefinitionYaml).HasColumnName("definition_yaml");
            b.Property(x => x.SchemaVersion).HasColumnName("schema_version");
            b.Property(x => x.CreatedAt).HasColumnName("created_at");
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
        });

        modelBuilder.Entity<BudgetTargetRow>(b =>
        {
            b.ToTable("budget_targets");
            b.HasKey(x => x.Id);
            // Every column named explicitly, for the reason stated on
            // FeedCsvMappingRow above: EF's default would emit "TargetMonth", which
            // matches no column in the snake_case schema, so a missing HasColumnName
            // fails every write to the table.
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.CategoryId).HasColumnName("category_id");
            b.Property(x => x.TargetMonth).HasColumnName("target_month");
            b.Property(x => x.Amount).HasColumnName("amount");
            // Migration 280 (ADR-0114 D12): the currency the amount was typed in.
            b.Property(x => x.CurrencyCode).HasColumnName("currency_code");
            b.Property(x => x.CreatedAt).HasColumnName("created_at");
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.Property(x => x.Version).HasColumnName("version"); // ADR-0126 / mig 317; not a concurrency token
        });

        modelBuilder.Entity<LedgerNotificationSubscriberRow>(b =>
        {
            b.ToTable("ledger_notification_subscribers");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.SubscriberKey).HasColumnName("subscriber_key");
            b.Property(x => x.DisplayName).HasColumnName("display_name");
            b.Property(x => x.IsEnabled).HasColumnName("is_enabled");
            b.Property(x => x.MinSeverity).HasColumnName("min_severity");
            b.Property(x => x.Topics).HasColumnName("topics");
            b.Property(x => x.Monitors).HasColumnName("monitors");
            b.Property(x => x.ConfigCiphertext).HasColumnName("config_ciphertext");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
            b.Property(x => x.LastSuccessAt).HasColumnName("last_success_at");
            b.Property(x => x.LastFailureAt).HasColumnName("last_failure_at");
            b.Property(x => x.LastError).HasColumnName("last_error");
            b.Property(x => x.ConsecutiveFailures).HasColumnName("consecutive_failures");
        });

        // ----- Investment surface (read-only at this layer) ----------
        modelBuilder.Entity<SecurityRow>(b =>
        {
            b.ToTable("securities");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Ticker).HasColumnName("ticker");
            b.Property(x => x.Cusip).HasColumnName("cusip");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.AssetClass).HasColumnName("asset_class");
            // Rich classification (ADR-0067 / mig 150).
            b.Property(x => x.VehicleType).HasColumnName("vehicle_type");
            b.Property(x => x.Region).HasColumnName("region");
            b.Property(x => x.EquitySize).HasColumnName("equity_size");
            b.Property(x => x.EquityStyle).HasColumnName("equity_style");
            b.Property(x => x.FiDuration).HasColumnName("fi_duration");
            b.Property(x => x.FiCredit).HasColumnName("fi_credit");
            b.Property(x => x.TaxCharacter).HasColumnName("tax_character");
            b.Property(x => x.ClassificationSource).HasColumnName("classification_source");
            b.Property(x => x.ClassificationConfidence).HasColumnName("classification_confidence");
            b.Property(x => x.Exchange).HasColumnName("exchange");
            b.Property(x => x.IsActive).HasColumnName("is_active");
            // ADR-0054 D2 (slice A2): market-data override knobs.
            b.Property(x => x.QuoteSymbol).HasColumnName("quote_symbol");
            b.Property(x => x.AutoPrice).HasColumnName("auto_price");
            b.Property(x => x.QuoteSymbolPublic).HasColumnName("quote_symbol_public");
            // ADR-0114 D5 (mig 300).
            b.Property(x => x.QuoteCurrencyConfirmedAt).HasColumnName("quote_currency_confirmed_at");
            b.Property(x => x.ShareDecimals).HasColumnName("share_decimals");
            b.Property(x => x.Version).HasColumnName("version"); // ADR-0126 / mig 317; not a concurrency token
            b.Property(x => x.ExternalId).HasColumnName("external_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();

            // securities.ledger_id → ledgers(id) ON DELETE RESTRICT
            // (ADR-0020 Phase A: securities are ledger-scoped via the
            // ledger_id column, not through the account FK chain).
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // security_components (mig 150, ADR-0067): multi-asset look-through.
        modelBuilder.Entity<SecurityComponentRow>(b =>
        {
            b.ToTable("security_components");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            // Migration 247: denormalized ledger (composite FK to securities).
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.ComponentAssetClass).HasColumnName("component_asset_class");
            b.Property(x => x.ComponentRegion).HasColumnName("component_region");
            b.Property(x => x.Weight).HasColumnName("weight");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<SecurityRow>().WithMany()
                .HasForeignKey(x => x.SecurityId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<HoldingRow>(b =>
        {
            b.ToTable("holdings");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            // Migration 049: denormalized ledger; the DB composite
            // FKs (account_id, ledger_id) and (security_id, ledger_id)
            // both reference this column. EF tracks only the simple
            // FKs (composite FKs without a navigation property are
            // awkward in EF); the DB is the authority on ledger
            // coherence.
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.CostBasis).HasColumnName("cost_basis");
            b.Property(x => x.AsOf).HasColumnName("as_of");

            // holdings.account_id → accounts(id, ledger_id) ON DELETE RESTRICT
            // (DB composite FK; EF declares the single-column FK only)
            b.HasOne<AccountRow>().WithMany()
                .HasForeignKey(x => x.AccountId)
                .OnDelete(DeleteBehavior.Restrict);

            // holdings.security_id → securities(id, ledger_id) ON DELETE RESTRICT
            b.HasOne<SecurityRow>().WithMany()
                .HasForeignKey(x => x.SecurityId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<LotRow>(b =>
        {
            b.ToTable("lots");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.HoldingId).HasColumnName("holding_id");
            b.Property(x => x.LegId).HasColumnName("leg_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.UnitCost).HasColumnName("unit_cost");
            b.Property(x => x.AcquiredAt).HasColumnName("acquired_at");
            b.Property(x => x.IsClosed).HasColumnName("is_closed");

            // lots.holding_id → holdings(id) ON DELETE CASCADE.
            b.HasOne<HoldingRow>().WithMany()
                .HasForeignKey(x => x.HoldingId)
                .OnDelete(DeleteBehavior.Cascade);
            // lots.leg_id → txn_legs(id) ON DELETE CASCADE.
            b.HasOne<TxnLegRow>().WithMany()
                .HasForeignKey(x => x.LegId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // realized_gains (mig 148, ADR-0064): per-sale FIFO realized gains,
        // written by the recompute function. FKs declared per engineering
        // standards even though the recompute owns all writes.
        modelBuilder.Entity<RealizedGainRow>(b =>
        {
            b.ToTable("realized_gains");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.SellLegId).HasColumnName("sell_leg_id");
            b.Property(x => x.SoldAt).HasColumnName("sold_at");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.Proceeds).HasColumnName("proceeds");
            b.Property(x => x.CostBasisSold).HasColumnName("cost_basis_sold");
            b.Property(x => x.RealizedGain).HasColumnName("realized_gain");
            // Mig 169 (ADR-0064 D2): long-term portion of the sale.
            b.Property(x => x.ProceedsLt).HasColumnName("proceeds_lt");
            b.Property(x => x.CostBasisSoldLt).HasColumnName("cost_basis_sold_lt");
            b.Property(x => x.RealizedGainLt).HasColumnName("realized_gain_lt");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<LedgerRow>().WithMany().HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<AccountRow>().WithMany().HasForeignKey(x => x.AccountId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<SecurityRow>().WithMany().HasForeignKey(x => x.SecurityId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<TxnLegRow>().WithMany().HasForeignKey(x => x.SellLegId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<SecurityPriceRow>(b =>
        {
            b.ToTable("security_prices");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            // Migration 049: denormalized ledger.
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Price).HasColumnName("price");
            b.Property(x => x.CurrencyCode).HasColumnName("currency_code");
            // ADR-0070: one price per (security, day). The entity is a DateOnly,
            // which Npgsql maps to a `date` column natively — symmetric round-trip,
            // no Kind, no TZ day-shift. No column-type override needed.
            b.Property(x => x.PriceDate).HasColumnName("price_date");
            b.Property(x => x.High).HasColumnName("high");
            b.Property(x => x.Low).HasColumnName("low");
            b.Property(x => x.Volume).HasColumnName("volume");
            // ADR-0054 D2: price origin tag (import / fetch / manual).
            b.Property(x => x.Source).HasColumnName("source");

            // security_prices.security_id → securities(id) ON DELETE CASCADE
            b.HasOne<SecurityRow>().WithMany()
                .HasForeignKey(x => x.SecurityId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // The outside market series (mig 280, ADR-0114 D6). Every column named
        // explicitly, for the reason stated on FeedCsvMappingRow above. Each ledger_id
        // references ledgers(id) ON DELETE CASCADE; none of the four references another
        // ledger table (benchmark_growth outlives the benchmark it was fetched for).
        modelBuilder.Entity<LedgerBenchmarkRow>(b =>
        {
            b.ToTable("ledger_benchmarks");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Symbol).HasColumnName("symbol");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.CurrencyCode).HasColumnName("currency_code");
            b.Property(x => x.Position).HasColumnName("position");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<BenchmarkGrowthRow>(b =>
        {
            b.ToTable("benchmark_growth");
            b.HasKey(x => new { x.LedgerId, x.Symbol, x.GrowthDate });
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Symbol).HasColumnName("symbol");
            // A DateOnly against a `date` column, as security_prices.price_date.
            b.Property(x => x.GrowthDate).HasColumnName("growth_date");
            b.Property(x => x.Growth).HasColumnName("growth");
            b.Property(x => x.Source).HasColumnName("source");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<FxRateRow>(b =>
        {
            b.ToTable("fx_rates");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id").ValueGeneratedOnAdd();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.FromCurrency).HasColumnName("from_currency");
            b.Property(x => x.ToCurrency).HasColumnName("to_currency");
            b.Property(x => x.RateDate).HasColumnName("rate_date");
            b.Property(x => x.Rate).HasColumnName("rate");
            b.Property(x => x.Source).HasColumnName("source");
            b.Property(x => x.Upstream).HasColumnName("upstream");
            b.Property(x => x.EnteredByUserId).HasColumnName("entered_by_user_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
            // fx_rates.entered_by_user_id → users(id) ON DELETE SET NULL: a manual rate
            // outlives its author and stays manual.
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.EnteredByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<FxPairCoverageRow>(b =>
        {
            b.ToTable("fx_pair_coverage");
            b.HasKey(x => new { x.LedgerId, x.FromCurrency, x.ToCurrency });
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.FromCurrency).HasColumnName("from_currency");
            b.Property(x => x.ToCurrency).HasColumnName("to_currency");
            b.Property(x => x.FetchedFromDate).HasColumnName("fetched_from_date");
            b.Property(x => x.FetchedThroughDate).HasColumnName("fetched_through_date");
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // Keyed by symbol with no reference to ledger_benchmarks: kept after a removal.
        modelBuilder.Entity<BenchmarkCoverageRow>(b =>
        {
            b.ToTable("benchmark_coverage");
            b.HasKey(x => new { x.LedgerId, x.Symbol });
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Symbol).HasColumnName("symbol");
            b.Property(x => x.FetchedFromDate).HasColumnName("fetched_from_date");
            b.Property(x => x.FetchedThroughDate).HasColumnName("fetched_through_date");
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // ADR-0031 Phase 3a: per-provider security id → securities.id
        // map. Composite FK (security_id, ledger_id) per migration 049
        // pattern so the row's ledger_id stays coherent with the
        // referenced security's ledger (a structural guarantee for
        // the flattened RLS policy from migration 075).
        modelBuilder.Entity<ProviderSecurityMappingRow>(b =>
        {
            b.ToTable("provider_security_mappings");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.ProviderKey).HasColumnName("provider_key");
            b.Property(x => x.ProviderSecurityId).HasColumnName("provider_security_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at");
            b.Property(x => x.CreatedByUserId).HasColumnName("created_by_user_id");

            // provider_security_mappings.ledger_id → ledgers(id) ON DELETE CASCADE
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);

            // provider_security_mappings.(security_id, ledger_id)
            //   → securities(id, ledger_id) ON DELETE RESTRICT
            // Mirrors the composite FK pattern from migration 049.
            // RESTRICT so deleting a security doesn't silently orphan
            // a mapping — the user must re-link or delete the mapping
            // first.
            b.HasOne<SecurityRow>().WithMany()
                .HasForeignKey(x => new { x.SecurityId, x.LedgerId })
                .HasPrincipalKey(s => new { s.Id, s.LedgerId })
                .OnDelete(DeleteBehavior.Restrict);

            // provider_security_mappings.created_by_user_id → users(id)
            // ON DELETE SET NULL — audit attribution survives user
            // deletion as NULL.
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.CreatedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // DbUp's __schema_migrations table — read-only EF mapping so
        // the snapshots repo can stamp the live schema version onto
        // new snapshots. The column names are DbUp's defaults.
        modelBuilder.Entity<SchemaMigrationRow>(b =>
        {
            b.ToTable("__schema_migrations");
            b.HasKey(x => x.SchemaVersionsId);
            b.Property(x => x.SchemaVersionsId).HasColumnName("schemaversionsid");
            b.Property(x => x.ScriptName).HasColumnName("scriptname");
            b.Property(x => x.Applied).HasColumnName("applied");
        });

        // ADR-0037 / mig 111: ledger_snapshots. Server-side capped
        // pre-risk-safety-net snapshots of the user-curated graph.
        modelBuilder.Entity<LedgerSnapshotRow>(b =>
        {
            b.ToTable("ledger_snapshots");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at");
            b.Property(x => x.CreatedByUserId).HasColumnName("created_by_user_id");
            b.Property(x => x.Kind).HasColumnName("kind");
            b.Property(x => x.Description).HasColumnName("description");
            b.Property(x => x.SchemaVersion).HasColumnName("schema_version");
            b.Property(x => x.Content).HasColumnName("content");
            b.Property(x => x.ContentSizeUncompressed).HasColumnName("content_size_uncompressed");
            // v2 payload (mig 179): server-side jsonb; NON-NULL marks a v2 snapshot.
            // Never SELECTed in full — callers project `ContentJson != null` only.
            b.Property(x => x.ContentJson).HasColumnName("content_json").HasColumnType("jsonb");
            b.Property(x => x.LedgerDigest).HasColumnName("ledger_digest");

            // ledger_snapshots.ledger_id → ledgers(id) ON DELETE CASCADE
            // Snapshots are per-ledger artifacts; deleting the ledger
            // sweeps them.
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);

            // ledger_snapshots.created_by_user_id → users(id) ON DELETE RESTRICT
            // Auto-snaps reference the seeded system user (which we
            // never delete); manual snaps reference real users.
            // RESTRICT prevents accidental loss of audit attribution
            // by user deletion — if a real user is being deleted,
            // their snapshots must be handled first.
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.CreatedByUserId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // ADR-0022 normalised tables (migration 022). Configured up-
        // front so the API can write through the EF DbSets once
        // migration 023 swings the view onto these tables. Until then
        // the read surface (resolved_transactions) is still backed by
        // `transactions`; these entities are registered but unused.
        modelBuilder.Entity<TxnHeaderRow>(b =>
        {
            b.ToTable("txn_headers");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Origin).HasColumnName("origin");
            b.Property(x => x.ExternalId).HasColumnName("external_id");
            b.Property(x => x.Payee).HasColumnName("payee");
            b.Property(x => x.Memo).HasColumnName("memo");
            b.Property(x => x.PostedAt).HasColumnName("posted_at");
            b.Property(x => x.TransactedAt).HasColumnName("transacted_at");
            b.Property(x => x.CheckNumber).HasColumnName("check_number");
            b.Property(x => x.IsPending).HasColumnName("is_pending");
            b.Property(x => x.IsHidden).HasColumnName("is_hidden");
            b.Property(x => x.IsMergedInto).HasColumnName("is_merged_into");
            b.Property(x => x.ImportSource).HasColumnName("import_source");
            b.Property(x => x.OnlineMatchFitid).HasColumnName("online_match_fitid");
            b.Property(x => x.OnlineMatchFiId).HasColumnName("online_match_fi_id");
            b.Property(x => x.NeedsReview).HasColumnName("needs_review");
            // Migration 047 — investment-action moved from per-leg to
            // per-header (one event = one action across all postings).
            b.Property(x => x.Action).HasColumnName("action");
            // Migration 076 — ADR-0031 Phase 3c ingest classifier hints.
            // (`ingest_security_id` retired in migration 115 / ADR-0038:
            // resolved dynamically by `resolved_transactions` via a JOIN
            // against `provider_security_mappings`; no header column.)
            b.Property(x => x.IngestActionHint).HasColumnName("ingest_action_hint");
            // Migration 113 — OFX investment-row prefill carriers.
            b.Property(x => x.IngestShares).HasColumnName("ingest_shares");
            b.Property(x => x.IngestUnitPrice).HasColumnName("ingest_unit_price");
            b.Property(x => x.IngestFee).HasColumnName("ingest_fee");
            b.Property(x => x.IngestAmount).HasColumnName("ingest_amount");
            // Migration 301 (ADR-0114 D15): why a promote-on-clear held the row for review.
            b.Property(x => x.ReviewClearedAmount).HasColumnName("review_cleared_amount").HasColumnType("numeric");
            b.Property(x => x.ReviewClearedByMatch).HasColumnName("review_cleared_by_match");
            // Migration 316 (ADR-0125): the edit version. Deliberately NOT a concurrency token:
            // the transaction repositories check it under the ledger write lock and bump it
            // in the same save; system writers never touch it.
            b.Property(x => x.Version).HasColumnName("version");
            // Migration 114 — OFX security ticker hint (provider_id
            // string used to record the provider_security_mapping
            // on Accept, so future ingests auto-resolve).
            b.Property(x => x.IngestSecurityTickerHint).HasColumnName("ingest_security_ticker_hint");
            // Migration 078 — ADR-0031 follow-up: raw provider JSON.
            // EF stores string columns as TEXT by default; the
            // HasColumnType("jsonb") override gives Postgres the
            // proper type so the user can run JSONB operators
            // (`payload->>'description'`) for ad-hoc classifier
            // iteration without a per-query cast.
            b.Property(x => x.ProviderRawPayload)
                .HasColumnName("provider_raw_payload")
                .HasColumnType("jsonb");
            // Mig 107: register provenance / merge-winner.
            b.Property(x => x.ProviderKey).HasColumnName("provider_key");
            b.Property(x => x.LedgerOperationId).HasColumnName("ledger_operation_id");
            b.Property(x => x.IsMergeWinner).HasColumnName("is_merge_winner");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            // ADR-0034 v2 (migration 095): monotonic insertion-order
            // tiebreaker. Populated by txn_headers_seq SEQUENCE via
            // DEFAULT nextval(); EF treats it as DB-generated.
            b.Property(x => x.Seq).HasColumnName("seq").ValueGeneratedOnAdd();
            // Mig 124 (ADR-0047): reminder template discriminator + the
            // fired-occurrence back-reference.
            b.Property(x => x.IsRecurringTemplate).HasColumnName("is_recurring_template");
            b.Property(x => x.RecurringTransactionId).HasColumnName("recurring_transaction_id");
            b.Property(x => x.OccurrenceDate).HasColumnName("occurrence_date");

            // FKs per engineering-standards §4.2.2 — every REFERENCES on
            // the schema is configured on the entity.
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Restrict);
            // Mig 121 (ledger isolation Phase 2): DB enforces COMPOSITE FK
            // (is_merged_into, ledger_id) → txn_headers(id, ledger_id) with
            // `ON DELETE SET NULL (is_merged_into)` (self-ref). EF cannot
            // model a composite SetNull when one component (LedgerId) is
            // non-nullable, so we keep the single-column self-ref nav; the
            // DB composite FK fully enforces cross-ledger isolation.
            b.HasOne<TxnHeaderRow>().WithMany()
                .HasForeignKey(x => x.IsMergedInto)
                .OnDelete(DeleteBehavior.SetNull);
            // Mig 124 (ADR-0047): fired occurrence → its series. DB enforces
            // composite (recurring_transaction_id, ledger_id) →
            // recurring_transactions(id, ledger_id) ON DELETE SET NULL; EF
            // models the single-column nav (same pattern as is_merged_into).
            b.HasOne<RecurringTransactionRow>().WithMany()
                .HasForeignKey(x => x.RecurringTransactionId)
                .OnDelete(DeleteBehavior.SetNull);
            // Mig 263: the account the transaction was entered from. DB enforces the
            // composite (originating_account_id, ledger_id) → accounts(id, ledger_id)
            // ON DELETE RESTRICT; EF models the single-column nav, which also orders
            // a new account's INSERT before a header that names it.
            b.Property(x => x.OriginatingAccountId).HasColumnName("originating_account_id");
            b.HasOne<AccountRow>().WithMany()
                .HasForeignKey(x => x.OriginatingAccountId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<RecurringTransactionRow>(b =>
        {
            b.ToTable("recurring_transactions");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.ExternalId).HasColumnName("external_id");
            // Mig 124 (ADR-0047): recurrence metadata.
            b.Property(x => x.Rrule).HasColumnName("rrule");
            b.Property(x => x.SourcePayload).HasColumnName("source_payload").HasColumnType("jsonb");
            b.Property(x => x.AutoCommitDaysBefore).HasColumnName("auto_commit_days_before");
            b.Property(x => x.EstimateSampleCount).HasColumnName("estimate_sample_count");
            b.Property(x => x.TemplateHeaderId).HasColumnName("template_header_id");
            b.Property(x => x.SourceAccountId).HasColumnName("source_account_id");
            b.Property(x => x.StartDate).HasColumnName("start_date");
            b.Property(x => x.EndDate).HasColumnName("end_date");
            b.Property(x => x.NextDueDate).HasColumnName("next_due_date");
            b.Property(x => x.LastAcknowledgedDate).HasColumnName("last_acknowledged_date");
            b.Property(x => x.IsLoanReminder).HasColumnName("is_loan_reminder");
            b.Property(x => x.LoanAccountId).HasColumnName("loan_account_id");
            b.Property(x => x.IsActive).HasColumnName("is_active");
            b.Property(x => x.Origin).HasColumnName("origin");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.Version).HasColumnName("version"); // ADR-0126 / mig 317; not a concurrency token

            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Restrict);
            // Mig 124 (ADR-0047/0048): template_header_id → txn_headers. DB
            // enforces composite (template_header_id, ledger_id) →
            // txn_headers(id, ledger_id) ON DELETE RESTRICT, DEFERRABLE
            // INITIALLY DEFERRED (mutual ref with
            // txn_headers.recurring_transaction_id). EF models the single-
            // column nav; the DB composite FK enforces ledger coherence.
            b.HasOne<TxnHeaderRow>().WithMany()
                .HasForeignKey(x => x.TemplateHeaderId)
                .OnDelete(DeleteBehavior.Restrict);
            // Mig 125 (ADR-0047): source_account_id -> accounts. DB enforces the
            // composite (source_account_id, ledger_id) -> accounts(id, ledger_id)
            // ON DELETE RESTRICT; EF models the single-column nav.
            b.HasOne<AccountRow>().WithMany()
                .HasForeignKey(x => x.SourceAccountId)
                .OnDelete(DeleteBehavior.Restrict);
            // Mig 168: loan_account_id -> accounts (the managed loan-payment
            // reminder link). DB enforces composite (loan_account_id, ledger_id)
            // -> accounts(id, ledger_id) ON DELETE RESTRICT + a partial unique
            // index (one managed reminder per loan). EF models the single-column nav.
            b.HasOne<AccountRow>().WithMany()
                .HasForeignKey(x => x.LoanAccountId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<RecurringOccurrenceExceptionRow>(b =>
        {
            // ADR-0047 D6 / migration 125: one suppressed (series, date) slot.
            b.ToTable("recurring_occurrence_exceptions");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.RecurringTransactionId).HasColumnName("recurring_transaction_id");
            b.Property(x => x.OccurrenceDate).HasColumnName("occurrence_date");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.CreatedByUserId).HasColumnName("created_by_user_id");

            // FKs per engineering-standards §4.2.2 — every REFERENCES configured.
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Cascade);
            // DB enforces composite (recurring_transaction_id, ledger_id) ->
            // recurring_transactions(id, ledger_id) ON DELETE CASCADE; EF models
            // the single-column nav (same pattern as the fired-occurrence link).
            b.HasOne<RecurringTransactionRow>().WithMany()
                .HasForeignKey(x => x.RecurringTransactionId)
                .OnDelete(DeleteBehavior.Cascade);
            // created_by_user_id -> users(id) ON DELETE SET NULL.
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.CreatedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<TxnLegRow>(b =>
        {
            b.ToTable("txn_legs");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            // Migration 049: denormalized from txn_headers.ledger_id.
            // DB composite FKs lock all three references (header,
            // account, security-when-set) to the same ledger.
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.PostingIndex).HasColumnName("posting_index");
            b.Property(x => x.LegMemo).HasColumnName("leg_memo");
            b.Property(x => x.Amount).HasColumnName("amount");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.UnitPrice).HasColumnName("unit_price");
            // Migration 309: the lot an arriving transfer-of-shares leg carries.
            b.Property(x => x.CarriedAcquiredAt).HasColumnName("carried_acquired_at");
            b.Property(x => x.CarriedUnitCost).HasColumnName("carried_unit_cost");
            b.Property(x => x.PostingRole).HasColumnName("posting_role");
            // Denormalized posting counts (migration 120, ADR-0036).
            // ValueGeneratedOnAddOrUpdate so EF treats them as fully
            // DB-owned: it omits them from INSERT (the DB default of 1
            // applies) and never emits them in UPDATE — the recompute fn
            // (fn_recompute_posting_counts_for_header) is the sole writer.
            // EF only ever READS these (e.g. the posting-count check in
            // LedgerConsistencyRepository).
            b.Property(x => x.AccountPostingsOnHeader)
                .HasColumnName("account_postings_on_header")
                .ValueGeneratedOnAddOrUpdate();
            b.Property(x => x.HeaderTotalPostings)
                .HasColumnName("header_total_postings")
                .ValueGeneratedOnAddOrUpdate();
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();

            // The stored memo-and-tags presentation (mig 264), insert-only: a stamped
            // leg is inserted with its values (LegNotes.Stamp), and setting one on a
            // leg already saved throws instead of writing it. Every update is LegNotes'.
            const Microsoft.EntityFrameworkCore.Metadata.PropertySaveBehavior insertOnly =
                Microsoft.EntityFrameworkCore.Metadata.PropertySaveBehavior.Throw;
            b.Property(x => x.NotesKind).HasColumnName("notes_kind").HasConversion<string>().Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesIsReadOnly).HasColumnName("notes_is_read_only").Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesGroupsByHeader).HasColumnName("notes_groups_by_header").Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesMemo).HasColumnName("notes_memo").Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesMemoInherited).HasColumnName("notes_memo_inherited").Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesInheritedMemo).HasColumnName("notes_inherited_memo").Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesInheritFromAccountId).HasColumnName("notes_inherit_from_account_id").Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesTagsInherited).HasColumnName("notes_tags_inherited").Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesHeaderMemo).HasColumnName("notes_header_memo").Metadata.SetAfterSaveBehavior(insertOnly);
            b.Property(x => x.NotesHeaderInPlay).HasColumnName("notes_header_in_play").Metadata.SetAfterSaveBehavior(insertOnly);

            b.HasOne<TxnHeaderRow>().WithMany()
                .HasForeignKey(x => x.HeaderId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<AccountRow>().WithMany()
                .HasForeignKey(x => x.AccountId)
                .OnDelete(DeleteBehavior.Restrict);
            b.HasOne<SecurityRow>().WithMany()
                .HasForeignKey(x => x.SecurityId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<TxnHeaderAccountBalanceRow>(b =>
        {
            b.ToTable("txn_header_account_balances");
            // Composite primary key matches the DB PRIMARY KEY (header_id, account_id).
            b.HasKey(x => new { x.HeaderId, x.AccountId });
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.BalanceAfter).HasColumnName("balance_after");
            // Mig 098: per-step delta stored alongside the cumulative
            // balance_after. Populated by the recompute trigger.
            b.Property(x => x.NetAmount).HasColumnName("net_amount");
            // FKs are configured in the DB via composite constraints
            // (mig 089). EF needs to know the relationships only for
            // query path; OnDelete declarations mirror the DB.
            b.HasOne<TxnHeaderRow>().WithMany()
                .HasForeignKey(x => x.HeaderId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<AccountRow>().WithMany()
                .HasForeignKey(x => x.AccountId)
                .OnDelete(DeleteBehavior.Restrict);
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // Migration 230: the flipped form of the old txn_header_overrides.
        // txn_headers holds the CURRENT values; this holds the feed's, captured
        // by the first edit that changed them. See TxnHeaderOriginalRow.
        modelBuilder.Entity<TxnHeaderOriginalRow>(b =>
        {
            b.ToTable("txn_header_originals");
            b.HasKey(x => x.HeaderId);
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Payee).HasColumnName("payee");
            b.Property(x => x.Memo).HasColumnName("memo");
            b.Property(x => x.PostedAt).HasColumnName("posted_at");
            b.Property(x => x.TransactedAt).HasColumnName("transacted_at");
            b.Property(x => x.CheckNumber).HasColumnName("check_number");
            b.Property(x => x.CapturedAt).HasColumnName("captured_at").ValueGeneratedOnAdd();
            // Migration 301 (ADR-0114 D15): the bank's figure, unbounded numeric so it is
            // kept exactly, and whether an import rounded it.
            b.Property(x => x.Amount).HasColumnName("amount").HasColumnType("numeric");
            b.Property(x => x.RoundedAtImport).HasColumnName("rounded_at_import");
            b.HasOne<TxnHeaderRow>().WithMany()
                .HasForeignKey(x => x.HeaderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // Per-leg reconciliation overlay (ADR-0082, migration 171).
        modelBuilder.Entity<TxnLegReconRow>(b =>
        {
            b.ToTable("txn_leg_recon");
            b.HasKey(x => x.LegId);
            b.Property(x => x.LegId).HasColumnName("leg_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Status).HasColumnName("status");
            b.Property(x => x.ClearedAt).HasColumnName("cleared_at");
            b.Property(x => x.ClearedByUserId).HasColumnName("cleared_by_user_id");
            b.HasOne<TxnLegRow>().WithMany()
                .HasForeignKey(x => x.LegId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<UserRow>().WithMany()
                .HasForeignKey(x => x.ClearedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // In-kind conversions (migration 310, ADR-0065 D4 amended). The references are
        // declared so a save orders the inserts and deletes; the database's own are
        // deferred, and refuse a header delete while a conversion names it.
        modelBuilder.Entity<InKindConversionRow>(b =>
        {
            b.ToTable("in_kind_conversions");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.TransferHeaderId).HasColumnName("transfer_header_id");
            b.Property(x => x.SourceCorrectionHeaderId).HasColumnName("source_correction_header_id");
            b.Property(x => x.DestinationCorrectionHeaderId).HasColumnName("destination_correction_header_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<TxnHeaderRow>().WithMany().HasForeignKey(x => x.TransferHeaderId).OnDelete(DeleteBehavior.Restrict);
            b.HasOne<TxnHeaderRow>().WithMany().HasForeignKey(x => x.SourceCorrectionHeaderId).OnDelete(DeleteBehavior.Restrict);
            b.HasOne<TxnHeaderRow>().WithMany().HasForeignKey(x => x.DestinationCorrectionHeaderId).OnDelete(DeleteBehavior.Restrict);
        });
        modelBuilder.Entity<InKindConversionOriginalRow>(b =>
        {
            b.ToTable("in_kind_conversion_originals");
            b.HasKey(x => x.HeaderId);
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.ConversionId).HasColumnName("conversion_id");
            b.Property(x => x.Side).HasColumnName("side");
            b.HasOne<InKindConversionRow>().WithMany().HasForeignKey(x => x.ConversionId).OnDelete(DeleteBehavior.Cascade);
            b.HasOne<TxnHeaderRow>().WithMany().HasForeignKey(x => x.HeaderId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<TagRow>(b =>
        {
            b.ToTable("tags");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.Color).HasColumnName("color");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.Version).HasColumnName("version"); // ADR-0126 / mig 317; not a concurrency token
            // tags.ledger_id → ledgers(id) ON DELETE RESTRICT
            // (Phase A anchor per ADR-0020).
            b.HasOne<LedgerRow>().WithMany()
                .HasForeignKey(x => x.LedgerId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<TxnHeaderTagRow>(b =>
        {
            b.ToTable("txn_header_tags");
            b.HasKey(x => new { x.HeaderId, x.TagId });
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.TagId).HasColumnName("tag_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<TxnHeaderRow>().WithMany()
                .HasForeignKey(x => x.HeaderId)
                .OnDelete(DeleteBehavior.Cascade);
            // txn_header_tags.tag_id → tags(id) ON DELETE CASCADE
            // (mirrors the DB schema; PATCH-tags slice 2c.6b made
            // the tag entity first-class so this FK can be expressed
            // in the model).
            b.HasOne<TagRow>().WithMany()
                .HasForeignKey(x => x.TagId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // saved_reports (ADR-0104 D3, mig 244) — a memorized report. The spec
        // is mapped as a plain string and the column is jsonb: EF sends it as
        // text and Postgres casts, which is what the other jsonb columns here
        // do. Visibility is a string rather than an enum so the DB CHECK stays
        // the single definition of the allowed values.
        modelBuilder.Entity<SavedReportRow>(b =>
        {
            b.ToTable("saved_reports");
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.OwnerUserId).HasColumnName("owner_user_id");
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.Spec).HasColumnName("spec").HasColumnType("jsonb");
            b.Property(x => x.Visibility).HasColumnName("visibility");
            b.Property(x => x.Description).HasColumnName("description");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.Property(x => x.UpdatedAt).HasColumnName("updated_at");
        });

        // report_pins (ADR-0104 D2, mig 245) — a saved report or a canned
        // one, in one person's rail.
        modelBuilder.Entity<ReportPinRow>(b =>
        {
            b.ToTable("report_pins");
            // A surrogate key, because the target is a choice: a composite
            // PK cannot span two nullable columns. Uniqueness lives in the two
            // partial indexes migration 245 creates.
            b.HasKey(x => x.Id);
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.UserId).HasColumnName("user_id");
            b.Property(x => x.SavedReportId).HasColumnName("saved_report_id");
            b.Property(x => x.CatalogKey).HasColumnName("catalog_key");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.SortOrder).HasColumnName("sort_order");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<SavedReportRow>().WithMany()
                .HasForeignKey(x => x.SavedReportId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // txn_leg_tags (ADR-0103, mig 243) — the same junction one level down.
        // Keyed on (leg_id, tag_id) for the same reason its header counterpart
        // is keyed on (header_id, tag_id): the pair IS the fact, and a surrogate
        // id would permit the same tag twice on one posting.
        modelBuilder.Entity<TxnLegTagRow>(b =>
        {
            b.ToTable("txn_leg_tags");
            b.HasKey(x => new { x.LegId, x.TagId });
            b.Property(x => x.LegId).HasColumnName("leg_id");
            b.Property(x => x.TagId).HasColumnName("tag_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at").ValueGeneratedOnAdd();
            b.HasOne<TxnLegRow>().WithMany()
                .HasForeignKey(x => x.LegId)
                .OnDelete(DeleteBehavior.Cascade);
            b.HasOne<TagRow>().WithMany()
                .HasForeignKey(x => x.TagId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // txn_leg_note_tags (mig 264): the tags of the rule's output per leg, read
        // here, written only by LegNotes (through its own context). Keyless here, so
        // this model cannot track, add or remove one. The per-leg values are
        // txn_legs.notes_* columns, which TxnLegRow maps insert-only (above); readers
        // read them through resolved_transactions below.
        // The stored presentation of every leg straight off txn_legs, keyless and read
        // as a view, so this model can neither write it nor confuse it with TxnLegRow:
        // a search narrows by the stored memos before it joins anything, and a reader
        // with no view row for a leg (a reminder's template) reads it here (mig 264).
        modelBuilder.Entity<StoredLegNotesView>(b =>
        {
            b.HasNoKey();
            b.ToView("txn_legs");
            b.Property(x => x.LegId).HasColumnName("id");
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.PostingIndex).HasColumnName("posting_index");
            b.Property(x => x.Kind).HasColumnName("notes_kind").HasConversion<string>();
            b.Property(x => x.GroupsByHeader).HasColumnName("notes_groups_by_header");
            b.Property(x => x.Memo).HasColumnName("notes_memo");
            b.Property(x => x.MemoInherited).HasColumnName("notes_memo_inherited");
            b.Property(x => x.TagsInherited).HasColumnName("notes_tags_inherited");
            b.Property(x => x.HeaderMemo).HasColumnName("notes_header_memo");
            b.Property(x => x.HeaderInPlay).HasColumnName("notes_header_in_play");
        });

        modelBuilder.Entity<TxnLegNoteTagRow>(b =>
        {
            b.ToTable("txn_leg_note_tags");
            b.HasNoKey();
            b.Property(x => x.LegId).HasColumnName("leg_id");
            b.Property(x => x.TagId).HasColumnName("tag_id");
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.Shown).HasColumnName("shown");
            b.Property(x => x.InPlay).HasColumnName("in_play");
            b.Property(x => x.Inherited).HasColumnName("inherited");
            b.Property(x => x.TransactionLevel).HasColumnName("transaction_level");
        });

        // resolved_transactions: COALESCE(overrides, feed) view from
        // migration 005. Keyless because writes are forbidden — the
        // importer and API only INSERT into the underlying tables.
        modelBuilder.Entity<ResolvedTransactionView>(b =>
        {
            b.HasNoKey();
            b.ToView("resolved_transactions");
            b.Property(x => x.Id).HasColumnName("id");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.Payee).HasColumnName("payee");
            b.Property(x => x.Amount).HasColumnName("amount");
            b.Property(x => x.PostedAt).HasColumnName("posted_at");
            b.Property(x => x.TransactedAt).HasColumnName("transacted_at");
            b.Property(x => x.Status).HasColumnName("status");
            b.Property(x => x.IsHidden).HasColumnName("is_hidden");
            b.Property(x => x.BalanceAfter).HasColumnName("balance_after");
            b.Property(x => x.Origin).HasColumnName("origin");
            b.Property(x => x.IsPending).HasColumnName("is_pending");
            b.Property(x => x.IsMergedInto).HasColumnName("is_merged_into");
            b.Property(x => x.InvestmentAction).HasColumnName("investment_action");
            b.Property(x => x.ExternalId).HasColumnName("external_id");
            b.Property(x => x.CreatedAt).HasColumnName("created_at");
            // Register-parity columns appended in migration 018.
            b.Property(x => x.CheckNumber).HasColumnName("check_number");
            b.Property(x => x.CounterpartyId).HasColumnName("counterparty_id");
            b.Property(x => x.TxnGroupId).HasColumnName("txn_group_id");
            b.Property(x => x.LegIndex).HasColumnName("leg_index");
            b.Property(x => x.CounterpartyAccountId).HasColumnName("counterparty_account_id");
            b.Property(x => x.CounterpartyAccountName).HasColumnName("counterparty_account_name");
            b.Property(x => x.CounterpartyAccountType).HasColumnName("counterparty_account_type");
            // Migration 028: unconditional header identity.
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            // Migration 030: cleared-transition audit, paired with the
            // normalized 3-state status column.
            b.Property(x => x.ClearedAt).HasColumnName("cleared_at");
            b.Property(x => x.ClearedByUserId).HasColumnName("cleared_by_user_id");
            // The view's own memo and tag columns are gone (mig 266): what a row
            // shows is the stored presentation, mapped below.
            // Migration 034: OFX online-match state projected
            // straight from the header (no override layer).
            b.Property(x => x.OnlineMatchFitid).HasColumnName("online_match_fitid");
            b.Property(x => x.OnlineMatchFiId).HasColumnName("online_match_fi_id");
            // Migration 037 (slice 2c): bank-feed review flag.
            b.Property(x => x.NeedsReview).HasColumnName("needs_review");
            // Migration 045 (slice A1.c): investment-leg metadata
            // + securities join for ticker/name in one query.
            // Commission intentionally omitted — see entity remarks.
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.SecurityTicker).HasColumnName("security_ticker");
            b.Property(x => x.SecurityName).HasColumnName("security_name");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.UnitPrice).HasColumnName("unit_price");
            // Migration 057 (slice A4.a): posting role marker.
            b.Property(x => x.PostingRole).HasColumnName("posting_role");
            // Migration 077 (ADR-0031 Phase 3d.1): classifier hints
            // projected from txn_headers for the editor pre-fill flow.
            b.Property(x => x.IngestActionHint).HasColumnName("ingest_action_hint");
            b.Property(x => x.IngestSecurityId).HasColumnName("ingest_security_id");
            // Migration 113: OFX investment-row prefill carriers
            // projected for the editor's bank→investment upgrade.
            b.Property(x => x.IngestShares).HasColumnName("ingest_shares");
            b.Property(x => x.IngestUnitPrice).HasColumnName("ingest_unit_price");
            b.Property(x => x.IngestFee).HasColumnName("ingest_fee");
            b.Property(x => x.IngestAmount).HasColumnName("ingest_amount");
            // Migration 114: persisted OFX ticker hint.
            b.Property(x => x.IngestSecurityTickerHint).HasColumnName("ingest_security_ticker_hint");
            // Migration 079 (ADR-0031 follow-up): raw provider JSON.
            // Read as string; SPA parses + displays via the right-
            // click "Show raw provider data" modal.
            b.Property(x => x.ProviderRawPayload)
                .HasColumnName("provider_raw_payload")
                .HasColumnType("jsonb");
            // ADR-0034 v2 (migration 097): owning header's seq projected
            // through. Canonical sort tiebreaker for register reads.
            b.Property(x => x.HeaderSeq).HasColumnName("header_seq");
            // Mig 098/100: per-(header, account) net cash effect.
            // Same value on every leg of (header, account) — SPA reads
            // once per entry instead of summing legs.
            b.Property(x => x.HeaderAccountNetAmount).HasColumnName("header_account_net_amount");
            // Mig 107: register provenance + merge-winner overlay.
            b.Property(x => x.ProviderKey).HasColumnName("provider_key");
            b.Property(x => x.IsMergeWinner).HasColumnName("is_merge_winner");
            b.Property(x => x.ImportSource).HasColumnName("import_source");
            // Mig 108: per-leg derived action + per-target posting
            // counts (originating-vs-target rule per ADR-0036).
            b.Property(x => x.DerivedAction).HasColumnName("derived_action");
            b.Property(x => x.AccountPostingsOnHeader).HasColumnName("account_postings_on_header");
            b.Property(x => x.HeaderTotalPostings).HasColumnName("header_total_postings");
            // Mig 119 (ADR-0030 §2): register-row discriminant.
            b.Property(x => x.AccountType).HasColumnName("account_type");
            // Mig 264: the stored memo-and-tags presentation of the row's leg and of
            // the posting's other leg. The kind is stored by name.
            b.Property(x => x.NotesKind).HasColumnName("notes_kind").HasConversion<string>();
            b.Property(x => x.NotesIsReadOnly).HasColumnName("notes_is_read_only");
            b.Property(x => x.NotesGroupsByHeader).HasColumnName("notes_groups_by_header");
            b.Property(x => x.NotesMemo).HasColumnName("notes_memo");
            b.Property(x => x.NotesMemoInherited).HasColumnName("notes_memo_inherited");
            b.Property(x => x.NotesInheritedMemo).HasColumnName("notes_inherited_memo");
            b.Property(x => x.NotesInheritFromAccountId).HasColumnName("notes_inherit_from_account_id");
            b.Property(x => x.NotesTagsInherited).HasColumnName("notes_tags_inherited");
            b.Property(x => x.NotesHeaderMemo).HasColumnName("notes_header_memo");
            b.Property(x => x.NotesHeaderInPlay).HasColumnName("notes_header_in_play");
            b.Property(x => x.CounterpartyNotesKind).HasColumnName("counterparty_notes_kind").HasConversion<string>();
            b.Property(x => x.CounterpartyNotesIsReadOnly).HasColumnName("counterparty_notes_is_read_only");
            b.Property(x => x.CounterpartyNotesGroupsByHeader).HasColumnName("counterparty_notes_groups_by_header");
            b.Property(x => x.CounterpartyNotesMemo).HasColumnName("counterparty_notes_memo");
            b.Property(x => x.CounterpartyNotesMemoInherited).HasColumnName("counterparty_notes_memo_inherited");
            b.Property(x => x.CounterpartyNotesInheritedMemo).HasColumnName("counterparty_notes_inherited_memo");
            b.Property(x => x.CounterpartyNotesInheritFromAccountId).HasColumnName("counterparty_notes_inherit_from_account_id");
            b.Property(x => x.CounterpartyNotesTagsInherited).HasColumnName("counterparty_notes_tags_inherited");
            b.Property(x => x.CounterpartyNotesHeaderMemo).HasColumnName("counterparty_notes_header_memo");
            b.Property(x => x.CounterpartyNotesHeaderInPlay).HasColumnName("counterparty_notes_header_in_play");
            // Mig 301 (ADR-0114 D15): the originals sidecar's bank figure and rounded mark,
            // and (ADR-0114 D14) the posting's other leg's amount and account currency.
            b.Property(x => x.OriginalAmount).HasColumnName("original_amount").HasColumnType("numeric");
            b.Property(x => x.AmountRoundedAtImport).HasColumnName("amount_rounded_at_import");
            b.Property(x => x.CounterpartyAmount).HasColumnName("counterparty_amount");
            b.Property(x => x.CounterpartyCurrencyCode).HasColumnName("counterparty_currency_code");
            // Mig 301 (ADR-0114 D15): why a promote-on-clear held the header for review.
            b.Property(x => x.ReviewClearedAmount).HasColumnName("review_cleared_amount").HasColumnType("numeric");
            b.Property(x => x.ReviewClearedByMatch).HasColumnName("review_cleared_by_match");
            // Mig 316 (ADR-0125): the header's edit version.
            b.Property(x => x.HeaderVersion).HasColumnName("header_version");
        });

        // account_current_balances (migration 133): one row per account with
        // its current balance (latest balance_after, opening-balance fallback).
        // Keyless. Since mig 259 the same shape is what account_balances_as_of_now
        // returns, which is what the API reads (AccountBalancesAsOfNow below): the
        // view is that function at the register's fallback date (ADR-0056).
        modelBuilder.Entity<AccountCurrentBalanceView>(b =>
        {
            b.HasNoKey();
            b.ToView("account_current_balances");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
            b.Property(x => x.IsActive).HasColumnName("is_active");
            b.Property(x => x.Balance).HasColumnName("balance");
        });

        // ledger_payee_suggestions (migration 027) result type. Configured as
        // a keyless query type so EF can materialize the projection. No
        // ToFunction/ToTable here — the TVF binding below (HasDbFunction) is
        // the sole entry point; doubling up causes a half-built model and an
        // NRE in CreateColumnExpression during translation.
        modelBuilder.Entity<PayeeSuggestionRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.Count).HasColumnName("count");
            b.Property(x => x.LastUsedAt).HasColumnName("last_used_at");
        });

        // fn_trade_price_check (migration 232) result type. Same keyless pattern.
        modelBuilder.Entity<TradePriceCheckRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.PriceDate).HasColumnName("price_date");
            b.Property(x => x.ExpectedPrice).HasColumnName("expected_price");
            b.Property(x => x.StoredPrice).HasColumnName("stored_price");
            b.Property(x => x.StoredSource).HasColumnName("stored_source");
            b.Property(x => x.Reason).HasColumnName("reason");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.ExpectedCurrency).HasColumnName("expected_currency");
            b.Property(x => x.StoredCurrency).HasColumnName("stored_currency");
        });

        // fn_dust_trade_price_days (migration 314) result type.
        modelBuilder.Entity<DustTradePriceRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.PriceDate).HasColumnName("price_date");
            b.Property(x => x.StoredPrice).HasColumnName("stored_price");
            b.Property(x => x.AccountId).HasColumnName("account_id");
        });

        // fn_unbacked_price_dates (migration 241) result type.
        modelBuilder.Entity<UnbackedPriceDateRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.PriceDate).HasColumnName("price_date");
        });

        // fn_unbacked_price_securities (migration 240) result type.
        modelBuilder.Entity<UnbackedPriceSecurityRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.UnbackedCount).HasColumnName("unbacked_count");
            b.Property(x => x.Earliest).HasColumnName("earliest");
            b.Property(x => x.Latest).HasColumnName("latest");
            b.Property(x => x.HoldingValue).HasColumnName("holding_value");
        });

        // fn_trade_price_reseed (migrations 234, 274) result type.
        modelBuilder.Entity<TradePriceReseedRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Price).HasColumnName("price");
        });

        // recompute_holdings_for_brokerage (migration 088) result type.
        // Wrapper over the void recompute_holdings_cost_basis; returns
        // the count of holdings under the brokerage for diagnostics.
        modelBuilder.Entity<RecomputeHoldingsForBrokerageRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.RecomputedCount).HasColumnName("recomputed_count");
        });

        // recompute_balances_for_account (migration 102) result type.
        // Wrapper over the void fn_recompute_balances_for_account; returns
        // the input account_id so EF has a typed projection. The balance-
        // trigger family was dropped in mig 102 per ADR-0032; every API
        // writer now invokes this explicitly.
        modelBuilder.Entity<RecomputeBalancesForAccountRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AccountId).HasColumnName("account_id");
        });

        // reminder_occurrence_lock (migration 218) result type. The boolean is
        // meaningless — the call's purpose is the transaction-scoped advisory lock on
        // one (series, occurrence) slot, which fire and skip both take so they cannot
        // interleave across two tables.
        modelBuilder.Entity<ReminderOccurrenceLockRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Locked).HasColumnName("locked");
        });

        // fn_ledger_write_lock / fn_ledger_write_session_lock / _unlock (migration 275)
        // result types: the lock is the call's effect (LedgerWriteLock takes it).
        modelBuilder.Entity<LedgerWriteLockRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Locked).HasColumnName("locked");
        });
        // Migration 310: a dry run's deferred checks, fired before its rollback.
        modelBuilder.Entity<ConstraintsImmediateRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Done).HasColumnName("done");
        });
        modelBuilder.Entity<LedgerWriteUnlockRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Unlocked).HasColumnName("unlocked");
        });

        // fn_lock_txn_headers (migration 264) result type: the count is incidental, the
        // call takes the headers' row locks in id order for a notes recompute.
        modelBuilder.Entity<TxnHeaderLockRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Locked).HasColumnName("locked");
        });

        // fn_trade_price_accounts (migration 274) result type: the accounts whose
        // currency the trade-price rule can read for a set of (security, day) pairs.
        modelBuilder.Entity<TradePriceAccountRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AccountId).HasColumnName("account_id");
        });

        // reminder_estimate_samples (migration 220): the size and sum of one series'
        // estimate window. Deliberately not an average — see ReminderEstimateSampleRow.
        modelBuilder.Entity<ReminderEstimateSampleRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.RecurringTransactionId).HasColumnName("recurring_transaction_id");
            b.Property(x => x.SampleCount).HasColumnName("sample_count");
            b.Property(x => x.SampleSum).HasColumnName("sample_sum");
        });

        // recompute_posting_counts_for_header (migration 120) result type.
        // Wrapper over the void fn_recompute_posting_counts_for_header;
        // returns the input header_id so EF has a typed projection. Posting
        // counts are a leg-derived denormalization maintained at the same
        // write boundary as balances (folded into the recompute interceptor;
        // ADR-0032 / ADR-0036).
        modelBuilder.Entity<RecomputePostingCountsForHeaderRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.HeaderId).HasColumnName("header_id");
        });

        // recompute_holdings_for_account_security (migration 104) result
        // type. Wrapper over the void recompute_holdings_cost_basis;
        // returns the input account_id so EF has a typed projection.
        // The txn_legs holdings trigger family was dropped in mig 104
        // per ADR-0032; the HoldingsRecomputeInterceptor invokes this
        // explicitly for every API write that mutates investment-shape
        // legs.
        modelBuilder.Entity<RecomputeHoldingsForAccountSecurityRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AccountId).HasColumnName("account_id");
        });

        // security_price_upsert_from_trade (migrations 177, 274, ADR-0084) result
        // type. Rank-gated upsert of a `trade`-source price per (security, day), in
        // the currency given; returns the input security_id so EF has a typed
        // projection. Writers reach it through fn_trade_price_reseed; the trade-price
        // repair calls it through this binding.
        modelBuilder.Entity<SecurityPriceUpsertFromTradeRow>(b =>
        {
            b.HasNoKey();
            // The function's OUT column is `upserted_security_id` (not
            // `security_id`) to avoid a plpgsql variable/column collision in its
            // ON CONFLICT clause — see migration 177.
            b.Property(x => x.SecurityId).HasColumnName("upserted_security_id");
        });

        // Migration 202 — FIFO cost basis as of an instant, from the same walk the
        // recompute persists.
        modelBuilder.Entity<HoldingsCostBasisAsOfRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.CostBasis).HasColumnName("cost_basis");
        });
        // Migration 259 — positions held as of now, with today's price.
        modelBuilder.Entity<HoldingsAsOfNowRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.CostBasis).HasColumnName("cost_basis");
            b.Property(x => x.Price).HasColumnName("price");
            b.Property(x => x.PriceDate).HasColumnName("price_date");
            // Migration 281 — the currency of that price.
            b.Property(x => x.PriceCurrency).HasColumnName("price_currency");
        });
        // Migration 259 — the price a current value is computed at.
        modelBuilder.Entity<SecurityPriceAsOfNowRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.Price).HasColumnName("price");
            b.Property(x => x.PriceDate).HasColumnName("price_date");
            // Migration 281 — the currency of that price.
            b.Property(x => x.PriceCurrency).HasColumnName("price_currency");
        });
        // Migration 206 — the PURE running-balance walk. Keyless: it writes
        // nothing, so a consistency check can ask what a balance should be
        // without overwriting it to find out.
        modelBuilder.Entity<AccountBalanceWalkRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.HeaderId).HasColumnName("header_id");
            b.Property(x => x.PostedAt).HasColumnName("posted_at");
            b.Property(x => x.Seq).HasColumnName("seq");
            b.Property(x => x.NetAmount).HasColumnName("net_amount");
            b.Property(x => x.BalanceAfter).HasColumnName("balance_after");
        });
        // Migration 206 — per-disposal realized gains from the same pure walk.
        modelBuilder.Entity<RealizedGainWalkRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.SellLegId).HasColumnName("sell_leg_id");
            b.Property(x => x.SoldAt).HasColumnName("sold_at");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.Proceeds).HasColumnName("proceeds");
            b.Property(x => x.CostBasisSold).HasColumnName("cost_basis_sold");
            b.Property(x => x.RealizedGain).HasColumnName("realized_gain");
            // mig 217 — the long-term half, without which the consistency check
            // could not see drift in it.
            b.Property(x => x.ProceedsLt).HasColumnName("proceeds_lt");
            b.Property(x => x.CostBasisSoldLt).HasColumnName("cost_basis_sold_lt");
            b.Property(x => x.RealizedGainLt).HasColumnName("realized_gain_lt");
        });
        // Migration 256 — the FIFO walk's two new questions. Keyless, like every
        // pure-walk row: they write nothing.
        modelBuilder.Entity<HoldingsFifoOpenLotRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Ord).HasColumnName("ord");
            b.Property(x => x.LegId).HasColumnName("leg_id");
            b.Property(x => x.AcquiredAt).HasColumnName("acquired_at");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.UnitCost).HasColumnName("unit_cost");
            b.Property(x => x.LotUnitCost).HasColumnName("lot_unit_cost");
        });
        // Migration 282 — a cost basis lot by lot, for a figure converted at each lot's
        // acquisition date (ADR-0114 D7).
        modelBuilder.Entity<OpenLotAsOfRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.AcquiredAt).HasColumnName("acquired_at");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.Cost).HasColumnName("cost");
        });
        modelBuilder.Entity<RealizedGainLotRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.SellLegId).HasColumnName("sell_leg_id");
            b.Property(x => x.AcquiredAt).HasColumnName("acquired_at");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.Cost).HasColumnName("cost");
        });
        modelBuilder.Entity<HoldingsFifoShortfallRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Shortfall).HasColumnName("shortfall");
        });
        modelBuilder.Entity<HoldingsFifoLedgerShortfallRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.Shortfall).HasColumnName("shortfall");
        });
        // Migration 201 — cash balances for many instants in one pass.
        modelBuilder.Entity<AccountBalanceAsOfInstantRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AsOf).HasColumnName("as_of");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.Balance).HasColumnName("balance");
        });
        // Migration 200 — the batched form. Same columns plus the instant.
        modelBuilder.Entity<HoldingsMarketValueAsOfSetRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.AsOf).HasColumnName("as_of");
            b.Property(x => x.AccountId).HasColumnName("account_id");
            b.Property(x => x.SecurityId).HasColumnName("security_id");
            b.Property(x => x.Quantity).HasColumnName("quantity");
            b.Property(x => x.MarketValue).HasColumnName("market_value");
            b.Property(x => x.PricedFrom).HasColumnName("priced_from");
            // Migration 281 — the currency of the price used; null at cost basis.
            b.Property(x => x.PriceCurrency).HasColumnName("price_currency");
        });

        // ledger_snapshot_payload (migration 111) result type. Returns
        // the full snapshot tables-object as one jsonb row; Npgsql
        // materialises jsonb to string on the C# side.
        modelBuilder.Entity<LedgerSnapshotPayloadRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Payload).HasColumnName("payload");
        });

        // ledger_snapshot_restore (migration 111) result type. Wrapper
        // over the void fn_ledger_snapshot_restore; returns the input
        // ledger_id so EF has a typed projection.
        modelBuilder.Entity<LedgerSnapshotRestoreRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
        });

        // ledger_snapshot_write (migration 179) result type — the captured
        // uncompressed payload byte size. Server-side capture into content_json.
        modelBuilder.Entity<LedgerSnapshotWriteRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.ContentSizeUncompressed).HasColumnName("content_size_uncompressed");
        });

        // restore_readiness (migration 246) result type.
        modelBuilder.Entity<RestoreReadinessRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.RoleName).HasColumnName("role_name");
            b.Property(x => x.DatabaseName).HasColumnName("database_name");
            b.Property(x => x.CanCreateDatabases).HasColumnName("can_create_databases");
            b.Property(x => x.OwnsDatabase).HasColumnName("owns_database");
            b.Property(x => x.LocaleProvider).HasColumnName("locale_provider");
            b.Property(x => x.RestoreMarker).HasColumnName("restore_marker");
        });

        // snapshot_ledger_lock / _unlock (migration 247) result types.
        modelBuilder.Entity<SnapshotLedgerLockRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Locked).HasColumnName("locked");
        });
        modelBuilder.Entity<SnapshotLedgerUnlockRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Unlocked).HasColumnName("unlocked");
        });

        // ledger_snapshot_stored_sizes (migration 271) result type.
        modelBuilder.Entity<SnapshotStoredSizeRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.SnapshotId).HasColumnName("snapshot_id");
            b.Property(x => x.StoredBytes).HasColumnName("stored_bytes");
        });

        // ledger_delete (migration 141) result type — input ledger_id echoed.
        modelBuilder.Entity<LedgerDeleteRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.LedgerId).HasColumnName("ledger_id");
        });

        // Migration 263 result types: tag_name_keys (one key per requested name) and
        // saved_reports_repoint_tag (reports changed, and those the caller can see),
        // whose shape migration 306's saved_reports_repoint_category shares.
        modelBuilder.Entity<TagNameKeyRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Name).HasColumnName("name");
            b.Property(x => x.Key).HasColumnName("key");
        });
        modelBuilder.Entity<SavedReportsRepointTagRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.Repointed).HasColumnName("repointed");
            b.Property(x => x.RepointedVisible).HasColumnName("repointed_visible");
        });

        // Migration 306: saved_reports_hand_over (what a member's removal did to their reports).
        modelBuilder.Entity<SavedReportsHandOverRow>(b =>
        {
            b.HasNoKey();
            b.Property(x => x.HeirUserId).HasColumnName("heir_user_id");
            b.Property(x => x.HandedOver).HasColumnName("handed_over");
            b.Property(x => x.Renamed).HasColumnName("renamed");
            b.Property(x => x.Deleted).HasColumnName("deleted");
            b.Property(x => x.Unpinned).HasColumnName("unpinned");
        });

        // Table-valued function bindings. EF Core translates each
        // instance-method invocation on AppDbContext into a
        // `SELECT * FROM fn(...)` call. The method bodies are unreachable — the
        // .NET runtime never executes them; they exist only as LINQ-translation
        // anchors.
        // GetMethod(name, types) only matches public methods; our
        // translation anchor is internal so we pass BindingFlags
        // explicitly.
        const BindingFlags InternalInstance =
            BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public;
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(ReminderOccurrenceLock), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateOnly) })!)
            .HasName("reminder_occurrence_lock");

        // Migration 275 — the ledger write lock, in its transaction and session forms.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerWriteLockFn), InternalInstance,
                    types: new[] { typeof(Guid), typeof(int) })!)
            .HasName("fn_ledger_write_lock");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(ConstraintsImmediateFn), InternalInstance, types: Type.EmptyTypes)!)
            .HasName("fn_constraints_immediate");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerWriteSessionLockFn), InternalInstance,
                    types: new[] { typeof(Guid), typeof(int) })!)
            .HasName("fn_ledger_write_session_lock");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerWriteSessionUnlockFn), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("fn_ledger_write_session_unlock");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LockTxnHeaders), InternalInstance,
                    types: new[] { typeof(Guid[]) })!)
            .HasName("fn_lock_txn_headers");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LockTags), InternalInstance,
                    types: new[] { typeof(Guid[]) })!)
            .HasName("fn_lock_tags");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LockAccounts), InternalInstance,
                    types: new[] { typeof(Guid[]) })!)
            .HasName("fn_lock_accounts");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(TradePriceAccounts), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid[]), typeof(DateOnly[]) })!)
            .HasName("fn_trade_price_accounts");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LockTradePriceAccounts), InternalInstance,
                    types: new[] { typeof(Guid[]), typeof(bool) })!)
            .HasName("fn_lock_trade_price_accounts");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LockSecurities), InternalInstance,
                    types: new[] { typeof(Guid[]) })!)
            .HasName("fn_lock_securities");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(ReminderEstimateSamples), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid?) })!)
            .HasName("reminder_estimate_samples");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerPayeeSuggestions), InternalInstance,
                    types: new[] { typeof(Guid), typeof(int) })!)
            .HasName("ledger_payee_suggestions");

        // Migration 232 — the trade-price consistency check. The rank rule stays in
        // SQL beside the writer it checks (mig 177) rather than being restated
        // in LINQ, where it could drift from the thing it is verifying.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(TradePriceCheck), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("fn_trade_price_check");

        // Migration 234 — the writer's entry point. Callers name the (security,
        // day) they touched; the rule lives in SQL and decides the price.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(TradePriceReseed), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid), typeof(DateOnly) })!)
            .HasName("fn_trade_price_reseed");

        // Migration 314 — the trade-source prices on days of nothing but dust.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(DustTradePriceDays), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("fn_dust_trade_price_days");

        // Migration 240 — the advisory list behind the consistency panel.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(UnbackedPriceSecurities), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime) })!)
            .HasName("fn_unbacked_price_securities");

        // Migration 241 — the one-pass form. Anything covering a whole price
        // history uses this; the per-row predicate rescans the legs once per price.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(UnbackedPriceDates), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid) })!)
            .HasName("fn_unbacked_price_dates");

        // Migration 088 — see RecomputeHoldingsForBrokerage method below.
        // Wrapper over recompute_holdings_cost_basis so AccountsRepository
        // can invoke it via LINQ instead of relying on the now-removed
        // commission-flip trigger.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(RecomputeHoldingsForBrokerage), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("recompute_holdings_for_brokerage");

        // Migration 104 — see RecomputeHoldingsForAccountSecurity method
        // below. TVF wrapper over recompute_holdings_cost_basis so the
        // HoldingsRecomputeInterceptor can invoke narrow recompute via
        // LINQ. Replaces the txn_legs holdings trigger family dropped
        // in mig 104 (ADR-0032).
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(RecomputeHoldingsForAccountSecurity), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid) })!)
            .HasName("recompute_holdings_for_account_security");

        // Migrations 177, 274 — see SecurityPriceUpsertFromTrade method below. TVF
        // wrapper over the rank-gated `trade`-source price upsert, which the
        // trade-price repair calls with the day's price and currency (ADR-0084 D2).
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(SecurityPriceUpsertFromTrade), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid), typeof(DateOnly), typeof(decimal), typeof(string) })!)
            .HasName("security_price_upsert_from_trade");

        // Migration 200 — the instant-SET form of the holdings feeder. A caller
        // valuing many instants must use this: the single-instant function replays
        // every position's full leg + split history per call, so N instants replay
        // the ledger N times. It is what made a whole-portfolio TWR too slow to serve.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(HoldingsMarketValueAsOfSet), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime[]), typeof(Guid[]) })!)
            .HasName("holdings_market_value_as_of_set");
        // Migration 201 — the instant-SET form of the balance feeder. Together with
        // mig 200 this is what let MaxReturnsBoundaries be deleted: a whole-ledger
        // TWR now costs two queries rather than two per boundary.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(AccountBalanceAsOfInstants), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime[]), typeof(Guid[]) })!)
            .HasName("account_balance_as_of_instants");
        // Migration 202 — the as-of read side of the shared FIFO walk.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(HoldingsCostBasisAsOf), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime), typeof(Guid[]) })!)
            .HasName("holdings_cost_basis_as_of");
        // Migration 259 — the current values, each cut at the register's Scheduled
        // boundary (ScheduledBoundary.ScheduledFrom).
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(AccountBalancesAsOfNow), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime) })!)
            .HasName("account_balances_as_of_now");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(HoldingsAsOfNow), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime), typeof(Guid[]) })!)
            .HasName("holdings_as_of_now");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(SecurityPricesAsOfNow), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime), typeof(Guid[]) })!)
            .HasName("security_prices_as_of_now");

        // Migration 256 — open lots as of an instant, and what disposals could
        // not match. Both answered by the same holdings_fifo_walk the writer
        // persists, so neither can disagree with what a save will store.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(HoldingsFifoOpenLots), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid), typeof(DateTime), typeof(Guid?), typeof(Guid?), typeof(Guid?) })!)
            .HasName("holdings_fifo_open_lots");
        // Migration 282 — the lots behind a cost basis and a realized gain.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(HoldingsOpenLotsAsOf), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime), typeof(Guid[]) })!)
            .HasName("holdings_open_lots_as_of");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(RealizedGainLots), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid[]) })!)
            .HasName("realized_gain_lots");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(HoldingsFifoShortfall), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid) })!)
            .HasName("holdings_fifo_shortfall");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(HoldingsFifoShortfalls), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("holdings_fifo_shortfalls");

        // Migration 206 — pure walks, the read-only counterparts of the writers.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(AccountBalanceWalk), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime), typeof(decimal) })!)
            .HasName("account_balance_walk");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(RealizedGainsWalk), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid) })!)
            .HasName("realized_gains_walk");

        // Migration 102 — see RecomputeBalancesForAccount method below.
        // Wrapper over fn_recompute_balances_for_account so every API
        // writer can invoke recompute via LINQ. Replaces the trigger
        // family dropped in mig 102 (ADR-0032 / ADR-0034).
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(RecomputeBalancesForAccount), InternalInstance,
                    types: new[] { typeof(Guid), typeof(DateTime) })!)
            .HasName("recompute_balances_for_account");

        // Migration 120 — see RecomputePostingCountsForHeader method below.
        // Wrapper over fn_recompute_posting_counts_for_header so the recompute
        // interceptor can re-derive the denormalized posting counts via LINQ
        // at the same write boundary as balances (ADR-0032 / ADR-0036).
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(RecomputePostingCountsForHeader), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("recompute_posting_counts_for_header");

        // Migration 111 — see LedgerSnapshotPayload / LedgerSnapshotRestore
        // methods below. TVF wrappers over fn_ledger_snapshot_payload
        // (returns the in-scope graph as jsonb) and fn_ledger_snapshot_restore
        // (wipes + re-inserts in one call). ADR-0037 §"Shared internals."
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerSnapshotPayload), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("ledger_snapshot_payload");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerSnapshotRestore), InternalInstance,
                    types: new[] { typeof(Guid), typeof(string) })!)
            .HasName("ledger_snapshot_restore");

        // Migration 179 — server-side snapshot payload. Capture into
        // content_json + restore from the stored row, without the payload ever
        // crossing into managed memory.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerSnapshotWrite), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid) })!)
            .HasName("ledger_snapshot_write");

        // Migration 246 — may the connecting role restore by database swap?
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(RestoreReadiness), InternalInstance, types: Type.EmptyTypes)!)
            .HasName("restore_readiness");

        // Migration 247 — one snapshot create per ledger at a time.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(SnapshotLedgerLock), InternalInstance, types: new[] { typeof(Guid) })!)
            .HasName("snapshot_ledger_lock");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(SnapshotLedgerUnlock), InternalInstance, types: new[] { typeof(Guid) })!)
            .HasName("snapshot_ledger_unlock");

        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerSnapshotRestoreStored), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid) })!)
            .HasName("ledger_snapshot_restore_stored");

        // Migration 271 — what each snapshot of a ledger occupies as stored.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerSnapshotStoredSizes), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("ledger_snapshot_stored_sizes");

        // Migration 141 — see LedgerDelete below. TVF wrapper over the void
        // fn_ledger_delete (complete FK-ordered wipe of one ledger). ADR-0020.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(LedgerDelete), InternalInstance,
                    types: new[] { typeof(Guid) })!)
            .HasName("ledger_delete");

        // Migration 263 — see TagNameKey, TagNameKeys and SavedReportsRepointTag below.
        // The key is STRICT: NULL in, NULL out, so its nullability is its argument's,
        // and a comparison of two keys over NOT NULL names needs no NULL arm.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(TagNameKey), BindingFlags.Static | BindingFlags.NonPublic,
                    types: new[] { typeof(string) })!)
            .HasName("tag_name_key")
            .HasParameter("name").PropagatesNullability();
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(TagNameKeys), InternalInstance,
                    types: new[] { typeof(string[]) })!)
            .HasName("tag_name_keys");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(SavedReportsRepointTag), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid), typeof(Guid) })!)
            .HasName("saved_reports_repoint_tag");

        // Migration 306 — see SavedReportsRepointCategory and SavedReportsHandOver below.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(SavedReportsRepointCategory), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid), typeof(Guid) })!)
            .HasName("saved_reports_repoint_category");
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(SavedReportsHandOver), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid), typeof(Guid) })!)
            .HasName("saved_reports_hand_over");

        // Migration 308 — see SavedReportsRepointSecurity below.
        modelBuilder
            .HasDbFunction(typeof(AppDbContext)
                .GetMethod(nameof(SavedReportsRepointSecurity), InternalInstance,
                    types: new[] { typeof(Guid), typeof(Guid), typeof(Guid) })!)
            .HasName("saved_reports_repoint_security");
    }

    // -- Postgres TVF translation anchor ----------------------------------------
    //
    // EF Core's HasDbFunction mapping requires a method whose
    // signature mirrors the function's parameter list. The runtime
    // body is never invoked — every call site reaches EF's expression
    // translator instead.

    /// <summary>
    /// Maps to <c>ledger_payee_suggestions(p_ledger_id, p_limit)</c>
    /// in migration 027. Returns one row per distinct resolved payee
    /// in the ledger, ranked by usage count then recency, with hidden
    /// + merged headers excluded.
    /// </summary>
    internal IQueryable<PayeeSuggestionRow> LedgerPayeeSuggestions(
        Guid ledgerId, int limit) =>
        FromExpression(() => LedgerPayeeSuggestions(ledgerId, limit));

    /// <summary>
    /// Maps to <c>fn_trade_price_check(p_ledger_id UUID)</c> in migration 232.
    /// Returns one row per (security, day) migration 177's rank rule implies a
    /// trade-derived <c>security_prices</c> entry for, with
    /// <c>Reason</c> null where the stored state agrees — so one scan yields
    /// both the examined count and the disagreements. A day a <c>fetch</c> or
    /// <c>manual</c> price legitimately outranks always reads as consistent,
    /// which is the whole reason a naive row-presence check is not enough.
    /// </summary>
    internal IQueryable<TradePriceCheckRow> TradePriceCheck(Guid ledgerId) =>
        FromExpression(() => TradePriceCheck(ledgerId));

    /// <summary>
    /// Maps to <c>fn_dust_trade_price_days(p_ledger_id)</c> (migration 314): every
    /// trade-source price on a day whose executions exist and are all too small to price
    /// it. The consistency check's second kind of "Prices from trades" finding, which its
    /// repair removes (ADR-0084 D7).
    /// </summary>
    internal IQueryable<DustTradePriceRow> DustTradePriceDays(Guid ledgerId) =>
        FromExpression(() => DustTradePriceDays(ledgerId));

    /// <summary>
    /// Maps to <c>fn_unbacked_price_dates(ledger, security)</c> (migration 241):
    /// the dates where this security holds a trade-source price no trade
    /// derives. One pass — see the migration for why the per-row predicate is
    /// not used across a whole price history.
    /// </summary>
    internal IQueryable<UnbackedPriceDateRow> UnbackedPriceDates(
        Guid ledgerId, Guid securityId) =>
        FromExpression(() => UnbackedPriceDates(ledgerId, securityId));

    /// <summary>
    /// Maps to <c>fn_unbacked_price_securities(ledger, scheduled_from)</c> (migration
    /// 240, 259, 273): the advisory list, each security's holding valued as the portfolio
    /// card values it on the caller's today (<see cref="HoldingsAsOfNow"/>). One row per
    /// security holding prices nothing derives — advisory, never a finding: the table
    /// records no link to the transaction that wrote a price, so this is inferred, and
    /// ADR-0084 D4 keeps some of them on purpose.
    /// </summary>
    internal IQueryable<UnbackedPriceSecurityRow> UnbackedPriceSecurities(
        Guid ledgerId, DateTime scheduledFrom) =>
        FromExpression(() => UnbackedPriceSecurities(ledgerId, scheduledFrom));

    /// <summary>
    /// Maps to <c>fn_trade_price_reseed(p_ledger_id, p_security_id, p_day)</c>
    /// (migrations 234, 274). Derives the day's price and its currency by the one rule
    /// and rank-gates them into <c>security_prices</c>, returning the price written or
    /// NULL.
    /// </summary>
    /// <remarks>
    /// The writer's entry point: callers name the (security, day) they touched
    /// rather than a price. Upserting the price of whatever leg the save touches
    /// would let editing one leg seed a figure the rule would never choose — and
    /// the consistency check, correctly applying the rule, would report the
    /// difference as drift when the two sides are simply running different rules.
    /// <para>It locks <c>FOR SHARE</c> every account whose currency the rule can read for
    /// the day (<see cref="TradePriceAccounts"/>) before it reads the price and currency it
    /// writes (migration 274), so a re-derivation waits for a brokerage's currency edit or
    /// a trade-price repair in flight and writes what it commits, and an edit or a repair
    /// that starts later waits for the re-derivation's transaction. Callers reach it
    /// through <see cref="Repositories.TradePriceRecomputeService"/>, which first locks the
    /// accounts of every day it re-derives in one statement (the lock order:
    /// <see cref="LockTradePriceAccounts"/>).</para>
    /// </remarks>
    internal IQueryable<TradePriceReseedRow> TradePriceReseed(
        Guid ledgerId, Guid securityId, DateOnly day) =>
        FromExpression(() => TradePriceReseed(ledgerId, securityId, day));

    /// <summary>
    /// Maps to <c>recompute_holdings_for_brokerage(p_holdings_account_id UUID)</c>
    /// in migration 088. Thin wrapper over the void
    /// <c>recompute_holdings_cost_basis</c>; calls it for the
    /// specified brokerage's holdings sibling and returns the count
    /// of holdings rows for diagnostics. Replaces the trigger-driven
    /// recompute that fired on accounts.is_trade_commission flip
    /// (ADR-0032). Repository invokes via
    /// <c>RecomputeHoldingsForBrokerage(id).Select(r => r.RecomputedCount).FirstAsync()</c>.
    /// </summary>
    internal IQueryable<RecomputeHoldingsForBrokerageRow> RecomputeHoldingsForBrokerage(
        Guid holdingsAccountId) =>
        FromExpression(() => RecomputeHoldingsForBrokerage(holdingsAccountId));

    /// <summary>
    /// Maps to <c>recompute_balances_for_account(p_account_id, p_from_posted_at)</c>
    /// in migration 102. Thin TVF wrapper over the void
    /// <c>fn_recompute_balances_for_account</c>; wipes every
    /// <c>txn_header_account_balances</c> row for the supplied account
    /// from <paramref name="fromPostedAt"/> forward and re-derives them
    /// from current <c>txn_legs</c> in canonical <c>(posted_at, seq)</c>
    /// order. Returns the input account id so EF has a typed projection;
    /// callers normally discard it.
    /// </summary>
    /// <remarks>
    /// Replaces the balance-trigger family (mig 090 / 094 / 099 / 101),
    /// all dropped in mig 102 per ADR-0032's triggers-as-last-resort
    /// posture. Every API writer that mutates legs / headers /
    /// header_overrides / leg_overrides invokes this at its terminal
    /// SaveChanges boundary; see <see cref="LegDerivedRecomputeService"/>.
    /// </remarks>
    internal IQueryable<RecomputeBalancesForAccountRow> RecomputeBalancesForAccount(
        Guid accountId, DateTime fromPostedAt) =>
        FromExpression(() => RecomputeBalancesForAccount(accountId, fromPostedAt));

    /// <summary>
    /// Maps to <c>reminder_occurrence_lock(p_recurring_transaction_id, p_occurrence_date)</c>
    /// in migration 218 — a transaction-scoped advisory lock on one occurrence slot.
    /// </summary>
    /// <remarks>
    /// Both the fire and the skip paths take it before their checks. They write to
    /// DIFFERENT tables — fire inserts a txn_header, skip inserts a
    /// recurring_occurrence_exception — so no constraint can exclude the pair, and
    /// interleaved they would leave a slot both fired and skipped. Only a lock the two
    /// share prevents that.
    /// <para>
    /// Must be ENUMERATED to take the lock, and must be enumerated INSIDE the caller's
    /// transaction: the lock is transaction-scoped, so taking it outside one acquires
    /// and releases it immediately and protects nothing.
    /// </para>
    /// </remarks>
    internal IQueryable<ReminderOccurrenceLockRow> ReminderOccurrenceLock(
        Guid recurringTransactionId, DateOnly occurrenceDate) =>
        FromExpression(() => ReminderOccurrenceLock(recurringTransactionId, occurrenceDate));

    /// <summary>
    /// Maps to <c>fn_ledger_write_lock(p_ledger_id, p_wait_ms)</c> (migration 275): the
    /// ledger write lock, transaction-scoped.
    /// </summary>
    /// <remarks>Taken through <see cref="LedgerWriteLock.BeginLedgerWriteAsync"/>, which
    /// opens the transaction it must come first in and answers a wait past
    /// <paramref name="waitMs"/> as <see cref="LedgerWriteBusyException"/>.</remarks>
    internal IQueryable<LedgerWriteLockRow> LedgerWriteLockFn(Guid ledgerId, int waitMs) =>
        FromExpression(() => LedgerWriteLockFn(ledgerId, waitMs));

    /// <summary>Maps to <c>fn_constraints_immediate()</c> (migration 310): every deferred
    /// check of this transaction fires now. A dry run's last statement before its rollback.</summary>
    internal IQueryable<ConstraintsImmediateRow> ConstraintsImmediateFn() =>
        FromExpression(() => ConstraintsImmediateFn());

    /// <summary>
    /// Maps to <c>fn_ledger_write_session_lock(p_ledger_id, p_wait_ms)</c> (migration 275):
    /// the ledger write lock held by this session until
    /// <see cref="LedgerWriteSessionUnlockFn"/> releases it.
    /// </summary>
    /// <remarks>Taken through <see cref="LedgerWriteLock.HoldLedgerWriteSessionAsync"/>.</remarks>
    internal IQueryable<LedgerWriteLockRow> LedgerWriteSessionLockFn(Guid ledgerId, int waitMs) =>
        FromExpression(() => LedgerWriteSessionLockFn(ledgerId, waitMs));

    /// <summary>Maps to <c>fn_ledger_write_session_unlock(p_ledger_id)</c> (migration 275).</summary>
    internal IQueryable<LedgerWriteUnlockRow> LedgerWriteSessionUnlockFn(Guid ledgerId) =>
        FromExpression(() => LedgerWriteSessionUnlockFn(ledgerId));

    /// <summary>
    /// Maps to <c>fn_lock_txn_headers(p_header_ids)</c> in migration 264: row locks on the
    /// headers, taken in id order and held until the caller's transaction ends.
    /// </summary>
    /// <remarks>What a notes recompute (<see cref="LegNotes"/>) takes before it reads the
    /// rule's inputs. In id order so two recomputes over overlapping headers cannot each
    /// hold one the other waits for. Must be enumerated inside a transaction.</remarks>
    internal IQueryable<TxnHeaderLockRow> LockTxnHeaders(Guid[] headerIds) =>
        FromExpression(() => LockTxnHeaders(headerIds));

    /// <summary>
    /// Maps to <c>fn_lock_tags(p_tag_ids)</c> in migration 264: <c>FOR UPDATE</c> row locks
    /// on the tags, in id order, held until the caller's transaction ends.
    /// </summary>
    /// <remarks>What a writer that deletes or merges tags takes before it reads which
    /// headers carry them: no link to a locked tag can be added until it commits, and one
    /// another request is adding is committed (and read) first. Must be enumerated inside
    /// a READ COMMITTED transaction.</remarks>
    internal IQueryable<TxnHeaderLockRow> LockTags(Guid[] tagIds) =>
        FromExpression(() => LockTags(tagIds));

    /// <summary>
    /// Maps to <c>fn_lock_accounts(p_account_ids)</c> in migration 264: <c>FOR UPDATE</c>
    /// row locks on the accounts, in id order, held until the caller's transaction ends.
    /// </summary>
    /// <remarks>What a writer that moves every leg off an account, or changes what the
    /// stored-notes rule reads of it, takes before it reads which headers have legs there:
    /// no leg on a locked account can be added until it commits. No trade-price path takes
    /// it: its <c>FOR UPDATE</c> excludes the <c>KEY SHARE</c> a new line takes on its
    /// account, so it would wait for every trade in flight on the account, and those
    /// trades' re-derivations would wait for it. The trade-price paths take
    /// <see cref="LockTradePriceAccounts"/>, which states their lock order. Must be
    /// enumerated inside a READ COMMITTED transaction.</remarks>
    internal IQueryable<TxnHeaderLockRow> LockAccounts(Guid[] accountIds) =>
        FromExpression(() => LockAccounts(accountIds));

    /// <summary>
    /// Maps to <c>fn_trade_price_accounts(p_ledger_id, p_security_ids, p_days)</c>
    /// (migration 274): every account whose currency the trade-price rule can read for the
    /// given (security, UTC day) pairs, the two arrays read in step, whichever execution
    /// of each day the rule picks: its brokerages, and an account no brokerage names.
    /// </summary>
    internal IQueryable<TradePriceAccountRow> TradePriceAccounts(
        Guid ledgerId, Guid[] securityIds, DateOnly[] days) =>
        FromExpression(() => TradePriceAccounts(ledgerId, securityIds, days));

    /// <summary>
    /// Maps to <c>fn_lock_trade_price_accounts(p_account_ids, p_for_write)</c> (migration
    /// 274): row locks on the accounts, in id order, held until the caller's transaction
    /// ends; <c>FOR NO KEY UPDATE</c> when <paramref name="forWrite"/>, else
    /// <c>FOR SHARE</c>.
    /// </summary>
    /// <remarks>
    /// <para>The lock order every path that writes a trade price into a committed ledger,
    /// or a currency the trade-price rule reads, follows (migration 274's header). The
    /// importer's seed is outside it: it writes only into the ledger its own transaction
    /// creates, which no other session sees until it commits. Before it comes the ledger
    /// write lock (<see cref="LedgerWriteLock"/>, migration 275), which every such path
    /// that can recompute balances or holdings, and every repair, takes first.</para>
    /// <list type="number">
    ///   <item><description><c>merge_securities</c> only, first: the source security
    ///   (<see cref="LockSecurities"/>), before it reads the source's
    ///   lines.</description></item>
    ///   <item><description>The accounts whose currency the rule reads for the days the
    ///   path derives (<see cref="TradePriceAccounts"/>), with the account a currency edit
    ///   writes, in one call, in id order: <c>FOR SHARE</c> for a re-derivation (a trade's
    ///   save, a hide or merge, the bulk delete and restore,
    ///   <c>merge_securities</c>, a currency edit's own re-derivation:
    ///   <see cref="Repositories.TradePriceRecomputeService"/>) and for the
    ///   holdings-currency repair; <c>FOR NO KEY UPDATE</c> for a brokerage's currency edit
    ///   and the trade-price repair.</description></item>
    ///   <item><description>A brokerage's holdings account row, which a currency edit and
    ///   the holdings-currency repair update once its brokerage is locked. No trade-price
    ///   path locks one: the rule never reads its currency.</description></item>
    ///   <item><description><c>security_prices</c> rows, through the rank-gated upsert, in
    ///   (ledger, security, day) order
    ///   (<see cref="Repositories.TradePriceRecomputeService.InWriteOrder"/>) by the
    ///   re-derivation and the trade-price repair.</description></item>
    /// </list>
    /// <para>Then the path reads what it writes from, and reads the set of accounts again,
    /// locking any that joined it (<see cref="Repositories.TradePriceLocks"/>). Neither
    /// mode excludes the <c>KEY SHARE</c> a new line takes, so no lock here waits for a
    /// trade's insert; <c>FOR SHARE</c> excludes <c>FOR NO KEY UPDATE</c> and an
    /// <c>UPDATE</c> of the account, so a re-derivation and a currency edit or a
    /// trade-price repair wait for each other here, and re-derivations do not. Two paths
    /// that hold one ledger's write lock never reach this step at once, so within a ledger
    /// re-derivations take turns before it. For a re-derivation in a transaction that took
    /// no ledger write lock, the steps above, the price rows' one write order included, are
    /// what keep it from a cycle.</para>
    /// <para>No deadlock forms between two writers of one ledger that take its write lock,
    /// and the timing windows the row-lock order alone leaves (a security merge racing a
    /// re-dated trade, two saves re-deriving the same day) do not open between them. A
    /// transaction that row-locks the same accounts without the ledger write lock can still
    /// deadlock with one of them; Postgres then cancels one request, which writes nothing,
    /// and a retry succeeds. That is an accepted limit.</para>
    /// <para>Must be enumerated inside a READ COMMITTED transaction.</para>
    /// </remarks>
    internal IQueryable<TxnHeaderLockRow> LockTradePriceAccounts(Guid[] accountIds, bool forWrite) =>
        FromExpression(() => LockTradePriceAccounts(accountIds, forWrite));

    /// <summary>
    /// Maps to <c>fn_lock_securities(p_security_ids)</c> (migration 274): <c>FOR UPDATE</c>
    /// row locks on the securities, in id order, held until the caller's transaction ends.
    /// </summary>
    /// <remarks>What <c>merge_securities</c> takes on the source before it reads which lines
    /// are the source's: a line, holdings row or price row another request adds for it
    /// takes <c>KEY SHARE</c> on the security, which <c>FOR UPDATE</c> excludes, so one in
    /// flight is waited for and read, and one that starts later waits for the merge, as
    /// <see cref="LockTags"/> and <see cref="LockAccounts"/> serve a tag or category merge.
    /// The first step of the trade-price lock order (<see cref="LockTradePriceAccounts"/>).
    /// Must be enumerated inside a READ COMMITTED transaction.</remarks>
    internal IQueryable<TxnHeaderLockRow> LockSecurities(Guid[] securityIds) =>
        FromExpression(() => LockSecurities(securityIds));

    /// <summary>
    /// Maps to <c>reminder_estimate_samples(p_ledger_id, p_recurring_transaction_id)</c>
    /// in migration 220 — the last N committed, non-hidden occurrences of each estimating
    /// series, as a count and a sum.
    /// </summary>
    /// <remarks>
    /// <paramref name="recurringTransactionId"/> null scopes to the whole ledger, so the
    /// agenda (which needs every series at once) and the fire path (which needs one) read
    /// the SAME implementation. That scoping convention comes from <c>balance_walk</c>,
    /// and it exists so two callers cannot drift into two definitions of the same figure.
    /// </remarks>
    internal IQueryable<ReminderEstimateSampleRow> ReminderEstimateSamples(
        Guid ledgerId, Guid? recurringTransactionId) =>
        FromExpression(() => ReminderEstimateSamples(ledgerId, recurringTransactionId));

    /// <summary>
    /// Maps to <c>recompute_posting_counts_for_header(p_header_id)</c> in
    /// migration 120. Thin TVF wrapper over the void
    /// <c>fn_recompute_posting_counts_for_header</c>; re-derives the
    /// denormalized <c>account_postings_on_header</c> +
    /// <c>header_total_postings</c> on every leg of the supplied header
    /// from the current <c>txn_legs</c>. Returns the input header id so EF
    /// has a typed projection; callers normally discard it.
    /// </summary>
    /// <remarks>
    /// Posting counts are a leg-derived denormalization (ADR-0036) kept at
    /// the same write boundary as balances: the recompute interceptor
    /// snapshots the touched headers once and drives both recomputes.
    /// See <see cref="LegDerivedRecomputeService"/>.
    /// </remarks>
    internal IQueryable<RecomputePostingCountsForHeaderRow> RecomputePostingCountsForHeader(
        Guid headerId) =>
        FromExpression(() => RecomputePostingCountsForHeader(headerId));

    /// <summary>
    /// Maps to <c>recompute_holdings_for_account_security(p_account_id, p_security_id)</c>
    /// in migration 104. Thin TVF wrapper over the void
    /// <c>recompute_holdings_cost_basis</c>; re-derives the
    /// <c>holdings</c> + <c>lots</c> state for the specified
    /// (account, security) pair from the live <c>txn_legs</c> +
    /// <c>security_splits</c> event stream. Returns the input account
    /// id so EF has a typed projection; callers normally discard it.
    /// </summary>
    /// <remarks>
    /// Replaces the txn_legs holdings trigger family (mig 068 / 073),
    /// dropped in mig 104 per ADR-0032's triggers-as-last-resort
    /// posture. The <see cref="Repositories.HoldingsRecomputeInterceptor"/>
    /// invokes this at every API SaveChanges that mutates
    /// investment-shape legs (security_id IS NOT NULL); see
    /// <see cref="Repositories.HoldingsRecomputeService"/>.
    /// </remarks>
    internal IQueryable<RecomputeHoldingsForAccountSecurityRow> RecomputeHoldingsForAccountSecurity(
        Guid accountId, Guid securityId) =>
        FromExpression(() => RecomputeHoldingsForAccountSecurity(accountId, securityId));

    /// <summary>
    /// Maps to <c>security_price_upsert_from_trade(p_ledger_id, p_security_id,
    /// p_day, p_price, p_currency_code)</c> (migrations 177, 274, ADR-0084).
    /// Rank-gated upsert of a <c>trade</c>-source closing price for the
    /// (security, UTC-day), in the currency given: inserts when the day is empty,
    /// overwrites an existing <c>import</c>/<c>simplefin</c>/<c>trade</c> row, and
    /// leaves a truer <c>fetch</c>/<c>manual</c> price untouched. A non-positive
    /// price is a no-op. Returns the input security id so EF has a typed
    /// projection; callers discard it.
    /// </summary>
    /// <remarks>
    /// The writers' entry point is <see cref="TradePriceReseed"/>, which calls this
    /// in SQL with the price and currency the rule names. The trade-price repair
    /// calls it with the figures the check derived from the same rule. A function
    /// call (not a trigger, ADR-0032) so it can't re-fire the interceptors.
    /// </remarks>
    internal IQueryable<SecurityPriceUpsertFromTradeRow> SecurityPriceUpsertFromTrade(
        Guid ledgerId, Guid securityId, DateOnly day, decimal price, string currencyCode) =>
        FromExpression(() => SecurityPriceUpsertFromTrade(ledgerId, securityId, day, price, currencyCode));

    /// <summary>
    /// Maps to
    /// <c>holdings_market_value_as_of_set(p_ledger_id, p_as_ofs, p_account_ids)</c>
    /// (migration 200) — the same valuation as
    /// the per-instant feeder it replaced (dropped in mig 203) for MANY instants at once, each
    /// row tagged with the instant it belongs to.
    /// <para>
    /// Use this for any caller that values more than one instant. The
    /// single-instant function replays each position's entire leg + split history
    /// per call; asking it for N instants replays the ledger N times, and that
    /// per-instant cost was the whole reason a TWR boundary cap existed.
    /// Instants must be UTC (timestamptz binding).
    /// </para>
    /// </summary>
    /// <para>
    /// <paramref name="accountIds"/> is NULL for every holdings account in the
    /// ledger and a set to restrict. An EMPTY array means no accounts and returns
    /// nothing — the two are not interchangeable, and reading empty as "all" would
    /// silently value the whole ledger for a caller that asked for none.
    /// </para>
    /// <summary>
    /// Maps to
    /// <c>account_balance_as_of_instants(p_ledger_id, p_as_ofs, p_account_ids)</c>
    /// (migration 201) — the mig-199 balances for MANY instants in one pass, each
    /// row tagged with its instant. Use this wherever more than one instant is
    /// needed: the per-instant form re-runs a LATERAL per account every call.
    /// Instants must be UTC (timestamptz binding).
    /// </summary>
    /// <summary>
    /// Maps to
    /// <c>holdings_cost_basis_as_of(p_ledger_id, p_as_of, p_account_ids)</c>
    /// (migration 202) — FIFO cost basis and quantity per (holdings-account,
    /// security) as of an instant, via the same <c>holdings_fifo_walk</c> that
    /// <c>recompute_holdings_cost_basis</c> persists. One algorithm, so an as-of
    /// basis and the stored basis cannot disagree.
    /// </summary>
    internal IQueryable<HoldingsCostBasisAsOfRow> HoldingsCostBasisAsOf(
        Guid ledgerId, DateTime asOf, Guid[]? accountIds) =>
        FromExpression(() => HoldingsCostBasisAsOf(ledgerId, asOf, accountIds));

    /// <summary>
    /// Maps to <c>account_balances_as_of_now(p_ledger_id, p_scheduled_from)</c>
    /// (migration 259) — every account's current balance: the latest
    /// <c>balance_after</c> among the rows before <paramref name="scheduledFrom"/>, the
    /// register's Scheduled boundary (<see cref="Repositories.ScheduledBoundary"/>),
    /// opening-balance fallback. Read through <c>AccountBalancesRepository</c>.
    /// </summary>
    internal IQueryable<AccountCurrentBalanceView> AccountBalancesAsOfNow(
        Guid ledgerId, DateTime scheduledFrom) =>
        FromExpression(() => AccountBalancesAsOfNow(ledgerId, scheduledFrom));

    /// <summary>
    /// Maps to <c>holdings_as_of_now(p_ledger_id, p_scheduled_from, p_account_ids)</c>
    /// (migration 259) — every position held on the caller's today, per
    /// (holdings-account, security): quantity, FIFO cost basis, and the price
    /// <see cref="SecurityPricesAsOfNow"/> gives. The read behind every current value;
    /// the <c>holdings</c> projection also counts trades and splits the register calls
    /// Scheduled. <paramref name="scheduledFrom"/> is that boundary
    /// (<see cref="Repositories.ScheduledBoundary"/>); <paramref name="accountIds"/>
    /// null means the whole ledger.
    /// </summary>
    internal IQueryable<HoldingsAsOfNowRow> HoldingsAsOfNow(
        Guid ledgerId, DateTime scheduledFrom, Guid[]? accountIds) =>
        FromExpression(() => HoldingsAsOfNow(ledgerId, scheduledFrom, accountIds));

    /// <summary>
    /// Maps to <c>security_prices_as_of_now(p_ledger_id, p_scheduled_from,
    /// p_security_ids)</c> (migration 259) — per security, the latest close dated on or
    /// before the caller's today, else the last trade's price (<c>fn_last_trade_price</c>,
    /// the one no-price rule), on the day's split basis: the price every current value
    /// is computed at, and the one <see cref="HoldingsAsOfNow"/> carries.
    /// <paramref name="securityIds"/> null means every security in the ledger.
    /// </summary>
    internal IQueryable<SecurityPriceAsOfNowRow> SecurityPricesAsOfNow(
        Guid ledgerId, DateTime scheduledFrom, Guid[]? securityIds) =>
        FromExpression(() => SecurityPricesAsOfNow(ledgerId, scheduledFrom, securityIds));

    /// <summary>The pure running-balance walk (mig 206). Writes nothing.</summary>
    internal IQueryable<AccountBalanceWalkRow> AccountBalanceWalk(
        Guid accountId, DateTime fromPostedAt, decimal startingBalance) =>
        FromExpression(() => AccountBalanceWalk(accountId, fromPostedAt, startingBalance));

    /// <summary>Per-disposal realized gains from the pure FIFO walk (mig 206).</summary>
    internal IQueryable<RealizedGainWalkRow> RealizedGainsWalk(
        Guid accountId, Guid securityId) =>
        FromExpression(() => RealizedGainsWalk(accountId, securityId));

    /// <summary>
    /// Maps to <c>holdings_fifo_open_lots(p_account_id, p_security_id, p_as_of,
    /// p_exclude_header_id, p_before_header_id, p_before_leg_id)</c> (migrations 256, 309,
    /// 312, 313) — the open lots of one (HOLDINGS account, security) as of an instant,
    /// optionally without one header; with <paramref name="beforeHeaderId"/>, what the
    /// position held where that transfer of shares stands in the walk's order, without it
    /// (the planner's question); with <paramref name="beforeLegId"/>, what it held where
    /// that sale's leg stands (a sale's preview, its header left out). Ordered by
    /// <see cref="HoldingsFifoOpenLotRow.Ord"/>, the order a disposal consumes them. Each
    /// lot's cost is the walk's own (migration 313); a planner of a transfer reads it at 12
    /// places, <see cref="HoldingsFifoOpenLotRow.LotUnitCost"/>. Instant must be UTC.
    /// </summary>
    internal IQueryable<HoldingsFifoOpenLotRow> HoldingsFifoOpenLots(
        Guid holdingsAccountId, Guid securityId, DateTime asOf, Guid? excludeHeaderId, Guid? beforeHeaderId,
        Guid? beforeLegId) =>
        FromExpression(() => HoldingsFifoOpenLots(holdingsAccountId, securityId, asOf, excludeHeaderId, beforeHeaderId, beforeLegId));

    /// <summary>
    /// Maps to <c>holdings_open_lots_as_of(p_ledger_id, p_as_of, p_account_ids)</c>
    /// (migration 282): every FIFO lot open at an instant on the given HOLDINGS accounts,
    /// with its acquisition instant and cost. Instant must be UTC.
    /// </summary>
    internal IQueryable<OpenLotAsOfRow> HoldingsOpenLotsAsOf(
        Guid ledgerId, DateTime asOf, Guid[] holdingsAccountIds) =>
        FromExpression(() => HoldingsOpenLotsAsOf(ledgerId, asOf, holdingsAccountIds));

    /// <summary>
    /// Maps to <c>realized_gain_lots(p_ledger_id, p_account_ids)</c> (migration 282): every
    /// sale's FIFO lots on the given HOLDINGS accounts, from the unbounded walk the
    /// realized-gains writer persists.
    /// </summary>
    internal IQueryable<RealizedGainLotRow> RealizedGainLots(Guid ledgerId, Guid[] holdingsAccountIds) =>
        FromExpression(() => RealizedGainLots(ledgerId, holdingsAccountIds));

    /// <summary>
    /// Maps to <c>holdings_fifo_shortfall(p_account_id, p_security_id)</c>
    /// (migration 256) — one row: the shares every disposal of one (HOLDINGS
    /// account, security) could not match, unbounded like the writer.
    /// </summary>
    internal IQueryable<HoldingsFifoShortfallRow> HoldingsFifoShortfall(
        Guid holdingsAccountId, Guid securityId) =>
        FromExpression(() => HoldingsFifoShortfall(holdingsAccountId, securityId));

    /// <summary>
    /// Maps to <c>holdings_fifo_shortfalls(p_ledger_id)</c> (migration 256): every
    /// short position of one ledger, for the consistency report.
    /// </summary>
    internal IQueryable<HoldingsFifoLedgerShortfallRow> HoldingsFifoShortfalls(Guid ledgerId) =>
        FromExpression(() => HoldingsFifoShortfalls(ledgerId));

    internal IQueryable<AccountBalanceAsOfInstantRow> AccountBalanceAsOfInstants(
        Guid ledgerId, DateTime[] asOfs, Guid[]? accountIds) =>
        FromExpression(() => AccountBalanceAsOfInstants(ledgerId, asOfs, accountIds));

    internal IQueryable<HoldingsMarketValueAsOfSetRow> HoldingsMarketValueAsOfSet(
        Guid ledgerId, DateTime[] asOfs, Guid[]? accountIds) =>
        FromExpression(() => HoldingsMarketValueAsOfSet(ledgerId, asOfs, accountIds));

    /// <summary>
    /// Maps to <c>ledger_snapshot_payload(p_ledger_id)</c> in
    /// migration 111. Walks the in-scope tables (per ADR-0037 §Scope)
    /// and returns the serialised tables-object as one jsonb row.
    /// Repository invokes via
    /// <c>LedgerSnapshotPayload(ledgerId).Select(r => r.Payload).FirstAsync()</c>.
    /// </summary>
    internal IQueryable<LedgerSnapshotPayloadRow> LedgerSnapshotPayload(
        Guid ledgerId) =>
        FromExpression(() => LedgerSnapshotPayload(ledgerId));

    /// <summary>
    /// Maps to <c>ledger_snapshot_restore(p_ledger_id, p_payload)</c> in
    /// migration 111. Replaces the in-scope tables for the given ledger
    /// with rows from the payload jsonb (sent as text; cast internally
    /// per the mig 070 EF-param convention). Caller wraps the LINQ
    /// invocation in an explicit transaction so a payload-shape error
    /// (e.g. jsonb_populate_recordset rejection) rolls back the wipe.
    /// </summary>
    internal IQueryable<LedgerSnapshotRestoreRow> LedgerSnapshotRestore(
        Guid ledgerId, string payloadJson) =>
        FromExpression(() => LedgerSnapshotRestore(ledgerId, payloadJson));

    /// <summary>
    /// Maps to <c>ledger_snapshot_write(p_snapshot_id, p_ledger_id)</c> (mig 179).
    /// Captures the in-scope graph into <c>ledger_snapshots.content_json</c> entirely
    /// server-side and returns the uncompressed byte size. The payload never enters
    /// managed memory. Invoked via
    /// <c>LedgerSnapshotWrite(id, ledgerId).Select(r => r.ContentSizeUncompressed).FirstAsync()</c>.
    /// </summary>
    internal IQueryable<LedgerSnapshotWriteRow> LedgerSnapshotWrite(
        Guid snapshotId, Guid ledgerId) =>
        FromExpression(() => LedgerSnapshotWrite(snapshotId, ledgerId));

    /// <summary>Maps to <c>snapshot_ledger_lock(p_ledger_id)</c> (migration 247): a
    /// SESSION advisory lock serialising snapshot creates for one ledger. Take it
    /// before the capture transaction begins; release with
    /// <see cref="SnapshotLedgerUnlock"/> on the same open connection.</summary>
    internal IQueryable<SnapshotLedgerLockRow> SnapshotLedgerLock(Guid ledgerId) =>
        FromExpression(() => SnapshotLedgerLock(ledgerId));

    /// <summary>Maps to <c>snapshot_ledger_unlock(p_ledger_id)</c> (migration 247).</summary>
    internal IQueryable<SnapshotLedgerUnlockRow> SnapshotLedgerUnlock(Guid ledgerId) =>
        FromExpression(() => SnapshotLedgerUnlock(ledgerId));

    /// <summary>Maps to <c>ledger_snapshot_stored_sizes(p_ledger_id)</c> (migration 271):
    /// one row per snapshot of the ledger, with the bytes it occupies as stored.</summary>
    internal IQueryable<SnapshotStoredSizeRow> LedgerSnapshotStoredSizes(Guid ledgerId) =>
        FromExpression(() => LedgerSnapshotStoredSizes(ledgerId));

    /// <summary>
    /// Maps to <c>restore_readiness()</c> (migration 246): the connecting role, the
    /// live database, and whether the role may create databases and owns this one —
    /// the two things a restore-by-swap needs.
    /// </summary>
    internal IQueryable<RestoreReadinessRow> RestoreReadiness() =>
        FromExpression(() => RestoreReadiness());

    /// <summary>
    /// Maps to <c>ledger_snapshot_restore_stored(p_snapshot_id, p_ledger_id)</c>
    /// (mig 179). Reads the stored <c>content_json</c> and reuses the existing
    /// restore body — all server-side. Caller validates schema/ownership first and
    /// wraps the invocation in a transaction. Returns the ledger id.
    /// </summary>
    internal IQueryable<LedgerSnapshotRestoreRow> LedgerSnapshotRestoreStored(
        Guid snapshotId, Guid ledgerId) =>
        FromExpression(() => LedgerSnapshotRestoreStored(snapshotId, ledgerId));

    /// <summary>
    /// Maps to <c>ledger_delete(p_ledger_id)</c> (migration 141) — the
    /// complete FK-ordered wipe of one ledger + its grants + the ledger row.
    /// Caller (<c>LedgersRepository.DeleteAsync</c>) wraps the LINQ invocation
    /// in a transaction and runs it through the BYPASSRLS service context.
    /// </summary>
    internal IQueryable<LedgerDeleteRow> LedgerDelete(Guid ledgerId) =>
        FromExpression(() => LedgerDelete(ledgerId));

    /// <summary>
    /// Maps to <c>tag_name_key(p_name)</c> (migration 263): the one definition of "the
    /// same tag name" — lower() of the name with leading and trailing .NET white space
    /// removed, under the database collation. Every name-to-id resolution compares
    /// these keys in SQL; nothing folds a tag name in .NET.
    /// </summary>
    internal static string TagNameKey(string name) =>
        throw new InvalidOperationException("Only callable inside an EF query.");

    /// <summary>
    /// Maps to <c>tag_name_keys(p_names)</c> (migration 263): one row per requested name
    /// with its <see cref="TagNameKey"/>. The row source a resolver joins to
    /// <see cref="Tags"/> on the key, so a request's names — matched or new — are all
    /// keyed in the round trip that finds the existing tags. EF cannot root a query on
    /// a parameter array, which is why this is a function rather than a primitive
    /// collection.
    /// </summary>
    internal IQueryable<TagNameKeyRow> TagNameKeys(string[] names) =>
        FromExpression(() => TagNameKeys(names));

    /// <summary>
    /// Maps to <c>saved_reports_repoint_tag(p_ledger_id, p_from_tag_id, p_to_tag_id)</c>
    /// (migration 263, on lists since 306): rewrites <paramref name="fromTagId"/> to
    /// <paramref name="toTagId"/> in <c>spec.tagIds</c> on every saved report of the
    /// ledger that filters on it, other members' private reports included, each tag then
    /// listed once. SECURITY DEFINER, so it checks the caller's owner/editor grant on the
    /// ledger itself (42501 otherwise) and that both tags are the ledger's (22023).
    /// Called by the tag merge only, inside its transaction, between the junction
    /// repoints and the source delete.
    /// </summary>
    internal IQueryable<SavedReportsRepointTagRow> SavedReportsRepointTag(
        Guid ledgerId, Guid fromTagId, Guid toTagId) =>
        FromExpression(() => SavedReportsRepointTag(ledgerId, fromTagId, toTagId));

    /// <summary>
    /// Maps to <c>saved_reports_repoint_category(p_ledger_id, p_from_category_id,
    /// p_to_category_id)</c> (migration 306): the tag repoint's twin for
    /// <c>spec.categoryIds</c>, with the same checks (an owner/editor grant, 42501; two
    /// different categories of the ledger, 22023) and the same result. Called by the
    /// category merge only, inside its transaction.
    /// </summary>
    internal IQueryable<SavedReportsRepointTagRow> SavedReportsRepointCategory(
        Guid ledgerId, Guid fromCategoryId, Guid toCategoryId) =>
        FromExpression(() => SavedReportsRepointCategory(ledgerId, fromCategoryId, toCategoryId));

    /// <summary>
    /// Maps to <c>saved_reports_repoint_security(p_ledger_id, p_from_security_id,
    /// p_to_security_id)</c> (migration 308): the category repoint's twin for
    /// <c>spec.securityIds</c>, with the same checks (an owner/editor grant, 42501; two
    /// different securities of the ledger, 22023) and the same result. Called by the
    /// security merge only, inside its transaction.
    /// </summary>
    internal IQueryable<SavedReportsRepointTagRow> SavedReportsRepointSecurity(
        Guid ledgerId, Guid fromSecurityId, Guid toSecurityId) =>
        FromExpression(() => SavedReportsRepointSecurity(ledgerId, fromSecurityId, toSecurityId));

    /// <summary>
    /// Maps to <c>saved_reports_hand_over(p_ledger_id, p_member_user_id, p_removed_by)</c>
    /// (migration 306): a removed member's shared reports pass to the owner who removed
    /// them (renamed on a clash), their private reports and pins on the ledger go. Not a
    /// definer and callable by its owner only, the service role: called by the member
    /// removal, in its transaction, after the grant is deleted (22023 while it is not).
    /// </summary>
    internal IQueryable<SavedReportsHandOverRow> SavedReportsHandOver(
        Guid ledgerId, Guid memberUserId, Guid removedBy) =>
        FromExpression(() => SavedReportsHandOver(ledgerId, memberUserId, removedBy));
}
