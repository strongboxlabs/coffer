import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api';

import { SYNC_NOT_FINISHED, syncFailureWords } from './syncFailureWords';

describe('syncFailureWords', () => {
    it('is the server\'s reason when the refusal carries one', () => {
        expect(syncFailureWords(new ApiError(502, 'The feed did not answer.', 'feed-unavailable')))
            .toBe('The feed did not answer.');
    });

    it.each([
        ['a request that got no answer', new TypeError('Failed to fetch')],
        ['something that is not an error', 'oops'],
        ['nothing', undefined],
    ])('is one sentence for %s', (_label, error) => {
        expect(syncFailureWords(error)).toBe(SYNC_NOT_FINISHED);
        expect(SYNC_NOT_FINISHED).toBe('The sync did not finish.');
    });
});
