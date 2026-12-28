import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import type { ReminderDetail } from '@/lib/types';

import {
    CUSTOM_SCHEDULE_WARNING, EDITOR_LOAD_FAILED, END_BEFORE_START, NO_SOURCE_ACCOUNT, START_DATE_REQUIRED,
} from '../useReminderEditor';
import {
    CREATE_BANK, CREATE_INVESTMENT, SAVINGS_EUR, SERIES, bankSeries,
    installReminderEditorHarness, mountEditor, splitSeries, stubbed, transferSeries,
} from './reminderEditorFixtures';

/**
 * The series editor on a phone (`ReminderEditorSheet`), drawn by `ReminderEditorDialog` when the
 * layout is phone: its sections and their order, the states with no editor, the footer's summary
 * and refusal line, and the same version handling as the desktop's dialog. Mocked at `fetch`, the
 * stored layout `phone`, the clock held at Thu Dec 24, 2026. Every name and figure is synthetic.
 */

installReminderEditorHarness();

/** The editor's own sheet once it has drawn (the sheet that says "Loading…" is replaced by it). */
async function settled(name = 'Edit reminder') {
    await screen.findByRole('group', { name: 'Frequency' });
    return screen.getByRole('dialog', { name });
}

/** The footer docked under the scrolling body: the element holding Cancel and Save. */
const footerOf = (dialog: HTMLElement) =>
    within(dialog).getByRole('button', { name: 'Save' }).closest<HTMLElement>('div[class*="shadow-sm"]')!;

const bodyOf = (dialog: HTMLElement) =>
    dialog.querySelector<HTMLElement>('div[class*="overflow-y-auto"]')!;

const sectionTitles = (dialog: HTMLElement) =>
    within(bodyOf(dialog)).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('the layout picks the screen', () => {
    it('draws the desktop dialog on the desktop layout and the series sheet on the phone layout', async () => {
        stubbed().on('GET', SERIES, bankSeries());
        mountEditor('desktop', { reminderId: 'r1' });
        expect(await screen.findByRole('combobox', { name: 'Frequency' })).toBeInTheDocument();
        expect(screen.queryByRole('group', { name: 'Frequency' })).not.toBeInTheDocument();
    });

    it('the phone layout draws the sheet: a segmented Frequency, no select', async () => {
        stubbed().on('GET', SERIES, bankSeries());
        mountEditor('phone', { reminderId: 'r1' });

        await settled();

        expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.queryByRole('combobox', { name: 'Frequency' })).not.toBeInTheDocument();
    });
});

