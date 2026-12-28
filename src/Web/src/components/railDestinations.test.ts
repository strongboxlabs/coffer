import { describe, expect, it } from 'vitest';

import { DESTINATIONS, isActiveDestination, systemGearLabel, type Destination } from './railDestinations';

// The destinations the rail and the phone's Go-to sheet draw: one list, one rule for "you are here".

const L = 'ledger-a';
const dest = (label: string): Destination => DESTINATIONS.find((d) => d.label === label)!;

describe('DESTINATIONS', () => {
    it('lists the ledger\'s destinations in the rail\'s order', () => {
        expect(DESTINATIONS.map((d) => d.label)).toEqual([
            'Overview', 'Budget', 'Structure', 'Reports', 'Securities', 'Reminders', 'Settings',
        ]);
    });
});

describe('isActiveDestination', () => {
    it('marks Overview only on the ledger\'s own path', () => {
        expect(isActiveDestination(dest('Overview'), L, `/ledgers/${L}`)).toBe(true);
        expect(isActiveDestination(dest('Overview'), L, `/ledgers/${L}/budget`)).toBe(false);
    });

    it('marks a destination on its path and below it, never on a path that only starts the same', () => {
        expect(isActiveDestination(dest('Reports'), L, `/ledgers/${L}/reports`)).toBe(true);
        expect(isActiveDestination(dest('Reports'), L, `/ledgers/${L}/reports/saved-1`)).toBe(true);
        expect(isActiveDestination(dest('Reports'), L, `/ledgers/${L}/reports-archive`)).toBe(false);
    });

    it('marks Structure on Accounts and its Categories and Tags tabs, but not on a register', () => {
        const structure = dest('Structure');
        expect(isActiveDestination(structure, L, `/ledgers/${L}/accounts`)).toBe(true);
        expect(isActiveDestination(structure, L, `/ledgers/${L}/categories`)).toBe(true);
        expect(isActiveDestination(structure, L, `/ledgers/${L}/tags/tag-1`)).toBe(true);
        expect(isActiveDestination(structure, L, `/ledgers/${L}/accounts/acct-checking-a`)).toBe(false);
    });

    it('marks nothing on another ledger\'s path', () => {
        expect(DESTINATIONS.some((d) => isActiveDestination(d, L, '/ledgers/ledger-b/budget'))).toBe(false);
    });
});

describe('systemGearLabel', () => {
    it('is the button\'s own name, with the install\'s sentence after it when there is one', () => {
        expect(systemGearLabel(null)).toBe('System settings');
        expect(systemGearLabel(undefined)).toBe('System settings');
        expect(systemGearLabel('1 notice needs you')).toBe('System settings: 1 notice needs you');
    });
});
