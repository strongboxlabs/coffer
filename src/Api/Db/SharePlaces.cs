namespace Coffer.Api.Db;

/// <summary>
/// Decimal places of a share count, counted exactly (ADR-0120): the places the value
/// needs, so a trailing zero is not one (one and a half has one place, however many zeros
/// follow the five). The one count the investment write path compares with a security's
/// <c>share_decimals</c>.
/// </summary>
internal static class SharePlaces
{
    /// <summary>The fewest decimal places that hold <paramref name="value"/> exactly.</summary>
    public static int Of(decimal value)
    {
        var scale = (decimal.GetBits(value)[3] >> 16) & 0xFF;
        // Each place whose digit is zero, from the right, is not a place.
        while (scale > 0 && Math.Round(value, scale - 1) == value) scale--;
        return scale;
    }

    /// <summary>True when <paramref name="value"/> has no more than <paramref name="allowed"/>
    /// decimal places.</summary>
    public static bool Fits(decimal value, int allowed) => Of(value) <= allowed;
}
