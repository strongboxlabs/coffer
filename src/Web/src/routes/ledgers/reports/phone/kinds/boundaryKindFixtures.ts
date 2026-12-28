import { POSITIONS, SHAPE_CURRENCIES, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';

/**
 * The investment tables' figures over the boundary matrix (engineering standards 5.2.1): each position of
 * `POSITIONS` priced off its cost in doubles, as the server's JSON carries them, so the totals are the
 * inexact sums a naive formatter would print wrongly; beside the production shapes the matrix does not
 * reach (a count with four places, a count in the hundred thousands). Every figure is synthetic.
 */

export interface HoldingFigures {
    name: string;
    quantity: number;
    price: number;
    value: number;
    cost: number;
    gain: number;
    gainPercent: number;
}

/** A position priced a tenth over its cost and a little more, so no figure divides evenly. */
export function figuresOf(position: BoundaryPosition): HoldingFigures {
    const quantity = Number(position.quantity);
    const unitCost = Number(position.buyPrice);
    const price = unitCost * 1.1 + 0.0123;
    const cost = quantity * unitCost;
    const value = quantity * price;
    const gain = value - cost;
    return { name: position.name, quantity, price, value, cost, gain, gainPercent: (gain / cost) * 100 };
}

/** The same position at a loss: priced a tenth under its cost. */
export function lossOf(position: BoundaryPosition): HoldingFigures {
    const quantity = Number(position.quantity);
    const unitCost = Number(position.buyPrice);
    const price = unitCost * 0.9 - 0.0123;
    const cost = quantity * unitCost;
    const value = quantity * price;
    const gain = value - cost;
    return { name: position.name, quantity, price, value, cost, gain, gainPercent: (gain / cost) * 100 };
}

/** Shapes beyond the matrix: four-place shares at a small price, and a large count at a large price. */
export const PRODUCTION_HOLDINGS: readonly BoundaryPosition[] = [
    { name: 'four-place shares', quantity: '12.3456', buyPrice: '45.67' },
    { name: 'large count', quantity: '45678.913', buyPrice: '30.12' },
];

export const MATRIX: readonly { position: BoundaryPosition; code: ShapeCurrency }[] =
    [...POSITIONS, ...PRODUCTION_HOLDINGS].flatMap((position) =>
        (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((code) => ({ position, code })));
