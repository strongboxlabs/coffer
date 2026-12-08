using Coffer.Api.Db;

namespace Coffer.Api.Tests.Unit.Db;

/// <summary>
/// The order of the later transfers' step (ADR-0119 D13, <see cref="LaterTransfers.ScheduleAsync"/>),
/// apart from the database: by instant, and at one instant by header, a transfer judged only
/// when its source changed before it, each judged again after a re-planned transfer arrives
/// at its source, and a cycle bounded.
/// </summary>
public sealed class LaterTransfersScheduleTests
{
    private static readonly Guid SecurityId = new("00000000-0000-4000-8000-0000000000aa");
    private static readonly Guid A = new("00000000-0000-4000-8000-00000000000a");
    private static readonly Guid B = new("00000000-0000-4000-8000-00000000000b");
    private static readonly Guid C = new("00000000-0000-4000-8000-00000000000c");

    /// <summary>Header ids that sort in the order of their last digit.</summary>
    private static Guid Id(int n) => new($"00000000-0000-4000-8000-{n:D12}");

    private static readonly DateTime Day1 = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Day2 = new(2026, 2, 1, 0, 0, 0, DateTimeKind.Utc);

    private static LaterTransfers.Node Move(int id, DateTime at, Guid from, Guid to) =>
        new(Id(id), at, (from, SecurityId), (to, SecurityId));

    private static Dictionary<(Guid, Guid), WalkPlace> Changed(Guid holdings, DateTime at) =>
        new() { [(holdings, SecurityId)] = WalkPlace.At(holdings, SecurityId, at, null) };

    [Fact]
    public async Task A_transfer_out_of_a_destination_is_judged_after_the_one_into_it_at_one_instant_whatever_their_ids()
    {
        // B to C sorts first by header, A to B second; both on one day, A changed before it.
        var intoB = Move(2, Day1, A, B);
        var outOfB = Move(1, Day1, B, C);
        var judged = new List<Guid>();
        var refused = await LaterTransfers.ScheduleAsync([intoB, outOfB], Changed(A, Day1.AddDays(-1)), new HashSet<Guid>(),
            id =>
            {
                judged.Add(id);
                return Task.FromResult(id == intoB.HeaderId ? LaterTransfers.Step.Replanned : LaterTransfers.Step.Kept);
            });

        Assert.Null(refused);
        // B to C is not judged until A to B, re-planned, arrives at B.
        Assert.Equal([intoB.HeaderId, outOfB.HeaderId], judged);
    }

    [Fact]
    public async Task A_chain_is_followed_across_instants_and_stops_at_the_first_transfer_that_still_agrees()
    {
        var first = Move(1, Day1, A, B);
        var second = Move(2, Day2, B, C);
        var third = Move(3, Day2.AddDays(1), C, A);
        var judged = new List<Guid>();
        await LaterTransfers.ScheduleAsync([third, second, first], Changed(A, Day1.AddDays(-1)), new HashSet<Guid>(),
            id =>
            {
                judged.Add(id);
                return Task.FromResult(id == first.HeaderId ? LaterTransfers.Step.Replanned : LaterTransfers.Step.Kept);
            });

        // The second agrees, so nothing arrives at C changed and the third is not judged.
        Assert.Equal([first.HeaderId, second.HeaderId], judged);
    }

    [Fact]
    public async Task A_transfer_whose_source_did_not_change_before_it_is_not_judged_unless_the_write_asks()
    {
        var before = Move(1, Day1, A, B);
        var asked = Move(2, Day1, C, B);
        var judged = new List<Guid>();
        await LaterTransfers.ScheduleAsync([before, asked], Changed(A, Day2), new HashSet<Guid> { asked.HeaderId },
            id =>
            {
                judged.Add(id);
                return Task.FromResult(LaterTransfers.Step.Kept);
            });

        // The write changed A only after the first transfer, and asks for the second.
        Assert.Equal([asked.HeaderId], judged);
    }

    [Fact]
    public async Task A_cycle_at_one_instant_that_never_settles_ends_after_one_pass_more_than_its_transfers()
    {
        var aToB = Move(1, Day1, A, B);
        var bToA = Move(2, Day1, B, A);
        var calls = 0;
        var refused = await LaterTransfers.ScheduleAsync([aToB, bToA], Changed(A, Day1.AddDays(-1)), new HashSet<Guid>(),
            _ =>
            {
                // A step that never settles: every judge re-plans. Unbounded, this would run
                // forever; the guard here fails it instead of hanging the suite.
                if (++calls > 100) throw new InvalidOperationException("The schedule did not stop.");
                return Task.FromResult(LaterTransfers.Step.Replanned);
            });

        Assert.Null(refused);
        Assert.True(calls <= 3 * 2, $"{calls} judgements for two transfers at one instant.");
    }

    [Fact]
    public async Task A_refused_step_stops_the_schedule_and_names_its_transfer()
    {
        var first = Move(1, Day1, A, B);
        var second = Move(2, Day2, B, C);
        var judged = new List<Guid>();
        var refused = await LaterTransfers.ScheduleAsync([first, second], Changed(A, Day1.AddDays(-1)), new HashSet<Guid>(),
            id =>
            {
                judged.Add(id);
                return Task.FromResult(LaterTransfers.Step.Refused);
            });

        Assert.Equal(first.HeaderId, refused);
        Assert.Equal([first.HeaderId], judged);
    }
}
