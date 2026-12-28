import { describe, expect, it } from 'vitest';

import { safeNextPath } from './safeNextPath';

// Where sign-in sends the reader next (the `next` the lapse redirect carries). It takes a path on this
// origin with a single leading slash and nothing else: a host, a scheme or a backslash is a way off the site.

const ORIGIN = 'https://coffer.example';

describe('safeNextPath', () => {
    it.each([
        '/',
        '/launch',
        '/ledgers/ledger-a',
        '/ledgers/ledger-a/budget?month=2026-12',
        '/ledgers/ledger-a/reports?kind=balance&asOf=2026-12-31',
        '/settings?tab=general',
    ])('keeps %s as it is', (path) => {
        expect(safeNextPath(path, ORIGIN)).toBe(path);
    });

    it('keeps a path whose search holds an encoded slash or a second question mark', () => {
        expect(safeNextPath('/ledgers/a/budget?note=a%2Fb?c', ORIGIN)).toBe('/ledgers/a/budget?note=a%2Fb?c');
    });

    it('does not carry the hash', () => {
        expect(safeNextPath('/ledgers/a/budget?month=2026-12#top', ORIGIN)).toBe('/ledgers/a/budget?month=2026-12');
    });

    it.each([
        ['a protocol-relative host', '//evil.example'],
        ['a protocol-relative host with a path', '//evil.example/launch'],
        ['a backslash host', '/\\evil.example'],
        ['a doubled backslash host', '/\\\\evil.example'],
        ['an absolute http address', 'http://evil.example/launch'],
        ['an absolute https address on this host', 'https://coffer.example/launch'],
        ['a javascript scheme', 'javascript:alert(1)'],
        ['a data scheme', 'data:text/html,<p>x</p>'],
        ['a tab the browser drops, leaving a host', '/\t/evil.example'],
        ['a newline the browser drops, leaving a host', '/\n/evil.example'],
        ['a carriage return the browser drops, leaving a host', '/\r/evil.example'],
        ['a tab between a backslash and a host', '/\t\\evil.example'],
        ['a bare host', 'evil.example/launch'],
        ['a relative path', 'launch'],
        ['a leading space', ' /launch'],
        ['an empty string', ''],
    ])('falls back to the root for %s', (_name, raw) => {
        expect(safeNextPath(raw, ORIGIN)).toBe('/');
    });

    it('falls back to the root for a value that is not text', () => {
        expect(safeNextPath(undefined, ORIGIN)).toBe('/');
        expect(safeNextPath(null, ORIGIN)).toBe('/');
        expect(safeNextPath(12, ORIGIN)).toBe('/');
        expect(safeNextPath({ to: '/launch' }, ORIGIN)).toBe('/');
    });

    it('uses the page origin when none is given', () => {
        expect(safeNextPath('/launch')).toBe('/launch');
        expect(safeNextPath('//evil.example')).toBe('/');
    });
});
