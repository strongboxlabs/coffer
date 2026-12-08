using Coffer.Api.Tests.Integration.Infra;
using Coffer.Domain.Investment;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// Pure investment-event aggregation (ADR-0080): a header's legs → one event
/// projection. Ported from the SPA's <c>investmentAggregator.test.ts</c> — the
/// single server-side copy that both the register read and MCP consume. The
/// account ids are short structural sentinels so the assertions read like the
/// ADR-0028 rules they exercise.
/// </summary>
public sealed class InvestmentEventProjectorTests
{
    private static readonly Guid Brokerage       = new("00000000-0000-0000-0000-0000000000aa");
    private static readonly Guid HoldingsSibling = new("00000000-0000-0000-0000-0000000000bb");
    private static readonly Guid InvestmentFees  = new("00000000-0000-0000-0000-0000000000cc");
    private static readonly Guid DividendIncome  = new("00000000-0000-0000-0000-0000000000dd");
    private static readonly Guid ExternalBank    = new("00000000-0000-0000-0000-0000000000ee");
    private static readonly Guid Miscellaneous   = new("00000000-0000-0000-0000-0000000000ff");
    private static readonly Guid CounterpartyLeg = new("00000000-0000-0000-0000-000000000099");

    private static InvestmentEventLeg Leg(
        int legIndex = 0,
        decimal amount = 0,
        decimal? balanceAfter = 1000,
        string? postingRole = null,
        string? derivedAction = null,
        Guid? securityId = null,
        string? securityTicker = null,
        string? securityName = null,
        decimal? quantity = null,
        decimal? unitPrice = null,
        Guid? counterpartyAccountId = null,
        string? counterpartyAccountName = null,
        string? counterpartyAccountType = null)
        => new(
            Id: Guid.Empty,
            LegIndex: legIndex,
            Amount: amount,
            BalanceAfter: balanceAfter,
            PostingRole: postingRole,
            DerivedAction: derivedAction,
            CounterpartyId: CounterpartyLeg,
            SecurityId: securityId,
            SecurityTicker: securityTicker,
            SecurityName: securityName,
            Quantity: quantity,
            UnitPrice: unitPrice,
            CounterpartyAccountId: counterpartyAccountId,
            CounterpartyAccountName: counterpartyAccountName,
            CounterpartyAccountType: counterpartyAccountType);

    // ---- single-leg -----------------------------------------------------

    [Fact]
    public void Strips_holdings_sibling_counterparty_on_solo_buy()
    {
        var buy = Leg(
            amount: -20000, postingRole: PostingRoles.Security,
            securityId: Guid.NewGuid(), securityTicker: "IDXA", quantity: 100, unitPrice: 200,
            counterpartyAccountId: HoldingsSibling,
            counterpartyAccountName: "Brokerage Holdings", counterpartyAccountType: "investment");

        var e = InvestmentEventProjector.ProjectEvent(new[] { buy }, HoldingsSibling);

        Assert.Null(e.CounterpartyAccountId);
        Assert.Null(e.CounterpartyAccountName);
        Assert.Null(e.CounterpartyAccountType);
        Assert.Equal(-20000m, e.Amount);
        Assert.Equal("IDXA", e.SecurityTicker);
    }

    [Fact]
    public void Projects_single_income_role_into_category_slot()
    {
        var div = Leg(
            amount: 150, postingRole: PostingRoles.Income,
            counterpartyAccountId: DividendIncome,
            counterpartyAccountName: "Dividend Income", counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { div }, HoldingsSibling);

        // Legacy counterparty stays populated for back-compat + the new slot.
        Assert.Equal("Dividend Income", e.CounterpartyAccountName);
        Assert.Equal("Dividend Income", e.CategoryAccountName);
        Assert.Equal("category", e.CategoryAccountType);
        Assert.Null(e.TransferAccountName);
    }

    [Fact]
    public void Projects_single_transfer_role_into_transfer_slot()
    {
        var xfer = Leg(
            amount: -500, postingRole: PostingRoles.Transfer,
            counterpartyAccountId: ExternalBank,
            counterpartyAccountName: "Checking", counterpartyAccountType: "bank");

        var e = InvestmentEventProjector.ProjectEvent(new[] { xfer }, HoldingsSibling);

        Assert.Equal("Checking", e.TransferAccountName);
        Assert.Equal("bank", e.TransferAccountType);
        Assert.Null(e.CategoryAccountName);
    }

