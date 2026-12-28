import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

import { createAppRouter } from './router';

// `/system` and `/settings` keep what the address says about the section. On the desktop an absent tab and
// the default tab draw the same page, so neither drawing changes; on the phone an absent tab is the
// section index and an explicit default is that section's page, so an explicit default must survive
// (ADR-0135, the section routes). The desktop's own tab clicks still write no key for the default tab.

type Search = Record<string, unknown>;

const router = createAppRouter(new QueryClient());
const validate = (path: string, search: Search): Search =>
    (router.routesByPath as Record<string, { options: { validateSearch: (s: Search) => Search } }>)[path]!
        .options.validateSearch(search);

describe('/system search', () => {
    const system = (search: Search) => validate('/system', search);

    it('reads an absent tab as no key', () => {
        expect(system({})).toEqual({});
    });

    it('keeps an explicit About', () => {
        expect(system({ tab: 'about' })).toEqual({ tab: 'about' });
    });

    it.each(['appearance', 'backups', 'encryption', 'mcp', 'notifications', 'upgrade', 'users'])(
        'keeps %s',
        (tab) => {
            expect(system({ tab })).toEqual({ tab });
        },
    );

    it('coerces an unknown tab to a section', () => {
        expect(system({ tab: 'zzz' })).toEqual({ tab: 'about' });
        expect(system({ tab: '' })).toEqual({ tab: 'about' });
        expect(system({ tab: 7 })).toEqual({ tab: 'about' });
    });
});

describe('/ledgers/$ledgerId/settings search', () => {
    const settings = (search: Search) => validate('/ledgers/$ledgerId/settings', search);

    it('reads an absent tab as no key', () => {
        expect(settings({})).toEqual({});
    });

    it('keeps an explicit General', () => {
        expect(settings({ tab: 'general' })).toEqual({ tab: 'general' });
    });

    it('keeps another section', () => {
        expect(settings({ tab: 'snapshots' })).toEqual({ tab: 'snapshots' });
    });

    it('coerces an unknown tab to a section', () => {
        expect(settings({ tab: 'zzz' })).toEqual({ tab: 'general' });
    });

    it('reads the arrival check as it did: true or "1" asks for it, anything else does not', () => {
        expect(settings({ check: true })).toEqual({ check: true });
        expect(settings({ check: '1' })).toEqual({ check: true });
        expect(settings({ check: 'yes' })).toEqual({});
        expect(settings({ check: false })).toEqual({});
        expect(settings({ check: 1 })).toEqual({});
    });

    it('keeps a section beside the arrival check', () => {
        expect(settings({ tab: 'general', check: true })).toEqual({ tab: 'general', check: true });
        expect(settings({ tab: 'snapshots', check: '1' })).toEqual({ tab: 'snapshots', check: true });
    });
});
