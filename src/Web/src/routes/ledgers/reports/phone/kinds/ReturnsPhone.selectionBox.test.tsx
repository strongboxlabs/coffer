import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';

import { account } from '../../netWorth/viewTestHarness';
import { GAPPED, LEDGER_SERIES, STEADY, returnsResultOf } from '../../returnsTestFixtures';
import { installKindHarness, renderKind } from './investmentTestKit';
import { ReturnsPhone } from './ReturnsPhone';

installKindHarness();

// The Returns chart's selection line is a bordered 13px box (ADR-0135), not 16px text on a rule.

const BOX = { left: 0, top: 0, width: 600, height: 200, right: 600, bottom: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;

describe('ReturnsPhone selection box', () => {
    it('says the selected period end in a bordered box at 13px', async () => {
        renderKind(ReturnsPhone, 'kind=returns&view=chart', (stub) => {
            stub.on('GET', /\/reports\/returns-series$/, returnsResultOf([LEDGER_SERIES, GAPPED, STEADY]));
        }, { accounts: [account({ id: 'acct-a', name: 'Brokerage A', accountType: 'investment' })] });
        const img = await screen.findByRole('img', { name: /Ledger time-weighted return index/ });
        vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(BOX);
        const svg = img.tagName.toLowerCase() === 'svg' ? img : img.querySelector('svg')!;
        vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(BOX);
        const figure = img.closest('figure')!;
        fireEvent.pointerUp(figure.querySelector('[data-touch-select]')!, { isPrimary: true, pointerType: 'touch', clientX: 560 });

        const line = document.querySelector('p[aria-live="polite"]');
        expect(line).not.toBeNull();
        expect(line).toHaveClass('rounded', 'border', 'border-border', 'p-3', 'text-[0.8125rem]');
        expect(line!.className).not.toContain('text-sm');
        expect(line!.className).not.toContain('border-t');
        const legend = figure.querySelector('[data-returns-legend]')!;
        expect(figure).toContainElement(line as HTMLElement);
        expect(line!.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});