    [Fact]
    public void Projects_single_misc_expense_into_category_slot_sign_preserved()
    {
        // MD stamps postingRole='income' on both inc + exp splittypes; the
        // expense direction lives in the amount sign, not the role.
        var miscExp = Leg(
            amount: -25, postingRole: PostingRoles.Income,
            counterpartyAccountId: InvestmentFees,
            counterpartyAccountName: "Investment Fees", counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { miscExp }, HoldingsSibling);

        Assert.Equal("Investment Fees", e.CategoryAccountName);
        Assert.Null(e.TransferAccountName);
        Assert.Equal(-25m, e.Amount);
    }

    [Fact]
    public void Preserves_role_less_non_holdings_counterparty_on_a_single_leg()
    {
        // A plain cash-shape brokerage row (action null → postingRole null)
        // categorized to an income account. normalizeSingleLeg preserved this
        // counterparty; the unified projector must too (bare aggregateLegs blanks it).
        var plain = Leg(
            amount: 300,
            counterpartyAccountId: DividendIncome,
            counterpartyAccountName: "Dividend Income", counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { plain }, HoldingsSibling);

        Assert.Equal(DividendIncome, e.CounterpartyAccountId);
        Assert.Equal("Dividend Income", e.CounterpartyAccountName);
        // No role → neither slot is filled.
        Assert.Null(e.CategoryAccountName);
        Assert.Null(e.TransferAccountName);
    }

    // ---- multi-leg ------------------------------------------------------

    [Fact]
    public void Collapses_buy_plus_fee_into_one_event_with_fee_subtitle()
    {
        var principal = Leg(
            legIndex: 0, amount: -20000, balanceAfter: 30000, postingRole: PostingRoles.Security,
            securityId: Guid.NewGuid(), securityTicker: "IDXA", securityName: "Index Fund A",
            quantity: 100, unitPrice: 200,
            counterpartyAccountId: HoldingsSibling,
            counterpartyAccountName: "Brokerage Holdings", counterpartyAccountType: "investment");
        var fee = Leg(
            legIndex: 1, amount: -15, balanceAfter: 29985, postingRole: PostingRoles.Fee,
            counterpartyAccountId: InvestmentFees,
            counterpartyAccountName: "Investment Fees", counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { principal, fee }, HoldingsSibling);

        Assert.Equal(-20015m, e.Amount);          // summed
        Assert.Equal(29985m, e.BalanceAfter);     // highest leg_index
        Assert.Equal(15m, e.FeeAmount);           // positive for display
        Assert.Equal("IDXA", e.SecurityTicker);   // from principal
        Assert.Equal(100m, e.Quantity);
        Assert.Equal(200m, e.UnitPrice);
        // Fee is NOT promoted to the primary chip.
        Assert.Null(e.CounterpartyAccountName);
        Assert.Equal("Investment Fees", e.FeeCategoryName);
    }

    [Fact]
    public void Collapses_sell_plus_fee_positive_principal_negative_fee()
    {
        var principal = Leg(
            legIndex: 0, amount: 4500, balanceAfter: 34500, postingRole: PostingRoles.Security,
            securityId: Guid.NewGuid(), securityTicker: "IDXA", quantity: -20, unitPrice: 225,
            counterpartyAccountId: HoldingsSibling, counterpartyAccountName: "Brokerage Holdings",
            counterpartyAccountType: "investment");
        var fee = Leg(
            legIndex: 1, amount: -5, balanceAfter: 34495, postingRole: PostingRoles.Fee,
            counterpartyAccountId: InvestmentFees, counterpartyAccountName: "Investment Fees",
            counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { principal, fee }, HoldingsSibling);

        Assert.Equal(4495m, e.Amount);
        Assert.Equal(5m, e.FeeAmount);
        Assert.Equal(34495m, e.BalanceAfter);
        Assert.Equal("IDXA", e.SecurityTicker);
    }

