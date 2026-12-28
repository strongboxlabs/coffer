import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// The phone layouts' lengths and safe-area utilities (index.css). pinnedLengths.test.ts
// fails a utility whose token is missing; this holds the other half: the tokens the phone
// primitives name are there, at the lengths they are called for.

const css = readFileSync(join(import.meta.dirname, '..', 'index.css'), 'utf8');

describe('touch tokens', () => {
    it.each([
        ['--spacing-control-22px', '1.375rem'],
        ['--spacing-control-26px', '1.625rem'],
        ['--spacing-control-48px', '3rem'],
        ['--spacing-fixed-36px', '2.25rem'],
        ['--spacing-crumb-max', '44%'],
        ['--spacing-fixed-52px', '3.25rem'],
        ['--spacing-fixed-60px', '3.75rem'],
        ['--spacing-fixed-84px', '5.25rem'],
        ['--spacing-fixed-112px', '7rem'],
        ['--spacing-fixed-116px', '7.25rem'],
    ])('%s is %s', (name, value) => {
        expect(css).toMatch(new RegExp(`^\\s*${name}: ${value.replace('.', '\\.')};`, 'm'));
    });
});

describe('safe-area utilities', () => {
    it.each([
        ['pb-safe', 'padding-bottom: env(safe-area-inset-bottom);'],
        ['pt-safe', 'padding-top: env(safe-area-inset-top);'],
        ['pl-safe', 'padding-left: env(safe-area-inset-left);'],
        ['pr-safe', 'padding-right: env(safe-area-inset-right);'],
    ])('%s reads the device inset', (name, declaration) => {
        const at = css.indexOf(`@utility ${name} {`);
        expect(at).toBeGreaterThanOrEqual(0);
        const body = css.slice(at, css.indexOf('}', at));
        expect(body).toContain(declaration);
    });
});

describe('tall sheet cap', () => {
    it('max-h-sheet-tall caps a sheet below the overlay by the 52px token', () => {
        const at = css.indexOf('@utility max-h-sheet-tall {');
        expect(at).toBeGreaterThanOrEqual(0);
        const body = css.slice(at, css.indexOf('}', at));
        expect(body).toContain('max-height: calc(100% - var(--spacing-fixed-52px));');
    });
});

describe('picker sheet cap', () => {
    it('max-h-sheet-picker caps a sheet below the overlay by the 112px token', () => {
        const at = css.indexOf('@utility max-h-sheet-picker {');
        expect(at).toBeGreaterThanOrEqual(0);
        const body = css.slice(at, css.indexOf('}', at));
        expect(body).toContain('max-height: calc(100% - var(--spacing-fixed-112px));');
    });
});
