// The magnitudes and shapes a web test of a quantity, a unit cost or an amount runs over
// (engineering standards 5.2.1). The positions mirror tests/Api.Tests/Integration/Infra/
// Boundary.cs, the API suites' one source of truth: a test seeded with ten whole shares
// at a round price never reaches the figures where double arithmetic goes wrong, so a
// test touching those figures runs over every position here, not one comfortable size.
//
// The transfer shapes a transfer must handle: a transfer of shares that takes 1,
// 11 or 99 lots, each lot a three-place count (the large-fractional shapes' last lot
// takes the six-place rest) and a twelve-place unit cost, beside a reinvestment the same
// day, whose lot is open right after them. Double arithmetic fails them two ways, and
// each way has shapes that reach it:
//
// - the doubles' sum misses the decimal sum (`naiveSumIsInexact`): a count a hair off,
//   which a field shows and which walks a preview into the next lot. The typical and
//   large-fractional 99-lot shapes, the large-fractional 11-lot shape and PRODUCTION_99
//   do; a 1-lot shape cannot.
// - the doubles' sum is exact, but subtracting the lots from the count one by one leaves
//   a residue above zero (`naiveWalkLeavesResidue`): with no lot after them, a preview
//   warns "Exceeds the position held on this date by 0 sh". EXACT_COVER_11 does, and
//   PRODUCTION_99 leaves a residue too.
//
// The money dimension: every shape is in USD (2 places), and PRODUCTION_99 and
// EXACT_COVER_11 are repeated in a 0-place (JPY) and a 3-place (KWD) currency, with
// MIDPOINT shapes whose lots' bases land exactly on half a minor unit, where half away
// from zero and half to even disagree.
//
// The expected figures are worked out here, on BigInt, independently of lib/decimal, so
// a test asserts against them rather than against the arithmetic it is testing. Every
// name and figure is synthetic.

/** One seedable position from Boundary.cs: shares, a per-share cost, and its basis. */
export interface BoundaryPosition {
    readonly name: string;
    /** Exact text of the share count. */
    readonly quantity: string;
    /** Exact text of the per-share cost. */
    readonly buyPrice: string;
}

/** Whole shares, three-figure money (Boundary.Typical). */
export const TYPICAL: BoundaryPosition = { name: 'typical', quantity: '10', buyPrice: '180' };

/** A fractional count with six decimals and a basis that does not divide evenly
 *  (Boundary.LargeFractional). */
export const LARGE_FRACTIONAL: BoundaryPosition = {
    name: 'large-fractional',
    quantity: '123456.789012',
    buyPrice: '8.10',
};

/** Every position, as Boundary.All lists them. */
export const POSITIONS: readonly BoundaryPosition[] = [TYPICAL, LARGE_FRACTIONAL];

/** The numbers of lots a transfer of shares takes in the shapes below. */
export const LOT_COUNTS = [1, 11, 99] as const;

/** The scale of a stored quantity and unit cost (NUMERIC(25,12), migration 180). */
export const QUANTITY_SCALE = 12;

/** The currencies the shapes' money is in, with their ISO 4217 minor units. */
export const SHAPE_CURRENCIES = { JPY: 0, USD: 2, KWD: 3 } as const;
export type ShapeCurrency = keyof typeof SHAPE_CURRENCIES;

/** One open lot as the open-lots read answers it, with its exact text beside. */
export interface FixtureLot {
    readonly lotId: string;
    readonly acquiredAt: string;
    readonly quantity: number;
    readonly unitCost: number;
    readonly quantityText: string;
    readonly unitCostText: string;
    /** round(quantity × unitCost) at the shape currency's places, half away from zero,
     *  as text at those places. */
    readonly basisText: string;
}

export interface TransferShape {
    /** Names the case in a test's title. */
    readonly name: string;
    /** The brokerage's currency, which the lots' costs and bases are in. */
    readonly currency: ShapeCurrency;
    /** Its minor units. */
    readonly places: number;
    /** The day the transfer and the reinvestment are posted (yyyy-mm-dd). */
    readonly postedAt: string;
    /** Exact text of the shares the transfer moves: the sum of its lots. */
    readonly shares: string;
    /** The lots the transfer takes, oldest first, each whole. */
    readonly lots: readonly FixtureLot[];
    /** The reinvestment's lot, the same day, open after the transfer's lots. */
    readonly reinvest: FixtureLot;
    /** The basis carried: each lot's basis, rounded, summed. Exact text at `places`. */
    readonly basis: string;
}

// ---- BigInt oracle (independent of lib/decimal) ------------------------------------

/** `text` as units at `scale` decimals; throws if it has more. */
function units(text: string, scale: number): bigint {
    const [whole = '0', fraction = ''] = text.split('.');
    if (fraction.length > scale) throw new Error(`${text} has more than ${scale} places`);
    return BigInt(whole + fraction.padEnd(scale, '0'));
}

