import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Input } from '@/components/ui/Input';

import { KeyValueRow } from './KeyValueRow';
import { PhoneFieldScope } from './PhoneFieldScope';
import { SettingRow } from './SettingRow';
import { SwitchRow } from './SwitchRow';

// The settings rows (ADR-0135): a label over a 48px control, a 44px checkbox row, a fact and its
// value. Every label and value is synthetic.

describe('SettingRow', () => {
    it('names the control it draws inside its label, over it, with the control at 48px under the phone scope', () => {
        render(
            <PhoneFieldScope>
                <SettingRow label="Weekly (weeks)"><Input defaultValue="8" /></SettingRow>
            </PhoneFieldScope>,
        );

        const field = screen.getByLabelText('Weekly (weeks)');
        expect(field).toHaveValue('8');
        expect(field).toHaveClass('h-control-48px', 'text-base');
        expect(field).not.toHaveClass('h-control-40px');
        // The caption is the desktop's word at the note size.
        expect(screen.getByText('Weekly (weeks)')).toHaveClass('text-[0.8125rem]');
    });

    it('ties the label to a control by id when it is given one', () => {
        render(
            <SettingRow label="Monthly (months)" htmlFor="monthly"><input id="monthly" defaultValue="12" /></SettingRow>,
        );

        expect(screen.getByLabelText('Monthly (months)')).toHaveValue('12');
    });

    it('prints the hint and the error under the control at 13px, each only when given', () => {
        const { rerender } = render(
            <SettingRow label="Passphrase" hint="At least 8 characters."><input /></SettingRow>,
        );
        expect(screen.getByText('At least 8 characters.')).toHaveClass('text-[0.8125rem]', 'text-text-subtle');
        expect(screen.queryByText('Passphrases don\'t match.')).toBeNull();

        rerender(
            <SettingRow label="Passphrase" error="Passphrases don't match."><input /></SettingRow>,
        );
        expect(screen.getByText('Passphrases don\'t match.')).toHaveClass('text-[0.8125rem]', 'text-state-danger');
        expect(screen.queryByText('At least 8 characters.')).toBeNull();
    });
});

function Controlled({ onChange, pending, boxAt }: { onChange?: (next: boolean) => void; pending?: boolean; boxAt?: 'start' | 'end' }) {
    const [on, setOn] = useState(false);
    return (
        <SwitchRow
            label="Keep Drive A in sync after each new backup"
            hint="The folder mirrors your local backups."
            checked={on}
            onChange={(event) => { setOn(event.target.checked); onChange?.(event.target.checked); }}
            pending={pending}
            boxAt={boxAt}
        />
    );
}

describe('SwitchRow', () => {
    it('is a 44px row around the large checkbox, named by its label and described by its hint', () => {
        render(<Controlled />);

        const box = screen.getByRole('checkbox', { name: 'Keep Drive A in sync after each new backup' });
        expect(box).toHaveClass('size-icon-lg');
        expect(box.closest('label')).toHaveClass('min-h-control-44px');
        expect(box).toHaveAccessibleDescription('The folder mirrors your local backups.');
        expect(screen.getByText('The folder mirrors your local backups.')).toHaveClass('text-[0.8125rem]');
    });

    it('indents the hint under the label, by the box and the gap, when the box is at the left only', () => {
        const { unmount } = render(<Controlled />);
        expect(screen.getByText('The folder mirrors your local backups.')).toHaveClass('pl-8');
        unmount();

        render(<Controlled boxAt="end" />);
        expect(screen.getByText('The folder mirrors your local backups.')).not.toHaveClass('pl-8');
    });

    it('changes from the label as well as from the box, and says what it is now', async () => {
        const onChange = vi.fn();
        render(<Controlled onChange={onChange} />);
        const user = userEvent.setup();

        await user.click(screen.getByText('Keep Drive A in sync after each new backup'));
        expect(screen.getByRole('checkbox')).toBeChecked();
        await user.click(screen.getByRole('checkbox'));

        expect(onChange.mock.calls).toEqual([[true], [false]]);
    });

    it('draws the box at the left by default and at the right on request', () => {
        const { unmount } = render(<Controlled />);
        const label = screen.getByRole('checkbox').closest('label')!;
        expect(label.firstElementChild).toBe(screen.getByRole('checkbox'));
        unmount();

        render(<Controlled boxAt="end" />);
        const ended = screen.getByRole('checkbox').closest('label')!;
        expect(ended.lastElementChild).toBe(screen.getByRole('checkbox'));
        expect(ended).toHaveClass('justify-between');
    });

    it('refuses a change while a write it started is pending, and keeps its place', async () => {
        const onChange = vi.fn();
        render(<Controlled onChange={onChange} pending />);

        const box = screen.getByRole('checkbox');
        await userEvent.setup().click(box);

        expect(box).toHaveAttribute('aria-disabled', 'true');
        expect(onChange).not.toHaveBeenCalled();
    });
});

describe('KeyValueRow', () => {
    it('draws the label and the value as a description list, the value at the right', () => {
        render(<KeyValueRow label="Key id">kek-2</KeyValueRow>);

        const label = screen.getByText('Key id');
        const value = screen.getByText('kek-2');
        expect(label.tagName).toBe('DT');
        expect(value.tagName).toBe('DD');
        expect(value).toHaveClass('text-right');
        expect(value).not.toHaveClass('font-mono');
    });

    it('draws a mono value that breaks anywhere, and a plain one that wraps at words', () => {
        render(
            <>
                <KeyValueRow label="Fingerprint" mono>0123456789abcdef0123456789abcdef0123456789abcdef</KeyValueRow>
                <KeyValueRow label="UI">0.0.0 plus a version string long enough to wrap between its parts</KeyValueRow>
            </>,
        );

        const mono = screen.getByText('0123456789abcdef0123456789abcdef0123456789abcdef');
        expect(mono).toHaveClass('font-mono', 'break-all', 'min-w-0');
        const plain = screen.getByText(/^0\.0\.0 plus/);
        expect(plain).toHaveClass('break-words', 'min-w-0');
        expect(plain).not.toHaveClass('break-all');
    });

    it('puts a stacked value on its own line, left-aligned', () => {
        render(<KeyValueRow label="Fingerprint" mono stacked>abcdef</KeyValueRow>);

        const value = screen.getByText('abcdef');
        expect(value).toHaveClass('text-left');
        expect(value.parentElement).toHaveClass('flex-col');
    });
});
