import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LAST_LEDGER_STORAGE_KEY, clearLastLedgerId, readLastLedgerId, writeLastLedgerId } from './lastLedger';

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';

describe('lastLedger', () => {
    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
    });
    afterEach(() => vi.restoreAllMocks());

    it('keeps its key under the coffer. prefix, like the other per-browser settings', () => {
        expect(LAST_LEDGER_STORAGE_KEY).toBe('coffer.lastLedgerId');
    });

    it('reads nothing when nothing is stored', () => {
        expect(readLastLedgerId()).toBeUndefined();
    });

    it('reads back what was written', () => {
        writeLastLedgerId(LEDGER_ID);
        expect(readLastLedgerId()).toBe(LEDGER_ID);
    });

    it('keeps only the latest ledger', () => {
        writeLastLedgerId(LEDGER_ID);
        writeLastLedgerId('00000000-0000-0000-0000-000000000020');
        expect(readLastLedgerId()).toBe('00000000-0000-0000-0000-000000000020');
    });

    it('is the tab\'s, not the browser\'s: it writes sessionStorage and leaves localStorage alone', () => {
        writeLastLedgerId(LEDGER_ID);
        expect(sessionStorage.getItem(LAST_LEDGER_STORAGE_KEY)).toBe(LEDGER_ID);
        expect(localStorage.getItem(LAST_LEDGER_STORAGE_KEY)).toBeNull();
    });

    it('forgets the ledger when cleared', () => {
        writeLastLedgerId(LEDGER_ID);
        clearLastLedgerId();
        expect(readLastLedgerId()).toBeUndefined();
    });

    it('does not throw when storage refuses a clear', () => {
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        expect(() => clearLastLedgerId()).not.toThrow();
    });

    it('reads an empty stored value as nothing', () => {
        sessionStorage.setItem(LAST_LEDGER_STORAGE_KEY, '');
        expect(readLastLedgerId()).toBeUndefined();
    });

    it('reads nothing, and does not throw, when storage refuses a read', () => {
        const read = Storage.prototype.getItem;
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
            if (this === window.sessionStorage) throw new DOMException('denied', 'SecurityError');
            return read.call(this, key);
        });
        expect(readLastLedgerId()).toBeUndefined();
    });

    it('does not throw when storage refuses a write', () => {
        const write = Storage.prototype.setItem;
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
            if (this === window.sessionStorage) throw new DOMException('quota', 'QuotaExceededError');
            write.call(this, key, value);
        });
        expect(() => writeLastLedgerId(LEDGER_ID)).not.toThrow();
        expect(readLastLedgerId()).toBeUndefined();
    });
});