    [Fact]
    public void Collapses_div_reinvest_with_no_fee_subtitle()
    {
        var divLeg = Leg(
            legIndex: 0, amount: 50, postingRole: PostingRoles.Income,
            counterpartyAccountId: DividendIncome, counterpartyAccountName: "Dividend Income",
            counterpartyAccountType: "category");
        var buyLeg = Leg(
            legIndex: 1, amount: -50, balanceAfter: 30000, postingRole: PostingRoles.Security,
            securityId: Guid.NewGuid(), securityTicker: "MMFA", securityName: "Money Market Fund A",
            quantity: 50, unitPrice: 1,
            counterpartyAccountId: HoldingsSibling, counterpartyAccountName: "Brokerage Holdings",
            counterpartyAccountType: "investment");

        var e = InvestmentEventProjector.ProjectEvent(new[] { divLeg, buyLeg }, HoldingsSibling);

        // Still zero — the net of this account's legs, per ADR-0028. That is
        // the contract, not a defect, and it does not change.
        Assert.Equal(0m, e.Amount);
        // …and the settled money the event actually moved, per ADR-0073 D1,
        // which the register had no way to show. |security leg| = the buy.
        Assert.Equal(50m, e.SettledAmount);
        Assert.Null(e.FeeAmount);
        Assert.Null(e.FeeCategoryName);
        Assert.Equal("Dividend Income", e.CounterpartyAccountName);
        Assert.Equal("MMFA", e.SecurityTicker);   // from the leg that carries it
        Assert.Equal(50m, e.Quantity);
    }

    [Fact]
    public void Collapses_three_leg_div_xfr_plus_fee()
    {
        var incLeg = Leg(
            legIndex: 0, amount: 200, postingRole: PostingRoles.Income,
            counterpartyAccountId: DividendIncome, counterpartyAccountName: "Dividend Income",
            counterpartyAccountType: "category");
        var xferLeg = Leg(
            legIndex: 1, amount: -195, balanceAfter: 29800, postingRole: PostingRoles.Transfer,
            counterpartyAccountId: ExternalBank, counterpartyAccountName: "Checking",
            counterpartyAccountType: "bank");
        var feeLeg = Leg(
            legIndex: 2, amount: -5, balanceAfter: 29795, postingRole: PostingRoles.Fee,
            counterpartyAccountId: InvestmentFees, counterpartyAccountName: "Investment Fees",
            counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { incLeg, xferLeg, feeLeg }, HoldingsSibling);

        Assert.Equal(0m, e.Amount);               // income less transfer less fee: they cancel
        // No security-role leg exists on an in-kind dividend — the security is
        // pinned to the income leg — so the settled amount comes from the
        // TRANSFER leg. Keying this on the security role alone would have left
        // every divx null.
        Assert.Equal(195m, e.SettledAmount);
        Assert.Equal(5m, e.FeeAmount);
        Assert.Equal(29795m, e.BalanceAfter);
        Assert.Equal("Dividend Income", e.CategoryAccountName);
        Assert.Equal("Checking", e.TransferAccountName);
        Assert.Equal("Investment Fees", e.FeeCategoryName);
        Assert.Equal("Dividend Income", e.CounterpartyAccountName);   // legacy = category
    }

    [Fact]
    public void Collapses_misc_exp_plus_fee_main_on_income_role_actual_fee_on_fee_role()
    {
        var mainExp = Leg(
            legIndex: 0, amount: -20.05m, postingRole: PostingRoles.Income,
            counterpartyAccountId: Miscellaneous, counterpartyAccountName: "Miscellaneous",
            counterpartyAccountType: "category");
        var fee = Leg(
            legIndex: 1, amount: -0.20m, balanceAfter: 28500, postingRole: PostingRoles.Fee,
            counterpartyAccountId: InvestmentFees, counterpartyAccountName: "Investment Fees",
            counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { mainExp, fee }, HoldingsSibling);

        Assert.Equal(-20.25m, e.Amount);
        Assert.Equal("Miscellaneous", e.CategoryAccountName);   // main expense
        Assert.Equal("Investment Fees", e.FeeCategoryName);      // separate fee
        Assert.Equal(0.20m, e.FeeAmount);
    }

