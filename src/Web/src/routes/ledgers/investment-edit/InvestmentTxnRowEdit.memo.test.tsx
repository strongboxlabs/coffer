import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as fitModule from '@/lib/fitTextareaHeight';

import {
    HEADER_ID, PATCH, draftOf, editorConflictFixture, installEditorHarness, mountEditor, stubbed,
} from '../register/investment/phone/editorSheetFixtures';

/**
 * The desktop investment editor's Memo keeps the line breaks it was stored with (ADR-0134 F1, the
 * sibling of the phone's): a single-line text input drops them from a stored value, so the
 * next keystroke saved the memo with the break gone. Enter saves; Shift+Enter is the line
 * break, as in the bank editor. Mocked at `fetch`; every name and figure is synthetic.
 */

installEditorHarness();

const STORED = 'a\nb';

async function openWithStoredMemo() {
    mountEditor('desktop', 'USD', {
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

describe('the desktop investment editor\'s Memo', () => {
    it('is a textarea', async () => {
        const memo = await openWithStoredMemo();
        expect(memo.tagName).toBe('TEXTAREA');
    });

    // A textarea draws the browser's default focus outline unless it is given the app's ring, as the
    // bank editor's memo and the phone's are (jsdom draws no outline: the classes are the test).
    it('takes the app\'s focus ring, not the browser\'s outline', async () => {
        const memo = await openWithStoredMemo();
        expect(memo).toHaveClass('focus-visible:outline-none', 'focus-visible:ring-2', 'focus-visible:ring-accent');
    });

    // The fit itself is lib/fitTextareaHeight's test (jsdom draws no box); this pins that the
    // memo is fitted by it, on mount and again on a width change.
    it('is fitted by the shared measurement, to about four lines', async () => {
        const fit = vi.spyOn(fitModule, 'fitTextareaHeight');
        const refit = vi.spyOn(fitModule, 'refitOnWidthChange');
        const memo = await openWithStoredMemo();

        expect(fit).toHaveBeenCalledWith(memo, 96);
        expect(refit).toHaveBeenCalledWith(memo, 96);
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

    it('Enter saves and types no line break; Shift+Enter types one', async () => {
        const memo = await openWithStoredMemo();

        await userEvent.type(memo, 'c{Shift>}{Enter}{/Shift}d');
        expect(memo.value).toBe('a\nbc\nd');
        // The anchor above is settled: Enter now saves.
        await userEvent.type(memo, '{Enter}');

        await waitFor(() => expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(1));
        expect(stubbed().callsTo('PATCH', PATCH)[0]!.body).toMatchObject({ memo: 'a\nbc\nd' });
        expect(memo.value).toBe('a\nbc\nd');
    });
});
