import { describe, expect, it } from 'vitest';
import { within } from '@testing-library/react';

import type { OutstandingProblem } from '@/lib/types';

import { renderHome } from '../homeTestFixtures';
import { panelOf } from './homePhoneFixtures';
import { homeStub, installHomePhoneHarness, LEDGER, renderHomePhone } from './homePhoneTestKit';

installHomePhoneHarness();

// The links that mean Settings, General (ADR-0135, the section routes): on a phone General is a
// section reached by its `tab`, and an address with no `tab` is the section index. So the two phone-only
// widgets write `tab=general` where they meant General, and the desktop's twins, whose General is the
// default tab, keep writing no `tab`. Every name is synthetic.

const SETTINGS = `/ledgers/${LEDGER}/settings`;

const drift: OutstandingProblem = {
    subjectKey: 'consistency.', topic: 'consistency', eventKey: 'consistency.drift', severity: 'warning',
    summary: 'Balances disagree', latestAt: '2026-03-11T00:00:00Z', firstUnresolvedAt: '2026-03-09T00:00:00Z',
};

/** The query string of a link's address. */
function queryOf(link: HTMLElement): URLSearchParams {
    const href = link.getAttribute('href') ?? '';
    expect(href.startsWith(SETTINGS)).toBe(true);
    return new URLSearchParams(href.slice(href.indexOf('?') < 0 ? href.length : href.indexOf('?')));
}

describe('Feeds & checks: the Checks row', () => {
    it('names General on the phone, and names no tab on the desktop', async () => {
        homeStub();
        const phone = renderHomePhone();
        const onPhone = within(await panelOf(/^Feeds & checks/)).getByRole('link', { name: 'Checks' });
        expect(queryOf(onPhone).get('tab')).toBe('general');
        // Anchor: the neighbouring rows name their own tab, so the row is read as a tab-writing link.
        expect(queryOf(within(await panelOf(/^Feeds & checks/)).getByRole('link', { name: 'Backup' })).get('tab')).toBe('snapshots');
        phone.unmount();

        homeStub();
        renderHome();
        const onDesktop = within(await panelOf(/^Feeds & checks/)).getByRole('link', { name: 'Checks' });
        expect(queryOf(onDesktop).has('tab')).toBe(false);
        expect(queryOf(within(await panelOf(/^Feeds & checks/)).getByRole('link', { name: 'Backup' })).get('tab')).toBe('snapshots');
    });
});

describe('Problems: a consistency problem\'s link', () => {
    const stub = (role: 'owner' | 'viewer') => homeStub({
        role,
        attention: [{ ledgerId: LEDGER, severity: 'warning', count: 1 }],
        outstanding: [drift],
    });

    it('for an editor names General with the check, on the phone, and the check alone on the desktop', async () => {
        stub('owner');
        const phone = renderHomePhone();
        const onPhone = within(await panelOf(/^Problems/)).getByRole('link', { name: 'Check and repair →' });
        const phoneQuery = queryOf(onPhone);
        expect(phoneQuery.get('tab')).toBe('general');
        expect(phoneQuery.get('check')).toBe('true');
        phone.unmount();

        stub('owner');
        renderHome();
        const onDesktop = within(await panelOf(/^Problems/)).getByRole('link', { name: 'Check and repair →' });
        const desktopQuery = queryOf(onDesktop);
        expect(desktopQuery.has('tab')).toBe(false);
        expect(desktopQuery.get('check')).toBe('true');
    });

    it('for a viewer, Details →, names General on the phone and no tab on the desktop', async () => {
        stub('viewer');
        const phone = renderHomePhone();
        const onPhone = within(await panelOf(/^Problems/)).getByRole('link', { name: 'Details →' });
        const phoneQuery = queryOf(onPhone);
        expect(phoneQuery.get('tab')).toBe('general');
        // A viewer is never sent to run the check.
        expect(phoneQuery.has('check')).toBe(false);
        phone.unmount();

        stub('viewer');
        renderHome();
        const onDesktop = within(await panelOf(/^Problems/)).getByRole('link', { name: 'Details →' });
        expect(queryOf(onDesktop).has('tab')).toBe(false);
        expect(queryOf(onDesktop).has('check')).toBe(false);
    });
});
