// Exact decimal arithmetic for share quantities, unit costs and money (ADR-0119 D14).
//
// A JavaScript number is a binary double: 0.1 + 0.2 comes out a hair above 0.3, and a sum
// of 99 three-place quantities lands a hair off the figure the database holds. Compared or
// shown as it comes out, that hair turns an exact cover into a shortfall of "0 sh" and a
// share count into a long tail of nines. So arithmetic on a quantity, a unit cost or an
// amount runs here, on scaled integers (a BigInt of units and a count of decimal places),
// as the server's `decimal` does, and a figure becomes a number again only at the end.
//
// The figures arrive as JSON numbers. A double carries any decimal of up to 15
// significant digits exactly in its shortest round-trip text (the text `String(n)` gives),
// which is what `fromNumber` reads, so every figure of up to 15 significant digits is the
// decimal the server sent. A quantity of more digits than that (the column holds 25) has
// already lost its last digits in the JSON parse, before any code here sees it.
//
// Rounding is half away from zero, as the server's `CurrencyMinorUnits.RoundAwayFromZero`
// and Postgres `ROUND` do (ADR-0114 D15).

/** A decimal value: `units` / 10^`scale`. `scale` is never negative. */
export interface Decimal {
    readonly units: bigint;
    readonly scale: number;
}

const PLAIN = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

const TEN = 10n;

function pow10(n: number): bigint {
    return TEN ** BigInt(n);
}

/** Zero at scale 0. */
export const ZERO: Decimal = { units: 0n, scale: 0 };

/**
 * A decimal from its text: plain digits with an optional sign, point and exponent.
 * Throws on anything else, so a figure is never silently zero.
 */
export function fromString(text: string): Decimal {
    const match = PLAIN.exec(text.trim());
    if (match === null || (match[2] === '' && (match[3] ?? '') === '')) {
        throw new RangeError(`Not a decimal: ${text}`);
    }
    const [, sign = '', whole = '', fraction = '', exponentText] = match;
    const exponent = exponentText === undefined ? 0 : Number(exponentText);
    let digits = (whole + fraction).replace(/^0+(?=\d)/, '') || '0';
    let scale = fraction.length - exponent;
    if (scale < 0) {
        digits += '0'.repeat(-scale);
        scale = 0;
    }
    const units = BigInt(digits);
    return { units: sign === '-' ? -units : units, scale };
}

/**
 * A number as the decimal its shortest round-trip text names: 0.1 is one tenth, not the
 * double nearest it. Throws on NaN and the infinities.
 */
export function fromNumber(n: number): Decimal {
    if (!Number.isFinite(n)) throw new RangeError(`Not a finite number: ${n}`);
    return fromString(String(n));
}

/** A decimal from a number or its text. */
export function dec(value: number | string | Decimal): Decimal {
    if (typeof value === 'number') return fromNumber(value);
    if (typeof value === 'string') return fromString(value);
    return value;
}

function atScale(d: Decimal, scale: number): bigint {
    return d.units * pow10(scale - d.scale);
}

export function add(a: Decimal, b: Decimal): Decimal {
    const scale = Math.max(a.scale, b.scale);
    return { units: atScale(a, scale) + atScale(b, scale), scale };
}

export function sub(a: Decimal, b: Decimal): Decimal {
    return add(a, neg(b));
}

/** The exact product: its scale is the sum of the operands' scales, as a `decimal`'s is. */
export function mul(a: Decimal, b: Decimal): Decimal {
    return { units: a.units * b.units, scale: a.scale + b.scale };
}

export function neg(a: Decimal): Decimal {
    return { units: -a.units, scale: a.scale };
}

export function abs(a: Decimal): Decimal {
    return a.units < 0n ? neg(a) : a;
}

/** -1, 0 or 1. */
export function compare(a: Decimal, b: Decimal): -1 | 0 | 1 {
    const scale = Math.max(a.scale, b.scale);
    const x = atScale(a, scale);
    const y = atScale(b, scale);
    return x < y ? -1 : x > y ? 1 : 0;
}

export function isZero(a: Decimal): boolean {
    return a.units === 0n;
}

/** -1, 0 or 1. */
export function sign(a: Decimal): -1 | 0 | 1 {
    return a.units < 0n ? -1 : a.units > 0n ? 1 : 0;
}

export function min(a: Decimal, b: Decimal): Decimal {
    return compare(a, b) <= 0 ? a : b;
}

export function max(a: Decimal, b: Decimal): Decimal {
    return compare(a, b) >= 0 ? a : b;
}

/** The exact sum of every value. */
export function sum(values: Iterable<Decimal>): Decimal {
    let total = ZERO;
    for (const v of values) total = add(total, v);
    return total;
}

/** `n` / `d` rounded half away from zero to a whole number, for `d` positive. */
function divRoundAway(n: bigint, d: bigint): bigint {
    const negative = n < 0n;
    const magnitude = negative ? -n : n;
    const q = (magnitude * 2n + d) / (d * 2n);
    return negative ? -q : q;
}

/**
 * `a` at `places` decimals, rounded half away from zero. A value already at `places` or
 * fewer is returned at its own scale, unchanged.
 */
export function roundAwayFromZero(a: Decimal, places: number): Decimal {
    if (a.scale <= places) return a;
    return { units: divRoundAway(a.units, pow10(a.scale - places)), scale: places };
}

/** `a` / `b` at `places` decimals, rounded half away from zero. Throws on a zero `b`. */
export function divide(a: Decimal, b: Decimal, places: number): Decimal {
    if (b.units === 0n) throw new RangeError('Division by zero');
    // a / b = (a.units / 10^a.scale) / (b.units / 10^b.scale); scaled to `places`:
    // a.units * 10^(places + b.scale) / (b.units * 10^a.scale).
    let n = a.units * pow10(places + b.scale);
    let d = b.units * pow10(a.scale);
    if (d < 0n) {
        n = -n;
        d = -d;
    }
    return { units: divRoundAway(n, d), scale: places };
}

/** `a` with every trailing zero of its fraction dropped. */
export function trim(a: Decimal): Decimal {
    let { units, scale } = a;
    while (scale > 0 && units % TEN === 0n) {
        units /= TEN;
        scale -= 1;
    }
    return { units, scale };
}

/** The number of decimals `a` needs: its scale with trailing zeros trimmed. */
export function placesOf(a: Decimal): number {
    return trim(a).scale;
}

/**
 * Plain text: an optional minus, digits, and a point only when a fraction remains, with
 * trailing zeros trimmed unless `places` asks for at least that many. No grouping, no
 * exponent. A zero is never signed.
 */
export function toPlainString(a: Decimal, places?: number): string {
    const t = trim(a);
    const shown = places === undefined ? t : padTo(t, Math.max(t.scale, places));
    const negative = shown.units < 0n;
    const digits = (negative ? -shown.units : shown.units).toString().padStart(shown.scale + 1, '0');
    const body = shown.scale === 0
        ? digits
        : `${digits.slice(0, -shown.scale)}.${digits.slice(-shown.scale)}`;
    return negative ? `-${body}` : body;
}

function padTo(a: Decimal, scale: number): Decimal {
    return { units: atScale(a, scale), scale };
}

/**
 * The nearest number to `a`: the double whose shortest text is `a`'s own for any value of
 * up to 15 significant digits, so it is what a JSON body carries to the server exactly.
 */
export function toNumber(a: Decimal): number {
    const n = Number(toPlainString(a));
    return n === 0 ? 0 : n;
}