describe('a new reminder', () => {
    it('starts at the Account row alone, and draws Schedule and Transaction once a source is picked', async () => {
        mountEditor('phone');

        const row = await screen.findByRole('button', { name: /Posts from/ });
        const dialog = screen.getByRole('dialog', { name: 'New reminder' });
        expect(row).toHaveAttribute('aria-haspopup', 'dialog');
        expect(within(dialog).getByText('Pick the account this reminder posts from…')).toBeInTheDocument();
        expect(within(dialog).getByText(
            'An investment account makes an investment reminder; anything else, a bank reminder.',
        )).toBeInTheDocument();
        // Nothing past it, and the footer holds only Cancel.
        expect(sectionTitles(dialog)).toEqual(['Account']);
        expect(within(dialog).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

        await userEvent.click(row);
        const picker = await screen.findByRole('dialog', { name: 'Posts from' });
        await userEvent.click(within(picker).getByRole('button', { name: /Checking A/ }));

        const sheet = await settled('New reminder');
        expect(sectionTitles(sheet)).toEqual(['Account', 'Schedule', 'Transaction']);
        // The account is named under the title and on the row.
        expect(within(sheet).getAllByText('Checking A').length).toBeGreaterThanOrEqual(2);
        // A bank source: the bank editor's fields (Check #, Payee), and no Tax date (a template carries none).
        expect(within(sheet).getByLabelText('Check #')).toBeInTheDocument();
        expect(within(sheet).getByLabelText('Payee')).toBeInTheDocument();
        expect(within(sheet).queryByLabelText('Tax date')).not.toBeInTheDocument();
        // A single-posting bank series may estimate.
        expect(within(sheet).getByRole('radio', { name: 'Estimate from history' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Save' })).toBeInTheDocument();
    });

    it('an investment source makes an investment reminder: the investment fields, and no Amount estimate', async () => {
        mountEditor('phone');

        await userEvent.click(await screen.findByRole('button', { name: /Posts from/ }));
        const picker = await screen.findByRole('dialog', { name: 'Posts from' });
        await userEvent.click(within(picker).getByRole('button', { name: /Brokerage A/ }));

        const sheet = await settled('New reminder');
        expect(within(sheet).getByRole('button', { name: /^Action/ })).toBeInTheDocument();
        // The investment fields start at the Action; the Security row follows once an action is chosen.
        expect(within(sheet).queryByRole('button', { name: /^Security/ })).not.toBeInTheDocument();
        expect(within(sheet).queryByRole('radio', { name: 'Estimate from history' })).not.toBeInTheDocument();
        expect(sectionTitles(sheet)).toEqual(['Account', 'Schedule', 'Transaction']);
    });

    it('offers only real accounts in the account sheet: no category, none of the system ones', async () => {
        mountEditor('phone');

        await userEvent.click(await screen.findByRole('button', { name: /Posts from/ }));
        const picker = await screen.findByRole('dialog', { name: 'Posts from' });

        expect(await within(picker).findByRole('button', { name: /Checking A/ })).toBeInTheDocument();
        expect(within(picker).getByRole('button', { name: /Savings A/ })).toBeInTheDocument();
        expect(within(picker).getByRole('button', { name: /Brokerage A/ })).toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Groceries/ })).not.toBeInTheDocument();
    });

    it('Cancel closes without a save', async () => {
        const { onClose } = mountEditor('phone');

        await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(stubbed().callsTo('POST', CREATE_BANK)).toHaveLength(0);
    });
});

describe('editing a series', () => {
    it('is titled Edit reminder with the source account under it; the schedule is the series\' own; no Account section', async () => {
        stubbed().on('GET', SERIES, bankSeries({ endDate: '2027-06-01', autoCommitDaysBefore: 3 }));
        mountEditor('phone', { reminderId: 'r1' });

        const dialog = await settled();

        expect(within(dialog).getByText('Checking A')).toBeInTheDocument();
        expect(sectionTitles(dialog)).toEqual(['Schedule', 'Transaction']);
        // Seeded from the series once the read lands.
        await waitFor(() => expect((within(dialog).getByLabelText('Start date') as HTMLInputElement).value).toBe('2026-01-01'));
        expect((within(dialog).getByLabelText('End date') as HTMLInputElement).value).toBe('2027-06-01');
        expect(within(dialog).getByRole('radio', { name: 'On' })).toBeChecked();
        expect((within(dialog).getByLabelText('Days before due') as HTMLInputElement).value).toBe('3');
        expect(within(dialog).getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
        expect((within(dialog).getByLabelText('Day of month') as HTMLInputElement).value).toBe('1');
        // The transaction template's own fields.
        expect((within(dialog).getByLabelText('Payee') as HTMLInputElement).value).toBe('Payee 1');
        expect(within(dialog).queryByLabelText('Tax date')).not.toBeInTheDocument();
    });

    it('a series with a stored estimate opens on it', async () => {
        stubbed().on('GET', SERIES, bankSeries({
            estimate: { requestedSampleCount: 6 } as ReminderDetail['estimate'],
        }));
        mountEditor('phone', { reminderId: 'r1' });

        const dialog = await settled();

        await waitFor(() => expect(within(dialog).getByRole('radio', { name: 'Estimate from history' })).toBeChecked());
        expect((within(dialog).getByLabelText('Occurrences to average') as HTMLInputElement).value).toBe('6');
    });

    it('warns, at the note size, when the stored schedule is one the builder cannot show', async () => {
        stubbed().on('GET', SERIES, bankSeries({ rrule: 'FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO' }));
        mountEditor('phone', { reminderId: 'r1' });

        const dialog = await settled();

        expect(await within(dialog).findByText(CUSTOM_SCHEDULE_WARNING)).toHaveClass('text-[0.8125rem]');
    });

    it('a split is drawn as line cards, and it cannot estimate', async () => {
        stubbed().on('GET', SERIES, splitSeries());
        mountEditor('phone', { reminderId: 'r1' });

        const dialog = await settled();

        expect(await within(dialog).findByRole('button', { name: /^Split line 1,/ })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: /^Split line 2,/ })).toBeInTheDocument();
        expect(within(dialog).getByText('2 splits')).toBeInTheDocument();
        expect(within(dialog).queryByRole('radio', { name: 'Estimate from history' })).not.toBeInTheDocument();
    });

    it('a loan series cannot estimate', async () => {
        stubbed().on('GET', SERIES, bankSeries({ isLoanReminder: true }));
        mountEditor('phone', { reminderId: 'r1' });

        const dialog = await settled();

        await within(dialog).findByDisplayValue('Payee 1');
        expect(within(dialog).queryByRole('radio', { name: 'Estimate from history' })).not.toBeInTheDocument();
    });

    it('says where an estimate\'s other side comes from on a transfer into another currency', async () => {
        stubbed().on('GET', SERIES, transferSeries({
            estimate: { requestedSampleCount: 3 } as ReminderDetail['estimate'],
        }));
        mountEditor('phone', { reminderId: 'r1' });

        const dialog = await settled();

        expect(await within(dialog).findByText(
            /^The amount received in Savings A is set from the stored USD to EUR rate on each due date\./,
        )).toBeInTheDocument();
    });
});

