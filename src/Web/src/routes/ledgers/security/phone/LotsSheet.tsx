import type { SecurityHolding } from '@/lib/types';

import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { holdingFigures, lossClass } from '../securityFigures';
import { CardFrame, FactList } from './securityPhoneParts';

/**
 * A position's open lots on a phone (ADR-0135): the desktop's lots table, which opens under a
 * brokerage's row, as a sheet of cards, oldest first as the server sends them. A card is one lot
 * with its seven figures in the desktop's order and words: Acquired and Term on the first line,
 * then Shares, Unit cost, Cost, Value and Unrealized, every one in the brokerage's own currency
 * (the lot's figures from `holdingFigures`, so a gain's sign and red are read off the figure as
 * it prints). A phone cannot draw the table's seven columns at once, and a sheet keeps the
 * position's own card in view behind it.
 *
 * The sheet holds no draft, so a press on its backdrop, its Close or Back closes it.
 */
export function LotsSheet({ holding, onClose }: { holding: SecurityHolding; onClose: () => void }) {
    const figures = holdingFigures(holding);
    return (
        <PhoneSheet picker title={`Lots of ${holding.accountName}`} onClose={onClose}>
            <ul className="space-y-2 px-4 py-3">
                {figures.lots.map((lot, i) => (
                    <li key={`${holding.lots[i]!.acquiredOn}-${i}`}>
                        <CardFrame>
                            <div className="mb-1 flex items-baseline justify-between gap-3">
                                <span className="font-mono text-[0.9375rem] font-medium tabular-nums">{lot.acquired}</span>
                                <span className="text-[0.8125rem] text-text-muted">{lot.term}</span>
                            </div>
                            <FactList
                                facts={[
                                    { label: 'Shares', value: lot.shares },
                                    { label: 'Unit cost', value: lot.unitCost },
                                    { label: 'Cost', value: lot.cost },
                                    { label: 'Value', value: lot.value },
                                    { label: 'Unrealized', value: lot.gain.text, loss: lossClass(lot.gain.tone) !== '' },
                                ]}
                            />
                        </CardFrame>
                    </li>
                ))}
            </ul>
        </PhoneSheet>
    );
}
