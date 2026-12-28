import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    LAUNCH_REGISTER_KEY,
    clearLaunchRegister,
    readLaunchRegister,
    writeLaunchRegister,
} from './launchRegister';

const LEDGER_A = '00000000-0000-0000-0000-00000000000a';
const ACCOUNT_A = '00000000-0000-0000-0000-0000000000a1';

describe('launchRegister', () => {
    beforeEach(() => {
        localStorage.clear();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps the memory under the documented key as {ledgerId, accountId}', () => {
        writeLaunchRegister(LEDGER_A, ACCOUNT_A);
        expect(LAUNCH_REGISTER_KEY).toBe('coffer.launchRegister');
        expect(JSON.parse(localStorage.getItem('coffer.launchRegister')!)).toEqual({
            ledgerId: LEDGER_A,
            accountId: ACCOUNT_A,
        });
    });

    it('reads back what was written', () => {
        writeLaunchRegister(LEDGER_A, ACCOUNT_A);
        expect(readLaunchRegister()).toEqual({ ledgerId: LEDGER_A, accountId: ACCOUNT_A });
    });

    it('reads null when nothing is stored', () => {
        expect(readLaunchRegister()).toBeNull();
    });

    it('a later write replaces the earlier one', () => {
        writeLaunchRegister(LEDGER_A, ACCOUNT_A);
        writeLaunchRegister('ledger-b', 'account-b');
        expect(readLaunchRegister()).toEqual({ ledgerId: 'ledger-b', accountId: 'account-b' });
    });

    it('clear removes the memory', () => {
        writeLaunchRegister(LEDGER_A, ACCOUNT_A);
        clearLaunchRegister();
        expect(localStorage.getItem(LAUNCH_REGISTER_KEY)).toBeNull();
        expect(readLaunchRegister()).toBeNull();
    });

    it.each([
        ['malformed JSON', '{not json'],
        ['a bare string', '"abc"'],
        ['null', 'null'],
        ['an array', '[1,2]'],
        ['a missing accountId', JSON.stringify({ ledgerId: LEDGER_A })],
        ['a missing ledgerId', JSON.stringify({ accountId: ACCOUNT_A })],
        ['non-string ids', JSON.stringify({ ledgerId: 1, accountId: 2 })],
        ['empty ids', JSON.stringify({ ledgerId: '', accountId: '' })],
    ])('reads null for %s', (_name, raw) => {
        localStorage.setItem(LAUNCH_REGISTER_KEY, raw);
        expect(readLaunchRegister()).toBeNull();
    });

    it('ignores extra members and keeps the two ids', () => {
        localStorage.setItem(
            LAUNCH_REGISTER_KEY,
            JSON.stringify({ ledgerId: LEDGER_A, accountId: ACCOUNT_A, extra: true }),
        );
        expect(readLaunchRegister()).toEqual({ ledgerId: LEDGER_A, accountId: ACCOUNT_A });
    });

    describe('with storage that throws', () => {
        beforeEach(() => {
            vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
                throw new DOMException('denied', 'SecurityError');
            });
            vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
                throw new DOMException('denied', 'SecurityError');
            });
            vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
                throw new DOMException('denied', 'SecurityError');
            });
        });

        it('read gives null', () => {
            expect(readLaunchRegister()).toBeNull();
        });
        it('write does not throw', () => {
            expect(() => writeLaunchRegister(LEDGER_A, ACCOUNT_A)).not.toThrow();
        });
        it('clear does not throw', () => {
            expect(() => clearLaunchRegister()).not.toThrow();
        });
    });
});