describe('the footer', () => {
    it('names the payee and the rule, and prints the template\'s figure muted, never red', async () => {
        stubbed().on('GET', SERIES, bankSeries());
        mountEditor('phone', { reminderId: 'r1' });
        const dialog = await settled();
        await within(dialog).findByDisplayValue('Payee 1');

        const footer = footerOf(dialog);
        expect(within(footer).getByText('Payee 1')).toBeInTheDocument();
        expect(within(footer).getByText('Monthly on the 1st')).toBeInTheDocument();
        expect(within(footer).getByText('Amount')).toBeInTheDocument();
        const figure = within(footer).getByText('-123.45');
        expect(figure).toHaveClass('text-text-muted');
        expect(figure).not.toHaveClass('text-state-danger');
        expect(within(footer).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });

    it('follows the rule as it is edited, and reads approximate while the amount is an estimate', async () => {
        stubbed().on('GET', SERIES, bankSeries());
        mountEditor('phone', { reminderId: 'r1' });
        const dialog = await settled();
        await within(dialog).findByDisplayValue('Payee 1');

        await userEvent.click(within(dialog).getByRole('button', { name: 'Weekly' }));
        await userEvent.click(within(dialog).getByRole('button', { name: 'MO' }));
        await userEvent.click(within(dialog).getByRole('radio', { name: 'Estimate from history' }));

        const footer = footerOf(dialog);
        expect(within(footer).getByText(/^Every week on /)).toBeInTheDocument();
        expect(within(footer).getByText('≈-123.45')).toHaveClass('text-text-muted');
        // An exact amount carries no approximate sign.
        await userEvent.click(within(dialog).getByRole('radio', { name: 'As entered' }));
        expect(within(footer).getByText('-123.45')).toBeInTheDocument();
        expect(within(footer).queryByText('≈-123.45')).not.toBeInTheDocument();
    });

    it('says why Save is off, as the bank editor sheet does', async () => {
        stubbed().on('GET', SERIES, bankSeries());
        mountEditor('phone', { reminderId: 'r1' });
        const dialog = await settled();
        const payee = await within(dialog).findByDisplayValue('Payee 1');
        expect(payee).toBeInTheDocument();
        const date = within(dialog).getByLabelText('Date');

        fireEvent.change(date, { target: { value: '' } });

        const reasons = await within(footerOf(dialog)).findByRole('list', { name: 'Why this cannot be saved' });
        expect(within(reasons).getByText('Date is required.')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    });
});

describe('the schedule\'s refusal', () => {
    const edit = async () => {
        stubbed().on('GET', SERIES, bankSeries());
        const mounted = mountEditor('phone', { reminderId: 'r1' });
        const dialog = await settled();
        await waitFor(() => expect((within(dialog).getByLabelText('Start date') as HTMLInputElement).value).toBe('2026-01-01'));
        return { ...mounted, dialog };
    };

    it('is named when Save is pressed, in the footer above Cancel and Save, and Save stays on', async () => {
        const { dialog } = await edit();
        await userEvent.click(within(dialog).getByRole('radio', { name: 'On' }));
        fireEvent.change(within(dialog).getByLabelText('End date'), { target: { value: '2025-12-20' } });

        const save = within(dialog).getByRole('button', { name: 'Save' });
        expect(save).toBeEnabled();
        fireEvent.click(save);

        const refusal = await within(footerOf(dialog)).findByRole('alert');
        expect(refusal).toHaveTextContent(END_BEFORE_START);
        // Not above the sections: the top of a long sheet is out of view.
        expect(bodyOf(dialog)).not.toContainElement(refusal);
        expect(within(dialog).getAllByRole('alert')).toHaveLength(1);
        expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled();
        expect(stubbed().callsTo('PATCH', SERIES)).toHaveLength(0);
    });

    it('a start date taken away: "A start date is required."; fixed, the next Save sends and closes', async () => {
        const { dialog, onClose } = await edit();
        fireEvent.change(within(dialog).getByLabelText('Start date'), { target: { value: '' } });

        fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
        expect(await within(footerOf(dialog)).findByRole('alert')).toHaveTextContent(START_DATE_REQUIRED);
        expect(stubbed().callsTo('PATCH', SERIES)).toHaveLength(0);

        fireEvent.change(within(dialog).getByLabelText('Start date'), { target: { value: '2026-02-01' } });
        // Kept shown until a result replaces it, not cleared by the edit.
        expect(within(footerOf(dialog)).getByRole('alert')).toHaveTextContent(START_DATE_REQUIRED);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stubbed().callsTo('PATCH', SERIES)).toHaveLength(1));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect((stubbed().callsTo('PATCH', SERIES)[0]!.body as { startDate: string }).startDate).toBe('2026-02-01');
    });

    it('the server\'s refusal takes the same place, in its own words', async () => {
        const { dialog } = await edit();
        stubbed().on('PATCH', SERIES, () => problem(422, 'That schedule is not allowed.'));

        fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

        const refusal = await within(footerOf(dialog)).findByRole('alert');
        expect(refusal).toHaveTextContent('That schedule is not allowed.');
        expect(within(dialog).getAllByRole('alert')).toHaveLength(1);
        expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled();
    });
});

