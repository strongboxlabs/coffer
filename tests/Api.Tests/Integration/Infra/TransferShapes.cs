namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// The shapes a test of a transfer of shares runs over, at each magnitude of
/// <see cref="Boundary"/> (engineering standards 5.2.1): a transfer that takes 1, 11 or 99
/// lots, each a three-place count at a twelve-place unit price, plus the many-lot shape
/// (<see cref="Production99"/>, 99 lots of a large share count) and the exact cover
/// (<see cref="ExactCover11"/>, 11 lots). The many-lot and exact-cover shapes are repeated in a 0-place (JPY) and a 3-place
/// (KWD) currency. The SPA's <c>lib/boundaryTestFixtures.ts</c> builds the same shapes the
/// same way, so the two suites ask the same questions.
/// </summary>
/// <remarks>
/// A round fixture (ten shares in two lots at whole prices) cannot reach what a transfer
/// must handle: three-place counts whose sum as doubles is not their decimal sum (a count
/// a hair off, which a field shows and which walks a preview into the next lot), counts
/// whose sum as doubles is exact but which, subtracted one by one as doubles, leave a
/// residue (a shortfall of "0 sh" with no lot after them), and twelve-place unit costs
/// whose products carry 24 places.
/// </remarks>
public static class TransferShapes
{
    /// <summary>One shape: its lots, oldest first, the shares a transfer of all of them
    /// moves, and the currency of the brokerages that hold them.</summary>
    /// <param name="Name">Appears in the test name, so a failure says which shape broke.</param>
    /// <param name="Lots">Each lot's count and per-share price, oldest first.</param>
    /// <param name="Shares">The sum of the counts, exactly.</param>
    /// <param name="Currency">Both brokerages' currency: every amount and basis is rounded
    /// at its places.</param>
    public sealed record Shape(
        string Name, IReadOnlyList<(decimal Quantity, decimal UnitPrice)> Lots, decimal Shares, string Currency = "USD")
    {
        public override string ToString() => Name;

        /// <summary>The same lots in <paramref name="currency"/>, named for it.</summary>
        public Shape In(string currency) => this with { Name = $"{Name}, in {currency}", Currency = currency };
    }

    /// <summary>The numbers of lots a transfer takes in the shapes.</summary>
    public static IReadOnlyList<int> LotCounts { get; } = [1, 11, 99];

    /// <summary>The lot-count shapes' base price: lot i is priced a step above it.</summary>
    private const decimal ProductionPrice = 30.12m;

    /// <summary>A transfer of <paramref name="position"/>'s whole count in
    /// <paramref name="count"/> lots, priced a step above its buy price.</summary>
    public static Shape Of(Boundary.Position position, int count)
    {
        ArgumentNullException.ThrowIfNull(position);
        return Build($"{position.Name}, {count} lot{(count == 1 ? "" : "s")}", position.Quantity, position.BuyPrice, count);
    }

    /// <summary>The many-lot shape: 99 three-place lots of a large share count, whose
    /// sum as doubles comes out a hair under the decimal sum.</summary>
    public static Shape Production99 { get; } = Build("production shape, 99 lots of 45678.913", 45678.913m, ProductionPrice, 99);

    /// <summary>
    /// The exact cover: 11 three-place lots whose sum as doubles
    /// is exactly their decimal sum, but from which subtracting each lot in turn, as doubles, leaves about
    /// 2.7e-12. Walked in doubles with no lot after it, a transfer of all of them warned
    /// "Exceeds the position held on this date by 0 sh".
    /// </summary>
    public static Shape ExactCover11 { get; } = Priced("exact cover, 11 lots of 34183.166",
    [
        4123.346m, 3174.259m, 2101.69m, 2886.016m, 3222.179m, 2745.357m,
        2395.009m, 4020.798m, 3302.374m, 2559.796m, 3652.342m,
    ], ProductionPrice);

    /// <summary>The money dimension (engineering standards 5.2.1): the production and
    /// exact-cover shapes in a 0-place and a 3-place currency.</summary>
    public static IReadOnlyList<Shape> CurrencyShapes { get; } =
    [
        Production99.In("JPY"),
        Production99.In("KWD"),
        ExactCover11.In("JPY"),
        ExactCover11.In("KWD"),
    ];

    /// <summary>Every <see cref="Boundary.All"/> position at every lot count, the production
    /// and exact-cover shapes, then the currency shapes.</summary>
    public static IReadOnlyList<Shape> All { get; } =
        [.. Boundary.All.SelectMany(p => LotCounts.Select(n => Of(p, n))), Production99, ExactCover11, .. CurrencyShapes];

    /// <summary>The <c>[Theory]</c> matrix over <see cref="All"/>.</summary>
    public static TheoryData<Shape> Shapes => Data(All);

    /// <summary>
    /// The 1-, 11- and 99-lot shapes alone, at every <see cref="Boundary.All"/> position,
    /// then the production and exact-cover shapes: the matrix for a suite whose other
    /// cases already cover the currencies, or whose rig is in one currency.
    /// </summary>
    public static TheoryData<Shape> LotShapes =>
        Data([.. Boundary.All.SelectMany(p => LotCounts.Select(n => Of(p, n))), Production99, ExactCover11]);

    private static TheoryData<Shape> Data(IEnumerable<Shape> shapes)
    {
        var data = new TheoryData<Shape>();
        foreach (var s in shapes) data.Add(s);
        return data;
    }

    /// <summary>
    /// <paramref name="total"/> split into <paramref name="count"/> three-place counts,
    /// varied so no two neighbours are equal, the last taking what is left at the total's
    /// own scale; lot i priced <c>price</c> plus (i + 1) twelve-place steps (see
    /// <see cref="Priced"/>), so every price carries all twelve places.
    /// </summary>
    private static Shape Build(string name, decimal total, decimal price, int count)
    {
        const decimal step = 0.001m;
        var baseCount = decimal.Floor(total / count / step);
        var counts = new List<decimal>(count);
        var taken = 0m;
        for (var i = 0; i < count; i++)
        {
            var q = i == count - 1 ? total - taken : (baseCount + (i * 7 % 5) - 2) * step;
            if (q <= 0m) throw new InvalidOperationException($"{name}: lot {i} came out empty");
            counts.Add(q);
            taken += q;
        }
        return Priced(name, counts, price);
    }

    /// <summary>The lots <paramref name="counts"/>, lot i priced
    /// <c>price</c> plus (i + 1) twelve-place steps (the multiplier in the body).</summary>
    private static Shape Priced(string name, IReadOnlyList<decimal> counts, decimal price) =>
        new(name, [.. counts.Select((q, i) => (q, price + (i + 1) * 0.000123456789m))], counts.Sum());
}
