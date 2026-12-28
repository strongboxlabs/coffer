import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ScheduleControl, type ScheduleView } from './ScheduleControl';

// The on/off box is a native checkbox. `text-accent` sets a text colour, which a native checkbox ignores, so
// the box drew the browser's own blue; `accent-accent` is the property that tints it, as the shared Checkbox
// does. Both forms (the desktop's and the phone's touch form) draw the same box colour.

const schedule: ScheduleView = {
    enabled: true,
    hourLocal: 19,
    minuteLocal: 0,
    timezone: 'UTC',
    nextRunAt: '2026-12-24T19:00:00Z',
    lastSuccessAt: '2026-12-23T19:00:00Z',
};

async function box(touch: boolean): Promise<HTMLElement> {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={qc}>
            <ScheduleControl
                queryKey={['accent-schedule', String(touch)]}
                load={() => Promise.resolve(schedule)}
                save={(body) => Promise.resolve({ ...schedule, ...body })}
                label="Take an automatic snapshot each day"
                note="Synthetic note."
                enabledElsewhere={false}
                touch={touch}
            />
        </QueryClientProvider>,
    );
    await screen.findByText(/Next run:/);
    return screen.getByRole('checkbox');
}

describe('ScheduleControl on/off box colour', () => {
    it.each([true, false])('tints the native box with accent-color, not text colour (touch %s)', async (touch) => {
        const checkbox = await box(touch);
        expect(checkbox).toHaveClass('accent-accent');
        expect(checkbox.className).not.toMatch(/(^| )text-accent( |$)/);
    });
});
