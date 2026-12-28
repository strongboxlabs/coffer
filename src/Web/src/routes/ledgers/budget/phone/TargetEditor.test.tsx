import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { row, stored } from './budgetPhoneTestKit';
import { NEGATIVE_TARGET_WORDS, TargetEditor } from './TargetEditor';

// The phone's target editor on its own: when Save is on, what the hint says, and what each button
// sends. Every name and figure is synthetic.

const USUAL = 'Usually 100.00 a month.';

function mount(over: Partial<Parameters<typeof TargetEditor>[0]> = {}) {
    const onSave = vi.fn();
    const onClear = vi.fn();
    render(
        <TargetEditor
            row={stored('cat-a', 'Category A', 300, 3)}
            currency="USD"
            usualWords={USUAL}
            notice={null}
            pending={false}
            onSave={onSave}
            onClear={onClear}
            {...over}
        />,
    );
    return { onSave, onClear, user: userEvent.setup() };
}

const field = () => screen.getByRole('spinbutton', { name: 'Target for Category A' });
const save = () => screen.getByRole('button', { name: 'Save target' });

describe('the two buttons', () => {
    it('are stacked 8px apart, Save target over Clear target', () => {
        mount();

        const stack = save().parentElement!;
        expect(stack).toHaveClass('space-y-2');
        expect(stack).not.toHaveClass('space-y-3');
        expect([...stack.children]).toEqual([save(), screen.getByRole('button', { name: 'Clear target' })]);
    });
});

describe('the block', () => {
    it('draws the caption, field and basis line 6px apart, and closes on the sheet\'s hairline', () => {
        mount();

        const block = field().closest('div.flex-col') as HTMLElement;
        expect(block).toHaveClass('gap-1.5', 'border-b', 'border-border/50', 'py-3');
        expect(block).not.toHaveClass('space-y-2');
        // The buttons take 8px more above them than the 6px between the lines, as drawn.
        expect(save().parentElement).toHaveClass('pt-2');
    });
});

describe('Save target', () => {
    it('is off for a figure equal to the stored one', () => {
        mount();

        expect(field()).toHaveValue(300);
        expect(save()).toBeDisabled();
    });

    it('is on for a new figure, and sends it with the version the editor opened on', async () => {
        const { user, onSave } = mount();

        await user.clear(field());
        await user.type(field(), '350');
        expect(save()).toBeEnabled();
        await user.click(save());

        expect(onSave).toHaveBeenCalledWith(350, 3);
    });

    it('is off for an empty field, which is Clear target\'s job', async () => {
        const { user } = mount();

        await user.clear(field());

        expect(save()).toBeDisabled();
    });

    it('is off for a negative figure and says why in the danger colour', async () => {
        const { user } = mount();

        await user.clear(field());
        await user.type(field(), '-5');

        expect(save()).toBeDisabled();
        const hint = screen.getByText(NEGATIVE_TARGET_WORDS);
        expect(hint.className).toContain('text-state-danger');
        expect(field()).toHaveAttribute('aria-describedby', hint.id);
    });

    it('allows zero, which means spending nothing', async () => {
        const { user, onSave } = mount();

        await user.clear(field());
        await user.type(field(), '0');
        expect(save()).toBeEnabled();
        await user.click(save());

        expect(onSave).toHaveBeenCalledWith(0, 3);
    });

    it('is on for an unset row once a figure is typed, at version 0', async () => {
        const { user, onSave } = mount({ row: row('cat-a', 'Category A') });
        expect(field()).toHaveValue(null);
        expect(save()).toBeDisabled();

        await user.type(field(), '120');
        await user.click(save());

        expect(onSave).toHaveBeenCalledWith(120, 0);
    });

    it('is off for text that is not a number, the way an empty field is', async () => {
        const { user } = mount({ row: row('cat-a', 'Category A') });

        await user.type(field(), 'e');

        expect(save()).toBeDisabled();
    });
});

describe('Clear target', () => {
    it('is drawn only where a target is stored, and sends the opened version', async () => {
        const { user, onClear } = mount();

        await user.click(screen.getByRole('button', { name: 'Clear target' }));

        expect(onClear).toHaveBeenCalledWith(3);
    });

    it('is not drawn for a row with no target', () => {
        mount({ row: row('cat-a', 'Category A') });

        expect(save()).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Clear target' })).toBeNull();
    });
});

describe('the hint', () => {
    it('says a stored target is the person\'s own, with the way back', () => {
        mount();

        expect(screen.getByText('Your target. Clear it to go back to the usual.')).toBeInTheDocument();
    });

    it('prints the usual words under a field that holds no target', () => {
        mount({ row: row('cat-a', 'Category A') });

        expect(screen.getByText(USUAL)).toBeInTheDocument();
    });
});

describe('a write in flight', () => {
    it('refuses a press on both buttons without changing their words', () => {
        mount({ pending: true });

        expect(screen.getByRole('button', { name: 'Save target' })).toHaveAttribute('aria-busy', 'true');
        expect(screen.getByRole('button', { name: 'Clear target' })).toHaveAttribute('aria-busy', 'true');
    });
});

describe('a refusal', () => {
    it('prints the line it left, as an alert under the buttons', () => {
        mount({ notice: 'This target was changed by someone else.' });

        expect(screen.getByRole('alert')).toHaveTextContent('This target was changed by someone else.');
    });
});