    [Fact]
    public void Falls_back_to_leg_security_id_on_qty_zero_rows()
    {
        // MD pins a security on the qty=0 cash leg of an income pair so the row
        // joins per-security queries; the ticker/name must surface, qty stays null.
        var incLeg = Leg(
            legIndex: 0, amount: 12.34m, postingRole: PostingRoles.Income,
            securityId: Guid.NewGuid(), securityTicker: "ETFA", securityName: "Index ETF A",
            quantity: null, unitPrice: null,
            counterpartyAccountId: DividendIncome, counterpartyAccountName: "Interest Received",
            counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { incLeg }, HoldingsSibling);

        Assert.Equal("ETFA", e.SecurityTicker);
        Assert.Equal("Index ETF A", e.SecurityName);
        Assert.Null(e.Quantity);
        Assert.Null(e.UnitPrice);
    }

    // ---- derived-Xfr target split (parent aggregate) --------------------

    [Fact]
    public void Projects_derived_xfr_counterparty_on_the_split_parent_aggregate()
    {
        // A paycheck's 401(k) target legs carry postingRole=null + derivedAction='Xfr'.
        // Without the derived-Xfr fallback the parent's "Show other side" would have
        // no counterparty. Both the legacy chip AND the transfer slot must resolve.
        var deferral = Leg(
            legIndex: 0, amount: 1111.11m, derivedAction: "Xfr",
            counterpartyAccountId: ExternalBank, counterpartyAccountName: "Paycheck",
            counterpartyAccountType: "bank");
        var match = Leg(
            legIndex: 1, amount: 222.22m, derivedAction: "Xfr",
            counterpartyAccountId: ExternalBank, counterpartyAccountName: "Paycheck",
            counterpartyAccountType: "bank");

        var e = InvestmentEventProjector.ProjectEvent(new[] { deferral, match }, HoldingsSibling);

        Assert.Equal(ExternalBank, e.CounterpartyAccountId);
        Assert.Equal(ExternalBank, e.TransferAccountId);
        Assert.Equal(1333.33m, e.Amount);
    }

    // ---- no-holdings fallback -------------------------------------------

    [Fact]
    public void Collapses_group_even_when_brokerage_has_no_holdings_sibling()
    {
        var a = Leg(legIndex: 0, amount: -100);
        var b = Leg(legIndex: 1, amount: -10);

        var e = InvestmentEventProjector.ProjectEvent(new[] { a, b }, holdingsSiblingId: null);

        Assert.Equal(-110m, e.Amount);
    }

    [Fact]
    public void Preserves_counterparty_on_single_leg_when_holdings_id_is_null()
    {
        // No holdings id → no stripping is possible; the counterparty must survive.
        var single = Leg(
            counterpartyAccountId: HoldingsSibling, counterpartyAccountName: "Brokerage Holdings",
            counterpartyAccountType: "investment");

        var e = InvestmentEventProjector.ProjectEvent(new[] { single }, holdingsSiblingId: null);

        Assert.Equal(HoldingsSibling, e.CounterpartyAccountId);
        Assert.Equal("Brokerage Holdings", e.CounterpartyAccountName);
    }

    // ---- guards ---------------------------------------------------------

    [Fact]
    public void Throws_on_empty_legs()
    {
        Assert.Throws<ArgumentException>(() =>
            InvestmentEventProjector.ProjectEvent(Array.Empty<InvestmentEventLeg>(), HoldingsSibling));
    }