describe('while a save is in flight', () => {
    it('Save reads Saving…, the sheet refuses Close and every field refuses a change', async () => {
        stubbed().on('GET', SERIES, bankSeries());
        let release: (v: unknown) => void = () => {};
        stubbed().on('PATCH', SERIES, () => new Promise((r) => { release = r; }));
        const { onClose } = mountEditor('phone', { reminderId: 'r1' });
        const dialog = await settled();
        await within(dialog).findByDisplayValue('Payee 1');

        fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Saving…' })).toHaveAttribute('aria-disabled', 'true'));
        expect(within(dialog).getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-disabled', 'true');
        expect(within(dialog).getByLabelText('Interval')).toHaveAttribute('readonly');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        expect(onClose).not.toHaveBeenCalled();
        expect(stubbed().callsTo('PATCH', SERIES)).toHaveLength(1);

        release({ id: 'r1' });
        await waitFor(() => expect(onClose).toHaveBeenCalled());
    });
});

describe('the states with no editor', () => {
    it('says Loading… while the reads are out, in the editor\'s own heading, with only Close', async () => {
        stubbed().on('GET', SERIES, () => new Promise(() => {}));
        mountEditor('phone', { reminderId: 'r1' });

        const dialog = await screen.findByRole('dialog', { name: 'Edit reminder' });

        expect(within(dialog).getByText('Loading…')).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    });

    it('a failed read says so in the desktop\'s words, with Close and no Retry', async () => {
        stubbed().on('GET', SERIES, () => problem(500, 'Boom.'));
        const { onClose } = mountEditor('phone', { reminderId: 'r1' });

        const alert = await screen.findByRole('alert');

        expect(alert).toHaveTextContent(EDITOR_LOAD_FAILED);
        expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('a series with no source account cannot be edited here, in the desktop\'s words', async () => {
        stubbed().on('GET', SERIES, bankSeries({ sourceAccountId: null }));
        mountEditor('phone', { reminderId: 'r1' });

        expect(await screen.findByText(NO_SOURCE_ACCOUNT)).toBeInTheDocument();
        expect(screen.queryByRole('group', { name: 'Frequency' })).not.toBeInTheDocument();
    });
});

describe('a version conflict', () => {
    const CONFLICT = 'reminders-version-conflict';
    const conflictOf = (current: ReminderDetail | null, currentVersion = 9) => problem(
        409, 'This reminder was changed by someone else.', CONFLICT,
        { entity: 'reminders', entityId: 'r1', currentVersion, current },
    );
    const asked = () => screen.findByRole('dialog', { name: /changed while you were editing/ });

    it('opens as a sheet over the editor; Use current seats the editor from the series as it is', async () => {
        stubbed().on('GET', SERIES, bankSeries());
        const current = bankSeries({ version: 9, endDate: '2027-01-01' });
        stubbed().on('PATCH', SERIES, () => conflictOf(current));
        const { onClose } = mountEditor('phone', { reminderId: 'r1' });
        const dialog = await settled();
        await within(dialog).findByDisplayValue('Payee 1');

        fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
        const conflict = await asked();
        expect(conflict.className).toContain('rounded-t-lg');

        // The server now answers reads with the series as it is.
        stubbed().on('GET', SERIES, current);
        await userEvent.click(within(conflict).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while you were editing/ })).toBeNull());
        const seated = await screen.findByRole('group', { name: 'Frequency' });
        expect(seated).toBeInTheDocument();
        await waitFor(() => expect((screen.getByLabelText('End date') as HTMLInputElement).value).toBe('2027-01-01'));
        expect(onClose).not.toHaveBeenCalled();
        expect(stubbed().callsTo('PATCH', SERIES)).toHaveLength(1);

        // The next save names the version it was seated from.
        stubbed().on('PATCH', SERIES, { ...current, version: 10 });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stubbed().callsTo('PATCH', SERIES)).toHaveLength(2));
        expect((stubbed().callsTo('PATCH', SERIES)[1]!.body as { version: number }).version).toBe(9);
    });

    it('Keep mine sends again at the current version', async () => {
        stubbed().on('GET', SERIES, bankSeries());
        let refuse = true;
        stubbed().on('PATCH', SERIES, () => {
            if (refuse) { refuse = false; return conflictOf(bankSeries({ version: 9, endDate: '2027-01-01' })); }
            return bankSeries({ version: 10 });
        });
        mountEditor('phone', { reminderId: 'r1' });
        const dialog = await settled();
        await within(dialog).findByDisplayValue('Payee 1');

        fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
        await userEvent.click(within(await asked()).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(
            stubbed().callsTo('PATCH', SERIES).map((c) => (c.body as { version: number }).version),
        ).toEqual([4, 9]));
    });
});

