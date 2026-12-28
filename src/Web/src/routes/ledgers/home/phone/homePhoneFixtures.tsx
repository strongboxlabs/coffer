import { screen } from '@testing-library/react';

import type { BalanceForecastAccount } from '@/lib/types';

// Small builders the phone Overview tests share. Every name and figure is invented.

export { emptyReport } from '../homeTestFixtures';

/** One account's projection: a flat 100 for five days, today through the 16th. */
export function forecastOf(accountId: string, name: string): BalanceForecastAccount {
    return {
        accountId, name, currencyCode: 'USD', today: 100,
        lowest: { amount: 100, date: '2026-03-12', estimated: false },
        points: ['12', '13', '14', '15', '16'].map((d) => ({ date: `2026-03-${d}`, balance: 100 })),
    };
}

/** The widget panel whose title starts with the pattern, once it has drawn. */
export async function panelOf(title: RegExp): Promise<HTMLElement> {
    const heading = await screen.findByRole('heading', { level: 2, name: title });
    const panel = heading.closest('[id^="home-widget-"]');
    if (!(panel instanceof HTMLElement)) throw new Error(`No widget panel holds the heading ${String(title)}`);
    return panel;
}
