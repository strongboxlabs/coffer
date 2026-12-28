import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { draftOf, installEditorHarness, mountEditor } from './editorSheetFixtures';

/**
 * The phone editor's marks as the approved design draws them, with the desktop's cues where the
 * device gives no reason to differ: a row that opens a picker sheet shows a down chevron and the
 * search fields carry no magnifier; a caption is in capitals; the Fee pair names its two
 * controls, and the footer's buttons are 16px and medium weight.
 * Every name and figure is synthetic.
 */

installEditorHarness();

const NEW_TITLE = 'New investment transaction';
const sheet = () => screen.getByRole('dialog', { name: NEW_TITLE });
const rowOf = (name: RegExp) => within(sheet()).getByRole('button', { name });
const icon = (el: HTMLElement, name: string) => el.querySelector(`svg.lucide-${name}`);

function open() {
    mountEditor('phone', 'USD', {
        mode: { kind: 'new', initialDraft: draftOf('buy', { securityId: null }), onCreated: vi.fn() },
    });
}

describe('the picker rows', () => {
    it('show the same down chevron, the Security row too and none a magnifier', () => {
        open();

        for (const row of [/^Action/, /^Security/]) {
            expect(icon(rowOf(row), 'chevron-down')).not.toBeNull();
            expect(icon(rowOf(row), 'search')).toBeNull();
            expect(icon(rowOf(row), 'chevron-right')).toBeNull();
        }
    });

    it('end the Fee category row in the same chevron, as it opens a sheet like Category does', () => {
        open();

        expect(icon(rowOf(/^Fee category/), 'chevron-down')).not.toBeNull();
        expect(icon(rowOf(/^Fee category/), 'search')).toBeNull();
    });

    it('draw that chevron identically on every picker row, the Fee category row included', () => {
        open();

        const chevronClass = (row: RegExp) => icon(rowOf(row), 'chevron-down')!.getAttribute('class');
        const reference = chevronClass(/^Action/);
        expect(reference).toContain('text-text-subtle');
        for (const row of [/^Security/, /^Fee category/]) expect(chevronClass(row)).toBe(reference);
    });

    it('print a caption in the desktop\'s capitals and tracking, at 13px', () => {
        open();

        const caption = within(sheet()).getAllByText('Security').find((el) => el.tagName === 'LABEL')!;
        expect(caption).toHaveClass('uppercase', 'tracking-wider', 'font-semibold', 'text-[0.8125rem]');
        expect(caption).not.toHaveClass('normal-case');
    });

    it('keep the caption 16px tall with 6px above the control', () => {
        open();

        const caption = within(sheet()).getAllByText('Security').find((el) => el.tagName === 'LABEL')!;
        expect(caption).toHaveClass('leading-4');
        expect(caption.parentElement).toHaveClass('gap-1.5');
    });
});

describe('a picker sheet\'s search field', () => {
    it.each([
        ['Security', /^Security/],
        ['Tags', /^Tags/],
    ] as const)('carries no magnifier in %s, as the desktop\'s typeaheads carry none', async (name, row) => {
        open();

        await userEvent.click(rowOf(row));
        const picker = await screen.findByRole('dialog', { name });

        expect(icon(within(picker).getByRole('searchbox').parentElement!, 'search')).toBeNull();
    });
});

describe('the Fee pair', () => {
    it('names its category and its amount above each control', () => {
        open();

        const fee = within(sheet()).getByText('Fee (optional)').closest('fieldset')!;
        expect(within(fee).getByText('Fee category')).toBeVisible();
        expect(within(fee).getByText('Fee amount')).toBeVisible();
    });

    it('draws those names as the desktop\'s hint line at 13px: sentence case, subtle, not a capitalised caption', () => {
        open();

        const fee = within(sheet()).getByText('Fee (optional)').closest('fieldset')!;
        for (const name of ['Fee category', 'Fee amount']) {
            const line = within(fee).getByText(name);
            expect(line).toHaveClass('text-text-subtle', 'text-[0.8125rem]', 'leading-4');
            expect(line).not.toHaveClass('uppercase');
        }
    });
});

describe('the footer', () => {
    it('sets its buttons at 16px, at the register\'s medium weight', () => {
        open();

        const cancel = within(sheet()).getByRole('button', { name: 'Cancel' });
        const save = within(sheet()).getByRole('button', { name: 'Save' });
        for (const button of [cancel, save]) {
            expect(button).toHaveClass('text-base', 'font-medium');
            expect(button).not.toHaveClass('font-semibold');
        }
    });
});

describe('the footer\'s reasons', () => {
    const reasons = () => within(sheet()).getByRole('list', { name: 'Why this cannot be saved' });

    it('print as plain text in the error colour, as a field\'s error does, with no icon', () => {
        open();

        const line = within(reasons()).getByText('Security is required.');
        expect(line.tagName).toBe('LI');
        expect(line).toHaveClass('text-state-danger');
        expect(reasons().querySelector('svg')).toBeNull();
    });

    it('keep 10px above a summary line that follows them', () => {
        open();

        expect(within(sheet()).getByText('No security')).toBeVisible();
        expect(reasons()).toHaveClass('mb-2.5');
    });

    it('add no gap of their own above the buttons when nothing follows them', () => {
        mountEditor('phone', 'USD', {
            mode: { kind: 'new', initialDraft: draftOf(null, { securityId: null }), onCreated: vi.fn() },
        });

        expect(within(reasons()).getByText('Pick an action.')).toBeVisible();
        expect(reasons()).not.toHaveClass('mb-2.5');
    });
});

describe('the Action sheet\'s rows', () => {
    it('are 52px rows: a 20px name over a 17px hint, centred, with 6px above and below', async () => {
        open();

        await userEvent.click(rowOf(/^Action/));
        const picker = await screen.findByRole('dialog', { name: 'Action' });
        const buy = within(picker).getAllByRole('button').find((b) => within(b).queryByText('Buy') !== null)!;

        expect(buy).toHaveClass('min-h-fixed-52px', 'items-center', 'py-1.5');
        expect(within(buy).getByText('Buy')).toHaveClass('text-base', 'leading-5');
    });
});

describe('the picker sheets', () => {
    it.each([
        ['Security', /^Security/, 'buy'],
        ['Tags', /^Tags/, 'buy'],
        ['Transfer to / from', /^Transfer to/, 'transfer'],
    ] as const)('seat %s as high as its list, below the editor\'s header', async (name, row, action) => {
        mountEditor('phone', 'USD', {
            mode: { kind: 'new', initialDraft: draftOf(action, { securityId: null }), onCreated: vi.fn() },
        });

        await userEvent.click(rowOf(row));
        const picker = await screen.findByRole('dialog', { name });

        expect(picker).toHaveClass('max-h-sheet-picker', 'h-auto');
        expect(picker).not.toHaveClass('max-h-sheet-tall');
    });
});
