import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ScheduleControl, type ScheduleSaveBody, type ScheduleView } from './ScheduleControl';

// The touch form of the daily schedule control (the phone Reminders page's auto-post card,
// ADR-0134 D2 (amendments)): a 48 px time field and the notes at 13 px. The desktop form is the
// default and stays as it was; both write the same body.

const NOTE_DESKTOP = 'text-[0.6875rem]';
const NOTE_TOUCH = 'text-[0.8125rem]';

const schedule: ScheduleView = {
    enabled: true,
    hourLocal: 19,
    minuteLocal: 0,
    timezone: 'UTC',
    nextRunAt: '2026-12-24T19:00:00Z',
    lastSuccessAt: '2026-12-23T19:00:00Z',
};

function renderControl(opts: {
    touch?: boolean;
    enabledElsewhere?: boolean;
    save?: (body: ScheduleSaveBody) => Promise<ScheduleView>;
    view?: ScheduleView;
}) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const saved: ScheduleSaveBody[] = [];
    const view = opts.view ?? schedule;
    const { container } = render(
        <QueryClientProvider client={qc}>
            <ScheduleControl
                queryKey={['touch-schedule']}
                load={() => Promise.resolve(view)}
                save={opts.save ?? ((body) => { saved.push(body); return Promise.resolve({ ...view, ...body }); })}
                label="Due reminders post automatically each day"
                note="only reminders that set their own Auto-post option"
                enabledElsewhere={opts.enabledElsewhere ?? true}
                touch={opts.touch}
            />
        </QueryClientProvider>,
    );
    return { saved, container };
}

/** The time field, once the schedule has loaded: its Next run line is what a loaded control draws and the pending frame does not. */
async function timeField() {
    await screen.findByText(/Next run:/);
    return screen.getByLabelText('Daily run time');
}

describe('ScheduleControl touch form', () => {
    it('draws the time field 48 px tall and every note at 13 px', async () => {
        renderControl({ touch: true });
        const time = await timeField();
        expect(time.className).toContain('h-control-48px');

        const note = screen.getByText(/only reminders that set their own Auto-post option/);
        const next = screen.getByText(/Next run:/);
        const last = screen.getByText(/Last succeeded/);
        for (const el of [note, next, last]) {
            expect(el.className).toContain(NOTE_TOUCH);
            expect(el.className).not.toContain(NOTE_DESKTOP);
        }
    });

    it('sets the touch card sizes: a 15 px semibold title, tighter gaps, 13 px notes on a 1.35 leading, a 16 px time field padding', async () => {
        const { container } = renderControl({ touch: true });
        const time = await timeField();

        const title = screen.getByText('Due reminders post automatically each day');
        expect(title.className).toContain('text-[0.9375rem]');
        expect(title.className).toContain('font-semibold');
        expect(title.className).not.toContain('text-base');

        expect((container.firstElementChild as HTMLElement).className).toContain('space-y-1.5');
        expect((container.firstElementChild as HTMLElement).className).not.toContain('space-y-2');
        expect(time.className).toContain('px-4');

        for (const el of [screen.getByText(/Next run:/), screen.getByText(/Last succeeded/)]) {
            expect(el.className).toContain('leading-[1.35]');
        }
    });

    it('leaves the desktop form as it was by default', async () => {
        const { container } = renderControl({});
        const time = await timeField();
        expect(time.className).not.toContain('h-control-48px');

        const note = screen.getByText(/only reminders that set their own Auto-post option/);
        const next = screen.getByText(/Next run:/);
        const last = screen.getByText(/Last succeeded/);
        for (const el of [note, next, last]) {
            expect(el.className).toContain(NOTE_DESKTOP);
            expect(el.className).not.toContain(NOTE_TOUCH);
        }
        // The desktop keeps the indent under its label.
        expect(next.className).toContain('pl-6');
        // ... and its title size, rhythm and note leading.
        expect(screen.getByText('Due reminders post automatically each day').className).toContain('text-sm font-medium');
        expect((container.firstElementChild as HTMLElement).className).toContain('space-y-2');
        expect(next.className).not.toContain('leading-[1.35]');
        expect(time.className).not.toContain('px-4');
    });

    it('sets the card flush left when there is no switch to indent under', async () => {
        renderControl({ touch: true, enabledElsewhere: true });
        await timeField();
        expect(screen.getByText(/Next run:/).className).not.toContain('pl-6');
    });

    it('keeps the indent under the switch when it has one, as wide as the large box and its gap', async () => {
        renderControl({ touch: true, enabledElsewhere: false });
        await timeField();
        expect(screen.getByText(/Next run:/).className).toContain('pl-icon-lg');
    });

    // The on/off switch is a touch target (ADR-0132): a bare 16 px box in a label with no minimum height
    // drew a 16-20 px target on the phone's Snapshots, Quotes and Backups sections.
    describe('the on/off switch', () => {
        async function switchAndLabel(touch: boolean) {
            renderControl({ touch, enabledElsewhere: false });
            await timeField();
            const box = screen.getByRole('checkbox');
            return { box, label: box.closest('label') as HTMLElement };
        }

        it('is a 44 px row with the large box and the phone text size on the touch form', async () => {
            const { box, label } = await switchAndLabel(true);
            expect(label.className).toContain('min-h-control-44px');
            expect(label.className).toContain('text-base');
            expect(label.className).not.toContain('text-sm');
            expect(box.className).toContain('size-icon-lg');
            expect(box.className).not.toContain('size-icon-md');
        });

        // A label that wraps onto two lines (a phone's width) squeezed the flex item's box to 14 px.
        it.each([true, false])('keeps its box size when a long label wraps (touch %s)', async (touch) => {
            const { box } = await switchAndLabel(touch);
            expect(box).toHaveClass('shrink-0');
        });

        it('is unchanged on the desktop form', async () => {
            const { box, label } = await switchAndLabel(false);
            expect(label.className).toBe('flex items-center gap-2 text-sm font-medium');
            expect(box.className).toContain('size-icon-md');
            expect(box.className).not.toContain('size-icon-lg');
        });
    });

    it('sizes a health line like the other notes', async () => {
        renderControl({
            touch: true,
            view: { ...schedule, consecutiveFailures: 2, lastError: 'a request timed out' },
        });
        const health = await screen.findByText(/2 failed runs in a row/);
        expect(health.className).toContain(NOTE_TOUCH);
        expect(health.className).not.toContain(NOTE_DESKTOP);
    });

    it.each([true, false])('writes the same body as the desktop form, on change and with no Save (enabledElsewhere %s)', async (enabledElsewhere) => {
        const desktop = renderControl({ enabledElsewhere });
        fireEvent.change(await timeField(), { target: { value: '07:30' } });
        await waitFor(() => expect(desktop.saved).toHaveLength(1));
        cleanup();

        const touch = renderControl({ touch: true, enabledElsewhere });
        fireEvent.change(await timeField(), { target: { value: '07:30' } });
        await waitFor(() => expect(touch.saved).toHaveLength(1));
        expect(screen.queryByRole('button', { name: /save/i })).toBeNull();

        expect(touch.saved[0]).toEqual(desktop.saved[0]);
        expect(touch.saved[0]).toEqual({
            enabled: true,
            hourLocal: 7,
            minuteLocal: 30,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
    });

    it('still says so when the write fails', async () => {
        renderControl({ touch: true, save: () => Promise.reject(new Error('')) });
        fireEvent.change(await timeField(), { target: { value: '07:30' } });
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Could not update the schedule.');
        expect(alert.className).toContain('text-state-danger');
    });
});