    /// <summary>
    /// A sale whose proceeds a fee exactly consumes: net zero, and the settled
    /// amount EQUALS the fee by construction.
    /// </summary>
    /// <remarks>
    /// Entries of this shape are legitimate, across sell, sellx AND buy. The
    /// projector still reports both numbers — suppressing here would hide a
    /// true value from every other consumer, including MCP — and it is the
    /// register's subtitle that declines to print the same figure twice. The
    /// assertion below is what makes that relationship explicit, so a later
    /// change to either side has to confront it.
    /// </remarks>
    [Fact]
    public void Projects_settled_equal_to_fee_when_a_fee_consumes_the_proceeds()
    {
        var sellLeg = Leg(
            legIndex: 0, amount: 25, postingRole: PostingRoles.Security,
            securityId: Guid.NewGuid(), securityTicker: "AAA", securityName: "Fund A",
            quantity: -5, unitPrice: 5,
            counterpartyAccountId: HoldingsSibling, counterpartyAccountName: "Brokerage Holdings",
            counterpartyAccountType: "investment");
        var feeLeg = Leg(
            legIndex: 1, amount: -25, balanceAfter: 1000, postingRole: PostingRoles.Fee,
            counterpartyAccountId: InvestmentFees, counterpartyAccountName: "Investment Fees",
            counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { sellLeg, feeLeg }, HoldingsSibling);

        Assert.Equal(0m, e.Amount);
        Assert.Equal(25m, e.SettledAmount);
        Assert.Equal(25m, e.FeeAmount);
        // The equality is the trap: a surface that renders both prints the same
        // figure twice under a zero.
        Assert.Equal(e.FeeAmount, e.SettledAmount);
    }

