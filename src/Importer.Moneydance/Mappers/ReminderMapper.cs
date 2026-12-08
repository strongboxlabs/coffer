using Coffer.Domain.Reminders;
using Coffer.Importer.Moneydance.Db;
using Coffer.Importer.Moneydance.Json;
using Coffer.Importer.Moneydance.Json.Typed;
using Coffer.Importer.Moneydance.Pipeline;

namespace Coffer.Importer.Moneydance.Mappers;

/// <summary>
/// Translates a Moneydance <see cref="MdReminder"/> into a recurring-reminder
/// SERIES (ADR-0047 / migration 124): a <b>template</b> <c>txn_header</c> +
/// <c>txn_legs</c> (the transaction shape, flagged
/// <c>is_recurring_template</c>) plus a slim <see cref="RecurringTransactionRow"/>
/// carrying recurrence metadata (rrule / source_payload / auto-commit) and a
/// pointer to the template header.
/// </summary>
/// <remarks>
/// <para>The template header+legs are built exactly like
/// <see cref="TransactionMapper"/> builds a live txn (origin leg on the source
/// account + counterpart on each split's target, shared posting_index) — one
/// validated construction path, no second SQL builder (ADR-0048 D6). The
/// header carries a synthetic <c>external_id</c> (<c>"mdreminder:{id}"</c>) so
/// the bulk upsert dedups it idempotently; <c>origin='manual'</c> +
/// <c>provider_key=null</c> satisfies the provider-key CHECK while the non-null
/// external_id satisfies the external-id-or-manual CHECK.</para>
///
/// <para><see cref="RecurringTransactionRow.TemplateHeaderId"/> is set to the
/// proposed header id here; the import step remaps it to the PERSISTED id after
/// upserting the header (it differs from the proposed id on re-import).</para>
/// </remarks>
public static class ReminderMapper
{
    public enum SkipReason
    {
        NoTemplate,             // reminder has no embedded txn
        UnknownSourceAccount,   // txn.acct doesn't resolve to a Coffer account
        UnknownSplitAccount,    // a split's acct doesn't resolve
        NoSplits,               // template has no (emittable) splits
        UnparseableStartDate,   // sdt missing or malformed
    }

    /// <summary>
    /// Outcome of mapping one reminder. <see cref="HeaderTags"/> and
    /// <see cref="LegTags"/> are the template's tag names, as its notes were planned.
    /// </summary>
    public sealed record MapResult(
        TxnHeaderRow? Header,
        IReadOnlyList<TxnLegRow> Legs,
        RecurringTransactionRow? Row,
        SkipReason? Skip,
        IReadOnlyList<string>? HeaderTags = null,
        IReadOnlyList<LegTagSeed>? LegTags = null);