/** Units at `scale` as plain text, trailing zeros trimmed unless `keep` places. */
function text(u: bigint, scale: number, keep = 0): string {
    const negative = u < 0n;
    const digits = (negative ? -u : u).toString().padStart(scale + 1, '0');
    let fraction = scale === 0 ? '' : digits.slice(-scale);
    while (fraction.length > keep && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
    const whole = scale === 0 ? digits : digits.slice(0, -scale);
    return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** q × c at `places`, half away from zero, for q and c at QUANTITY_SCALE (q, c ≥ 0). */
function basisOf(q: bigint, c: bigint, places: number): bigint {
    const product = q * c; // scale 24
    const divisor = 10n ** BigInt(2 * QUANTITY_SCALE - places);
    return (product * 2n + divisor) / (divisor * 2n);
}

const DAY_MS = 86_400_000;

function lot(id: string, acquired: Date, q: bigint, c: bigint, places: number): FixtureLot {
    const quantityText = text(q, QUANTITY_SCALE);
    const unitCostText = text(c, QUANTITY_SCALE);
    return {
        lotId: id,
        acquiredAt: acquired.toISOString().replace('.000Z', 'Z'),
        quantity: Number(quantityText),
        unitCost: Number(unitCostText),
        quantityText,
        unitCostText,
        basisText: text(basisOf(q, c, places), places, places),
    };
}

/** `total` split into `count` three-place counts, varied so no two neighbours are equal,
 *  the last taking what is left at the total's own scale. */
function split(name: string, total: string, count: number): bigint[] {
    const scale = QUANTITY_SCALE;
    const totalUnits = units(total, scale);
    const step = 10n ** BigInt(scale - 3); // one thousandth
    const base = totalUnits / BigInt(count) / step;
    const quantities: bigint[] = [];
    let taken = 0n;
    for (let i = 0; i < count - 1; i++) {
        const q = (base + BigInt(((i * 7) % 5) - 2)) * step;
        quantities.push(q);
        taken += q;
    }
    quantities.push(totalUnits - taken);
    if (quantities.some((q) => q <= 0n)) throw new Error(`${name}: a lot came out empty`);
    return quantities;
}

/** A twelve-place step (123456789 units at the quantity scale) a lot apart: every unit cost carries all twelve places. */
const steppedCosts = (price: string) => (i: number) => units(price, QUANTITY_SCALE) + BigInt(i + 1) * 123_456_789n;

/** A shape of the lots `quantities` (units at QUANTITY_SCALE), lot i at `costOf(i)`,
 *  in `currency`, the same day's reinvestment at `reinvestCost`. */
function build(
    name: string, quantities: readonly bigint[], costOf: (i: number) => bigint, reinvestCost: bigint,
    currency: ShapeCurrency,
): TransferShape {
    const places = SHAPE_CURRENCIES[currency];
    const first = Date.UTC(2015, 0, 1);
    const lots = quantities.map((q, i) => lot(`lot-${i + 1}`, new Date(first + i * 7 * DAY_MS), q, costOf(i), places));
    const basis = lots.reduce((s, l) => s + units(l.basisText, places), 0n);
    const postedAt = '2026-05-15';
    return {
        name: currency === 'USD' ? name : `${name}, in ${currency}`,
        currency,
        places,
        postedAt,
        shares: text(quantities.reduce((s, q) => s + q, 0n), QUANTITY_SCALE),
        lots,
        reinvest: lot('lot-reinvest', new Date(`${postedAt}T00:00:00Z`), units('1.234', QUANTITY_SCALE), reinvestCost, places),
        basis: text(basis, places, places),
    };
}

function shape(name: string, total: string, price: string, count: number, currency: ShapeCurrency = 'USD'): TransferShape {
    return build(name, split(name, total, count), steppedCosts(price), units(price, QUANTITY_SCALE), currency);
}

/** A transfer of a position's whole count in `count` lots. */
export function transferShape(position: BoundaryPosition, count: number): TransferShape {
    return shape(`${position.name}, ${count} lot${count === 1 ? '' : 's'}`, position.quantity, position.buyPrice, count);
}

/** The many-lot shape: 99 three-place lots, a large share count whose doubles' sum
 *  comes out a hair under the decimal sum. */
export const PRODUCTION_99: TransferShape = shape('production shape, 99 lots of 45678.913', '45678.913', '30.12', 99);

/**
 * 11 three-place lots whose doubles' sum is exactly their decimal sum, but
 * from which subtracting each lot in turn, as doubles, leaves 2.7e-12: the shape of a
 * transfer that covers its shares exactly yet, walked in doubles with no lot after it,
 * warns "Exceeds the position held on this date by 0 sh".
 */
const EXACT_COVER_COUNTS = [
    '4123.346', '3174.259', '2101.69', '2886.016', '3222.179', '2745.357',
    '2395.009', '4020.798', '3302.374', '2559.796', '3652.342',
] as const;

function exactCover(currency: ShapeCurrency = 'USD'): TransferShape {
    return build('exact cover, 11 lots of 34183.166', EXACT_COVER_COUNTS.map((q) => units(q, QUANTITY_SCALE)),
        steppedCosts('30.12'), units('30.12', QUANTITY_SCALE), currency);
}

export const EXACT_COVER_11: TransferShape = exactCover();

/**
 * Three lots whose bases land on half a minor unit of `currency` and stop there, so a
 * basis rounded half to even (or truncated) is a unit short: an eighth of a share at 20
 * minor units and 2.5 sh at one minor unit are each 2.5 units, rounded to 3; then a
 * three-place count in the thousands at a twelve-place cost.
 */
function midpoint(currency: ShapeCurrency): TransferShape {
    const unit = 10n ** BigInt(QUANTITY_SCALE - SHAPE_CURRENCIES[currency]);
    const costs = [20n * unit, unit, units('30.12', QUANTITY_SCALE) + 123_456_789n];
    return build('midpoint, 3 lots', ['0.125', '2.5', '1234.567'].map((q) => units(q, QUANTITY_SCALE)),
        (i) => costs[i]!, units('30.12', QUANTITY_SCALE), currency);
}

/** The money dimension (engineering standards 5.2.1): the production and exact-cover
 *  shapes in a 0-place and a 3-place currency, and the midpoint shape in all three. */
export const CURRENCY_SHAPES: readonly TransferShape[] = [
    shape('production shape, 99 lots of 45678.913', '45678.913', '30.12', 99, 'JPY'),
    shape('production shape, 99 lots of 45678.913', '45678.913', '30.12', 99, 'KWD'),
    exactCover('JPY'),
    exactCover('KWD'),
    midpoint('USD'),
    midpoint('JPY'),
    midpoint('KWD'),
];

/** Every position at every lot count, the production and exact-cover shapes, then the
 *  currency shapes. */
export const TRANSFER_SHAPES: readonly TransferShape[] = [
    ...POSITIONS.flatMap((p) => LOT_COUNTS.map((n) => transferShape(p, n))),
    PRODUCTION_99,
    EXACT_COVER_11,
    ...CURRENCY_SHAPES,
];

/** True when adding the lots' counts as doubles misses the exact total. */
export function naiveSumIsInexact(s: TransferShape): boolean {
    return String(s.lots.reduce((sum, l) => sum + l.quantity, 0)) !== s.shares;
}

/** True when the shares, less each lot in turn as doubles (the walk before ADR-0119 D14),
 *  leave a remainder above zero: with no lot after them, a shortfall of "0 sh". */
export function naiveWalkLeavesResidue(s: TransferShape): boolean {
    let remaining = Number(s.shares);
    for (const l of s.lots) {
        if (remaining <= 0) break;
        remaining -= Math.min(remaining, l.quantity);
    }
    return remaining > 0;
}

/** The lots alone, as the open-lots read answers them: the shape with no lot after it. */
export function lotsOnly(s: TransferShape) {
    return s.lots.map(({ lotId, acquiredAt, quantity, unitCost }) => ({ lotId, acquiredAt, quantity, unitCost }));
}

/** The lots, then the same day's reinvestment, as the open-lots read answers them. */
export function lotsAndReinvest(s: TransferShape) {
    return [...s.lots, s.reinvest].map(({ lotId, acquiredAt, quantity, unitCost }) => ({ lotId, acquiredAt, quantity, unitCost }));
}

/** The leg shape legsToDraft reads (structurally its InvestmentLegView). */
export interface FixtureLeg {
    accountId: string;
    amount: number;
    securityId: string | null;
    quantity: number | null;
    unitPrice: number | null;
    postingRole: 'security';
    legIndex: number;
}

/**
 * The legs of a transfer of `s`'s lots from `source` to `dest`, as the leg read returns
 * them: per lot, a source posting (zero brokerage cash, holdings −lot) and a destination
 * posting (zero brokerage cash, holdings +lot), each lot's basis on its holdings legs.
 */
export function transferLegs(
    s: TransferShape,
    ids: { source: string; sourceHoldings: string; dest: string; destHoldings: string; security: string },
): FixtureLeg[] {
    const legs: FixtureLeg[] = [];
    const leg = (accountId: string, index: number, l?: FixtureLot, side = 1): FixtureLeg => ({
        accountId,
        amount: l ? side * Number(l.basisText) : 0,
        securityId: l ? ids.security : null,
        quantity: l ? side * l.quantity : null,
        unitPrice: l ? l.unitCost : null,
        postingRole: 'security',
        legIndex: index,
    });
    s.lots.forEach((l, i) => {
        legs.push(leg(ids.source, 2 * i), leg(ids.sourceHoldings, 2 * i, l, -1));
    });
    s.lots.forEach((l, i) => {
        const index = 2 * s.lots.length + 2 * i;
        legs.push(leg(ids.dest, index), leg(ids.destHoldings, index, l, 1));
    });
    return legs;
}