    /// <summary>An event with neither a security nor a transfer leg has no
    /// settled amount — null, not zero. "Unknown" is not "nothing".</summary>
    [Fact]
    public void Projects_null_settled_when_no_leg_carries_one()
    {
        var incLeg = Leg(
            legIndex: 0, amount: 10, postingRole: PostingRoles.Income,
            counterpartyAccountId: DividendIncome, counterpartyAccountName: "Dividend Income",
            counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(new[] { incLeg }, HoldingsSibling);

        Assert.Null(e.SettledAmount);
    }

    // ---- several quantity legs (a transfer of shares taking several lots) ----
    //
    // Over every boundary magnitude and the production shapes (engineering standards
    // 5.2.1): 1, 11 or 99 slices of three-place counts at twelve-place prices, whose
    // doubles' sum would miss the count, from the source side (negative) and the
    // destination side (positive).

    private static InvestmentEventLeg SliceLeg(int legIndex, Guid securityId, decimal quantity, decimal? unitPrice) =>
        Leg(
            legIndex: legIndex, amount: 0, postingRole: PostingRoles.Security,
            securityId: securityId, securityTicker: "AAA", securityName: "Fund A",
            quantity: quantity, unitPrice: unitPrice,
            counterpartyAccountId: HoldingsSibling, counterpartyAccountName: "Brokerage Holdings",
            counterpartyAccountType: "investment");

    public static TheoryData<TransferShapes.Shape, int> ShapesBothSides
    {
        get
        {
            var data = new TheoryData<TransferShapes.Shape, int>();
            foreach (var s in TransferShapes.All)
            {
                data.Add(s, -1);
                data.Add(s, 1);
            }
            return data;
        }
    }

    private static InvestmentEventLeg[] Slices(TransferShapes.Shape s, int side, Guid sec) =>
        [.. s.Lots.Select((l, i) => SliceLeg(i, sec, side * l.Quantity, l.UnitPrice))];

    /// <summary>A transfer is one event of all its slices' shares, exactly, at their
    /// weighted average price rounded to the 12 places of the unit_price column, not the
    /// first slice.</summary>
    [Theory]
    [MemberData(nameof(ShapesBothSides))]
    public void Sums_the_slices_of_one_security_at_their_weighted_average_price(TransferShapes.Shape s, int side)
    {
        var sec = Guid.NewGuid();
        var e = InvestmentEventProjector.ProjectEvent(Slices(s, side, sec), HoldingsSibling);

        Assert.Equal(side * s.Shares, e.Quantity);
        Assert.Equal(sec, e.SecurityId);
        Assert.Equal("AAA", e.SecurityTicker);

        var expected = s.Lots.Count == 1
            // One slice is shown as stored.
            ? s.Lots[0].UnitPrice
            : Math.Round(s.Lots.Sum(l => l.Quantity * l.UnitPrice) / s.Shares, 12, MidpointRounding.AwayFromZero);
        Assert.Equal(expected, e.UnitPrice);
        // The average lies between the dearest and the cheapest slice, and the shares at
        // it come to the slices' total within half a unit of its last place per share.
        Assert.InRange(e.UnitPrice!.Value, s.Lots.Min(l => l.UnitPrice), s.Lots.Max(l => l.UnitPrice));
        Assert.True(Math.Abs(e.UnitPrice.Value * s.Shares - s.Lots.Sum(l => l.Quantity * l.UnitPrice))
                    <= s.Shares * 0.0000000000005m);
    }

    /// <summary>The rule, worked by hand once: three slices, the average at 12 places.</summary>
    [Fact]
    public void Rounds_the_average_at_twelve_places_half_away_from_zero()
    {
        var sec = Guid.NewGuid();
        var e = InvestmentEventProjector.ProjectEvent(
            new[] { SliceLeg(0, sec, 10, 5), SliceLeg(1, sec, 20, 8), SliceLeg(2, sec, 5, 11) },
            HoldingsSibling);

        Assert.Equal(35m, e.Quantity);
        // (10 x 5 + 20 x 8 + 5 x 11) / 35 = 265 / 35 = 7.571428571428571..., at 12 places.
        Assert.Equal(7.571428571429m, e.UnitPrice);
    }

    /// <summary>Legs on two securities are no one figure: the first leg stands for
    /// the event.</summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public void Keeps_the_first_leg_when_the_legs_name_two_securities(Boundary.Position p)
    {
        var first = Guid.NewGuid();
        var e = InvestmentEventProjector.ProjectEvent(
            new[] { SliceLeg(0, first, p.Quantity, p.BuyPrice), SliceLeg(1, Guid.NewGuid(), p.Quantity * 2, p.SellPrice) },
            HoldingsSibling);

        Assert.Equal(first, e.SecurityId);
        Assert.Equal(p.Quantity, e.Quantity);
        Assert.Equal(p.BuyPrice, e.UnitPrice);
    }

    /// <summary>Slices that sum to no shares have no price; one slice without a
    /// price leaves the average unknown.</summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public void Has_no_price_when_the_slices_sum_to_zero_or_one_is_unpriced(Boundary.Position p)
    {
        var sec = Guid.NewGuid();
        var zero = InvestmentEventProjector.ProjectEvent(
            new[] { SliceLeg(0, sec, p.Quantity, p.BuyPrice), SliceLeg(1, sec, -p.Quantity, p.BuyPrice) }, HoldingsSibling);
        Assert.Equal(0m, zero.Quantity);
        Assert.Null(zero.UnitPrice);

        var unpriced = InvestmentEventProjector.ProjectEvent(
            new[] { SliceLeg(0, sec, p.Quantity, p.BuyPrice), SliceLeg(1, sec, p.Quantity * 2, null) }, HoldingsSibling);
        Assert.Equal(p.Quantity * 3, unpriced.Quantity);
        Assert.Null(unpriced.UnitPrice);
    }

    /// <summary>Only security-role legs count: a fee leg that carries a quantity
    /// (a resolved row can borrow its sibling's) is not a second slice of the buy.</summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public void Does_not_count_a_fee_leg_that_carries_a_quantity(Boundary.Position p)
    {
        var sec = Guid.NewGuid();
        var fee = Leg(
            legIndex: 1, amount: -15, postingRole: PostingRoles.Fee,
            securityId: sec, quantity: p.Quantity, unitPrice: p.BuyPrice,
            counterpartyAccountId: InvestmentFees,
            counterpartyAccountName: "Investment Fees", counterpartyAccountType: "category");

        var e = InvestmentEventProjector.ProjectEvent(
            new[] { SliceLeg(0, sec, p.Quantity, p.BuyPrice), fee }, HoldingsSibling);

        Assert.Equal(p.Quantity, e.Quantity);
        Assert.Equal(p.BuyPrice, e.UnitPrice);
        Assert.Equal(15m, e.FeeAmount);
    }

    /// <summary>One leg is shown exactly as stored, digits beyond the column's scale
    /// included: the average applies only to several legs.</summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public void Shows_a_single_quantity_leg_as_stored(Boundary.Position p)
    {
        var e = InvestmentEventProjector.ProjectEvent(
            new[] { SliceLeg(0, Guid.NewGuid(), p.Quantity, 1.2345678901234m) }, HoldingsSibling);

        Assert.Equal(p.Quantity, e.Quantity);
        Assert.Equal(1.2345678901234m, e.UnitPrice);
    }
}
