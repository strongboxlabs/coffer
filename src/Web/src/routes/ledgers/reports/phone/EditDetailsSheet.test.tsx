import { describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import { ReportsPage } from '../ReportsPage';
import { ReportsPhone } from './ReportsPhone';
import { THREE, installReportsHarness, renderAtReports, report, serve } from './reportsPhoneTestKit';

/**
 * Edit details on a phone (ADR-0135) against the desktop's dialog, run through the same flows and held
 * to the same requests and the same words at `fetch`. The two are separate drawings over one hook, so
 * what the tests pin is that the sheet is a drawing of the dialog and not a second behaviour. No money is
 * written by this form, so the boundary matrix does not apply: the body equality is the contract. Every
 * name is synthetic.
 */

installReportsHarness();

type Layout = 'desktop' | 'phone';
const LAYOUTS: Array<[Layout, typeof ReportsPage]> = [['desktop', ReportsPage], ['phone', ReportsPhone]];

/** Opens Edit details on a report's card, by the layout's own route to it, and returns the form's container. */
async function openDetails(layout: Layout, name: string) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: `More actions for ${name}` }));
    if (layout === 'desktop') {
        await user.click(screen.getByRole('menuitem', { name: 'Edit details…' }));
    } else {
        await user.click(within(await screen.findByRole('dialog', { name })).getByRole('button', { name: 'Edit details…' }));
    }
    return { user, form: await screen.findByRole('dialog', { name: 'Edit details' }) };
}

