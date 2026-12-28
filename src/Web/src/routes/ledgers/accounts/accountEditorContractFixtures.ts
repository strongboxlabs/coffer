import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';

// The money texts the account editor's write contract runs over, shared by every drawing of the
// editor (the desktop dialog, the phone sheet) so each holds the same request bodies. The
// positions are the web twin of standards 5.2.1 `Boundary.Positions`; the expected figures are
// worked out on BigInt here, independently of lib/money, so a test asserts against them and not
// against the rounding it is testing. Every name and figure is synthetic.

/** One typed figure and what the editor sends for it in a currency. */
export interface MoneyCase {
    readonly name: string;
    readonly currency: ShapeCurrency;
    /** What the person typed. */
    readonly typed: string;
    /** What the request carries: the typed text at the currency's places, half away from zero. */
    readonly sent: number;
}

/** `typed` rounded to `places` decimals, half away from zero, from the decimal text. */
export function roundedAt(typed: string, places: number): number {
    const negative = typed.startsWith('-');
    const [whole = '0', fraction = ''] = (negative ? typed.slice(1) : typed).split('.');
    const scale = Math.max(fraction.length, places);
    const units = BigInt(whole + fraction.padEnd(scale, '0'));
    const divisor = 10n ** BigInt(scale - places);
    const kept = (units * 2n + divisor) / (divisor * 2n);
    const digits = kept.toString().padStart(places + 1, '0');
    const text = places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
    return kept === 0n ? 0 : Number(negative ? `-${text}` : text);
}

/** quantity x unit cost as exact text (both at most 6 and 2 places), for a basis-sized figure. */
function productText(quantity: string, price: string): string {
    const [qw = '0', qf = ''] = quantity.split('.');
    const [pw = '0', pf = ''] = price.split('.');
    const product = BigInt(qw + qf) * BigInt(pw + pf);
    const scale = qf.length + pf.length;
    const digits = product.toString().padStart(scale + 1, '0');
    return scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/** The production shapes: ties on a minor unit, a float sum's tail, a negative tie. */
const PRODUCTION: ReadonlyArray<readonly [string, ShapeCurrency, string]> = [
    ['12.345 USD rounds up to 12.35', 'USD', '12.345'],
    ['1.005 USD rounds up to 1.01', 'USD', '1.005'],
    ['2.675 USD rounds up to 2.68', 'USD', '2.675'],
    ['1234.5 JPY rounds up to 1235', 'JPY', '1234.5'],
    ['1.2345 KWD rounds up to 1.235', 'KWD', '1.2345'],
    ['an inexact float sum 0.1 + 0.2 in USD', 'USD', String(0.1 + 0.2)],
    ['an inexact float sum 0.1 + 0.2 in KWD', 'KWD', String(0.1 + 0.2)],
    ['a negative tie -12.345 USD rounds away from zero', 'USD', '-12.345'],
];

/** The matrix: each position's count, unit cost and basis in JPY, USD and KWD, plus the
 *  production shapes. */
export const MONEY_CASES: readonly MoneyCase[] = [
    ...POSITIONS.flatMap((position) =>
        (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).flatMap((currency) => [
            { name: `${position.name} count`, text: position.quantity },
            { name: `${position.name} unit cost`, text: position.buyPrice },
            { name: `${position.name} basis`, text: productText(position.quantity, position.buyPrice) },
        ].map(({ name, text }): MoneyCase => ({
            name: `${name} in ${currency}`,
            currency,
            typed: text,
            sent: roundedAt(text, SHAPE_CURRENCIES[currency]),
        })))),
    ...PRODUCTION.map(([name, currency, typed]): MoneyCase => ({
        name, currency, typed, sent: roundedAt(typed, SHAPE_CURRENCIES[currency]),
    })),
];