    public static MapResult Map(
        MdReminder reminder,
        IReadOnlyDictionary<string, AccountRef> accountByMdId,
        Guid ledgerId,
        string importSource,
        string rawJson)
    {
        ArgumentNullException.ThrowIfNull(reminder);
        ArgumentNullException.ThrowIfNull(accountByMdId);

        if (reminder.Txn is null) return Skip(SkipReason.NoTemplate);
        var txn = reminder.Txn;
        if (!accountByMdId.TryGetValue(txn.AcctId, out var sourceRef))
            return Skip(SkipReason.UnknownSourceAccount);
        if (txn.Splits.Count == 0) return Skip(SkipReason.NoSplits);
        foreach (var split in txn.Splits)
            if (!accountByMdId.ContainsKey(split.AcctId)) return Skip(SkipReason.UnknownSplitAccount);

        var startDate = ParseMdDateOnly(reminder.StartDate);
        if (startDate is null) return Skip(SkipReason.UnparseableStartDate);

        // Drop self-referential splits (target == source) before emitting legs
        // — same guard as TransactionMapper (they'd collide on the per-posting
        // account unique index).
        var emittable = new List<MdSplit>(txn.Splits.Count);
        foreach (var split in txn.Splits)
            if (accountByMdId[split.AcctId].Id != sourceRef.Id) emittable.Add(split);
        if (emittable.Count == 0) return Skip(SkipReason.NoSplits);

        // Same rule as the live bank route, so a template and the occurrences
        // fired from it agree: a one-posting brokerage cash move is 'transfer'.
        // The bank route only ever sees txns that are not investment-shaped, so
        // the rule is gated the same way here.
        var (action, postingRole) = txn.IsInvestmentShape
            ? (null, null)
            : BrokerageCashTransfer.Classify(sourceRef, emittable.Count);

        var templateHeaderId = Guid.NewGuid();
        var postedAt = new DateTimeOffset(startDate.Value.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);

        var header = new TxnHeaderRow(
            Id:                  templateHeaderId,
            LedgerId:            ledgerId,
            Origin:              "manual",
            ExternalId:          "mdreminder:" + reminder.Id,
            Payee:               NullIfEmpty(reminder.Description) ?? NullIfEmpty(txn.Description),
            // Planned with the legs below: the reminder's memo, else its txn's.
            Memo:                null,
            PostedAt:            postedAt,
            // A series carries no tax date (ADR-0116): an occurrence takes one only
            // when posted, so a reminder txn's `td` is not imported (it stays in
            // the raw payload).
            TransactedAt:        null,
            Status:              "uncleared",
            CheckNumber:         NullIfEmpty(txn.CheckNumber),
            IsPending:           false,
            IsHidden:            false,
            IsMergedInto:        null,
            ImportSource:        importSource,
            ClearedAt:           null,
            ClearedByUserId:     null,
            OnlineMatchFitid:    null,
            OnlineMatchFiId:     null,
            Action:              action,
            // Mig 263: the reminder's account (txn.acctid, also the series source),
            // stamped below once the legs exist.
            OriginatingAccountId: null,
            ProviderKey:         null,
            IsMergeWinner:       false,
            ProviderRawPayload:  null,
            IsRecurringTemplate: true);

        var legs = new List<TxnLegRow>(emittable.Count * 2);
        var postings = new List<MoneydanceNotes.BankPosting>(emittable.Count);
        foreach (var split in emittable)
        {
            var targetRef = accountByMdId[split.AcctId];
            postings.Add(new MoneydanceNotes.BankPosting(split, targetRef.Id));
            // As an imported transaction's legs: each side at its own currency's
            // decimals, a category side the real side's amount (MdAmounts.Posting).
            var (sourceAmount, targetAmount) = MdAmounts.Posting(split, sourceRef, targetRef);

            legs.Add(new TxnLegRow(
                Id:           Guid.NewGuid(),
                HeaderId:     templateHeaderId,
                LedgerId:     ledgerId,
                AccountId:    sourceRef.Id,
                PostingIndex: split.Index,
                LegMemo:      null,
                Amount:       sourceAmount,
                SecurityId:   null,
                Quantity:     null,
                UnitPrice:    null,
                PostingRole:  postingRole));

            legs.Add(new TxnLegRow(
                Id:           Guid.NewGuid(),
                HeaderId:     templateHeaderId,
                LedgerId:     ledgerId,
                AccountId:    targetRef.Id,
                PostingIndex: split.Index,
                LegMemo:      null,
                Amount:       targetAmount,
                SecurityId:   null,
                Quantity:     null,
                UnitPrice:    null,
                PostingRole:  postingRole));
        }

        // acdays: -1 = auto-commit OFF (manual); >= 0 = auto-commit that many
        // days before due (verified against a sample MD export).
        int? autoCommitDaysBefore = reminder.AckDays is { } ackDays && ackDays >= 0 ? ackDays : null;

        var rrule = MdReminderRrule.Build(reminder);
        var endDate = ParseMdDateOnly(reminder.LastDate);
        var lastAcknowledged = ParseMdDateOnly(reminder.AcknowledgedDate);
        // next_due is a DERIVED cursor (not seed-only metadata, so the upsert
        // refreshes it every import): the first occurrence after Moneydance's
        // acknowledged date. Computed through the SAME shared calculator the API
        // uses on fire/skip/edit, so a freshly imported reminder's cursor matches
        // what the API would compute (ADR-0051) — and an old series isn't
        // stranded on its 2015 first occurrence.
        var nextDue = NextDueCalculator.NextDue(
            new RecurrenceExpander(), rrule, startDate.Value, endDate,
            consumedThrough: lastAcknowledged);

        var row = new RecurringTransactionRow(
            Id:                   Guid.NewGuid(),
            LedgerId:             ledgerId,
            ExternalId:           reminder.Id,
            Rrule:                rrule,
            SourcePayload:        NullIfEmpty(rawJson),
            AutoCommitDaysBefore: autoCommitDaysBefore,
            TemplateHeaderId:     templateHeaderId,   // proposed; step remaps to persisted
            SourceAccountId:      sourceRef.Id,        // originating account (drives the agenda amount)
            StartDate:            startDate.Value,
            EndDate:              endDate,
            NextDueDate:          nextDue,
            LastAcknowledgedDate: lastAcknowledged,
            IsLoanReminder:       reminder.IsLoanReminder,
            IsActive:             true,
            Origin:               "moneydance_import");

        // The template's notes, placed as a live bank-route transaction's are
        // (MoneydanceNotes), from the reminder's account, which is on every
        // posting's source leg and so the template's originating account. The
        // memo is the reminder's own, else its txn's; Moneydance keeps no feed
        // memo on a reminder.
        var plan = MoneydanceNotes.PlanBankRoute(
            ImportAnnotations.ShapeOf(sourceRef, action, legs),
            sourceRef.Id,
            MoneydanceNotes.WrittenMemo(reminder.Memo, txn.Memo),
            txn.Description,
            reminder.Tags,
            postings);
        var stamped = ImportAnnotations.Stamp(plan, header, legs);

        return new MapResult(stamped.Header, stamped.Legs, row, Skip: null, stamped.HeaderTags, stamped.LegTags);
    }

    private static MapResult Skip(SkipReason reason) => new(null, [], null, reason);

    // The yyyyMMdd rule is MD-wide (reminders' `sdt`, accounts' `date_created`),
    // so it lives on MdItem and both callers share it.
    private static DateOnly? ParseMdDateOnly(int? yyyymmdd) => MdItem.ParseMdDate(yyyymmdd);

    private static string? NullIfEmpty(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value;
}
