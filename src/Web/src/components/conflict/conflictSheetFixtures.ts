import { expect } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';

/**
 * What a host's version-conflict dialog looks like, for the hosts that draw it in either
 * layout: the phone's sheet, as the register draws its own, or the desktop's centred dialog.
 * Each waits for the dialog the title names and returns it.
 */

/** Cancel, Use current and Keep mine, in the order the dialogs print them. */
const CHOICES = ['Cancel', 'Use current', 'Keep mine'];

/**
 * The phone's sheet: a grab bar over a heading that holds focus (no ring is drawn on open),
 * and the three choices in one row of equal shares at the touch height.
 */
export async function findConflictSheet(title: string): Promise<HTMLElement> {
    const dialog = await screen.findByRole('dialog', { name: title });
    const heading = within(dialog).getByRole('heading', { name: title });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAttribute('tabindex', '-1');
    const bar = dialog.firstElementChild as HTMLElement;
    expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect(bar).toHaveClass('rounded-full', 'w-fixed-40px');
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(CHOICES);
    const row = buttons[0]!.parentElement!;
    expect(row.className).not.toContain('flex-col');
    for (const button of buttons) {
        expect(button.parentElement).toBe(row);
        expect(button).toHaveClass('flex-1', 'h-control-48px');
    }
    return dialog;
}

/** The desktop's centred dialog: no grab bar, a right-aligned footer of small buttons, opening on its first choice. */
export async function findConflictCentred(title: string): Promise<HTMLElement> {
    const dialog = await screen.findByRole('dialog', { name: title });
    expect(dialog.firstElementChild).toHaveClass('flex', 'flex-col', 'gap-4', 'p-5');
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(CHOICES);
    expect(buttons[0]!.parentElement).toHaveClass('justify-end', 'gap-2');
    for (const button of buttons) expect(button).toHaveClass('h-control-36px');
    await waitFor(() => expect(buttons[0]).toHaveFocus());
    return dialog;
}