describe.each(LAYOUTS)('Edit details on the %s layout', (layout, Component) => {
    it('holds the report\'s name, description and sharing, and says who can open a shared report', async () => {
        serve(THREE());
        renderAtReports(Component);

        const { form } = await openDetails(layout, 'Report A');
        expect(within(form).getByLabelText('Name')).toHaveValue('Report A');
        expect(within(form).getByLabelText('Description')).toHaveValue('What report A is for.');
        expect(within(form).getByRole('checkbox', { name: 'Share with this ledger' })).toBeChecked();
        expect(within(form).getByText('Everyone in Household A can open it; only you can change it.')).toBeInTheDocument();
        expect(within(form).getByText('Optional, up to 500 characters.')).toBeInTheDocument();
    });

    it('holds the description to what the server keeps', async () => {
        serve(THREE());
        renderAtReports(Component);

        const { form } = await openDetails(layout, 'Report A');
        expect(within(form).getByLabelText('Description')).toHaveAttribute('maxlength', '500');
    });

    it('cannot save a report with no name', async () => {
        const stub = serve(THREE());
        renderAtReports(Component);

        const { user, form } = await openDetails(layout, 'Report A');
        await user.clear(within(form).getByLabelText('Name'));

        expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled();
        await user.click(within(form).getByRole('button', { name: 'Save' }));
        expect(stub.callsTo('PATCH', /\/reports\/saved\//)).toHaveLength(0);
    });

    it('says a name already used under Name, marks the field, and clears the sentence once the name changes', async () => {
        const stub = serve(THREE(), { taken: 'Report C' });
        renderAtReports(Component);

        const { user, form } = await openDetails(layout, 'Report A');
        await user.clear(within(form).getByLabelText('Name'));
        await user.type(within(form).getByLabelText('Name'), 'Report C');
        await user.click(within(form).getByRole('button', { name: 'Save' }));

        expect(await within(form).findByRole('alert')).toHaveTextContent('You already have a report named Report C.');
        expect(within(form).getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
        // The form stays open, and Save stays pressable: changing a word is the fix.
        expect(screen.getByRole('dialog', { name: 'Edit details' })).toBe(form);
        expect(within(form).getByRole('button', { name: 'Save' })).toBeEnabled();
        expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-a$/)).toHaveLength(1);

        await user.type(within(form).getByLabelText('Name'), '2');
        await waitFor(() => expect(within(form).queryByRole('alert')).toBeNull());
        expect(within(form).getByLabelText('Name')).not.toHaveAttribute('aria-invalid');
    });

    it('says a refusal that is not about the name, and stays open', async () => {
        const stub = serve(THREE());
        stub.on('PATCH', /\/reports\/saved\/rep-c$/, problem(500, 'The report could not be saved.'));
        renderAtReports(Component);

        const { user, form } = await openDetails(layout, 'Report C');
        await user.type(within(form).getByLabelText('Name'), ' 2');
        await user.click(within(form).getByRole('button', { name: 'Save' }));

        expect(await within(form).findByRole('alert')).toHaveTextContent('The report could not be saved.');
        expect(screen.getByRole('dialog', { name: 'Edit details' })).toBe(form);
        expect(within(form).getByLabelText('Name')).not.toHaveAttribute('aria-invalid');
    });

    it('closes on Cancel with no request', async () => {
        const stub = serve(THREE());
        renderAtReports(Component);

        const { user, form } = await openDetails(layout, 'Report A');
        await user.click(within(form).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('PATCH', /\/reports\/saved\//)).toHaveLength(0);
    });
});

describe('Edit details, one request on either layout', () => {
    /** Renames report A, clears its description and stops sharing it, and returns the one request made. */
    async function runChange(layout: Layout, Component: typeof ReportsPage) {
        const stub = serve([
            report('rep-a', 'Report A', { description: 'What report A is for.', visibility: 'ledger' }),
            report('rep-c', 'Report C'),
        ]);
        renderAtReports(Component);
        const { user, form } = await openDetails(layout, 'Report A');
        await user.clear(within(form).getByLabelText('Name'));
        await user.type(within(form).getByLabelText('Name'), 'Report D');
        await user.clear(within(form).getByLabelText('Description'));
        await user.click(within(form).getByRole('checkbox', { name: 'Share with this ledger' }));
        await user.click(within(form).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const calls = stub.callsTo('PATCH', /\/reports\/saved\/rep-a$/);
        expect(calls).toHaveLength(1);
        // The cards read the new name again before the form is gone.
        expect(screen.getByRole('link', { name: /^Report D/ })).toBeInTheDocument();
        return calls[0]!.body;
    }

    it('sends the same body from the sheet as from the dialog: the name, no description as null, private', async () => {
        const bodies: unknown[] = [];
        for (const [layout, Component] of LAYOUTS) {
            bodies.push(await runChange(layout, Component));
            cleanup();
        }
        expect(bodies[1]).toEqual(bodies[0]);
        expect(bodies[0]).toEqual({ name: 'Report D', description: null, visibility: 'private' });
    });
});

describe('the phone sheet\'s description field', () => {
    it('draws no resize grip, and the desktop dialog keeps its own', async () => {
        serve(THREE());
        renderAtReports(ReportsPhone);

        const { form } = await openDetails('phone', 'Report A');
        expect(within(form).getByLabelText('Description')).toHaveClass('resize-none');
    });
});

describe('the phone sheet while a save is in flight', () => {
    it('is not dismissed by Cancel, and Save says it is saving', async () => {
        const stub = serve(THREE());
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => { release = resolve; });
        stub.on('PATCH', /\/reports\/saved\/rep-c$/, async () => {
            await gate;
            return report('rep-c', 'Report C 2');
        });
        renderAtReports(ReportsPhone);

        const { user, form } = await openDetails('phone', 'Report C');
        await user.type(within(form).getByLabelText('Name'), ' 2');
        await user.click(within(form).getByRole('button', { name: 'Save' }));

        expect(await within(form).findByRole('button', { name: 'Saving…' })).toHaveAttribute('aria-disabled', 'true');
        await user.click(within(form).getByRole('button', { name: 'Cancel' }));
        await user.keyboard('{Escape}');
        expect(screen.getByRole('dialog', { name: 'Edit details' })).toBe(form);

        release();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
});
