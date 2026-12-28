import { describe, expect, it } from 'vitest';

import { PUBLIC_PHONE_ALERT, PUBLIC_PHONE_LINK, PUBLIC_PHONE_SENTENCE } from './publicPhoneLink';

/**
 * The public pages' phone text classes (ADR-0135, Public pages on a phone). The link is a 44px target whose
 * button carries 4px of side padding: it cancels the left padding so the words start at the field edge
 * and the target keeps its width.
 */
describe('the public pages phone link', () => {
    it('cancels the button\'s left padding so the text starts at the field edge', () => {
        expect(PUBLIC_PHONE_LINK.split(' ')).toContain('-ml-1');
    });

    it('still wraps, left-aligned, in the desktop\'s link colour', () => {
        const classes = PUBLIC_PHONE_LINK.split(' ');
        expect(classes).toEqual(expect.arrayContaining([
            'justify-start', 'whitespace-normal', 'text-left', 'font-normal', 'text-text-muted', 'hover:text-text',
        ]));
    });
});

describe('the public pages phone text sizes', () => {
    it('are 16px for a sentence and 15px for an alert', () => {
        expect(PUBLIC_PHONE_SENTENCE).toBe('text-base');
        expect(PUBLIC_PHONE_ALERT).toBe('text-[0.9375rem]');
    });
});
