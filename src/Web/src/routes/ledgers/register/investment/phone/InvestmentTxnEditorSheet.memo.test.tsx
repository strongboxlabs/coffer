import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as fitModule from '@/lib/fitTextareaHeight';

import {
    HEADER_ID, PATCH, draftOf, editorConflictFixture, installEditorHarness, mountEditor, stubbed,
} from './editorSheetFixtures';

/**
 * The phone sheet's Memo keeps the line breaks it was stored with (ADR-0134 F1): a
 * single-line text input drops them from a stored value, so the next keystroke saved the memo
 * with the break gone. Mocked at `fetch`; every name and figure is synthetic.
 */

installEditorHarness();

const STORED = 'a\nb';

async function openWithStoredMemo() {
    mountEditor('phone', 'USD', {
        mode: {
            kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved: vi.fn(),
            initialDraft: draftOf('buy', { shares: 10, price: 180, amount: 1800, memo: STORED }),
        },
    });
    // The security the draft names is on screen once the list has loaded.
    await waitFor(() => {
        const shown = document.body.textContent?.includes('FNDA')
            || Array.from(document.querySelectorAll('input')).some((i) => i.value.includes('FNDA'));
        expect(shown).toBe(true);
    });
    return screen.getByLabelText('Memo') as HTMLTextAreaElement;
}

describe('the phone editor sheet\'s Memo', () => {
    it('is a textarea', async () => {
        const memo = await openWithStoredMemo();
        expect(memo.tagName).toBe('TEXTAREA');
    });

    // The same ring as the desktop investment memo and the bank editor's (jsdom draws no outline).
    it('takes the app\'s focus ring, not the browser\'s outline', async () => {
        const memo = await openWithStoredMemo();
        expect(memo).toHaveClass('focus-visible:outline-none', 'focus-visible:ring-2', 'focus-visible:ring-accent');
    });

    // The fit itself is lib/fitTextareaHeight's test (jsdom draws no box); this pins that the
    // memo is fitted by it, on mount and again on a width change.
    it('is fitted by the shared measurement, to four lines of text', async () => {
        const fit = vi.spyOn(fitModule, 'fitTextareaHeight');
        const refit = vi.spyOn(fitModule, 'refitOnWidthChange');
        const memo = await openWithStoredMemo();

        expect(fit).toHaveBeenCalledWith(memo, 118);
        expect(refit).toHaveBeenCalledWith(memo, 118);
    });

    it('keeps a stored line break when a character is typed after it, and saves it', async () => {
        const memo = await openWithStoredMemo();
        expect(memo.value).toBe(STORED);

        await userEvent.type(memo, 'c');
        expect(memo.value).toBe('a\nbc');

        const save = screen.getByRole('button', { name: 'Save' });
        await waitFor(() => expect(save).toBeEnabled());
        fireEvent.click(save);
        await waitFor(() => expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(1));
        expect(stubbed().callsTo('PATCH', PATCH)[0]!.body).toMatchObject({ memo: 'a\nbc' });
    });

    it('Return presses Save and types no line break', async () => {
        const memo = await openWithStoredMemo();

        await userEvent.type(memo, 'c{Enter}');

        await waitFor(() => expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(1));
        expect(stubbed().callsTo('PATCH', PATCH)[0]!.body).toMatchObject({ memo: 'a\nbc' });
        expect(memo.value).toBe('a\nbc');
    });
});