describe('a create saves', () => {
    it('a bank series from the Account row: the template and the schedule in one create, then closes', async () => {
        const { onClose, onSaved } = mountEditor('phone');
        await userEvent.click(await screen.findByRole('button', { name: /Posts from/ }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Posts from' })).getByRole('button', { name: /Savings A/ }));
        const sheet = await settled('New reminder');

        fireEvent.change(within(sheet).getByLabelText('Payee'), { target: { value: 'Payee 2' } });
        await userEvent.click(within(sheet).getByRole('button', { name: /^Category/ }));
        const picker = await screen.findByRole('dialog', { name: 'Category' });
        await userEvent.click(within(picker).getByRole('button', { name: /Groceries/ }));
        await userEvent.type(within(sheet).getByLabelText('Amount'), '5');
        fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stubbed().callsTo('POST', CREATE_BANK)).toHaveLength(1));
        const body = stubbed().callsTo('POST', CREATE_BANK)[0]!.body as Record<string, unknown>;
        expect(body).toMatchObject({
            sourceAccountId: SAVINGS_EUR, payee: 'Payee 2', startDate: '2026-12-24', endDate: null,
            rrule: 'FREQ=MONTHLY;BYMONTHDAY=24',
        });
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(onClose).toHaveBeenCalled();
        expect(stubbed().callsTo('POST', CREATE_INVESTMENT)).toHaveLength(0);
    });
});
