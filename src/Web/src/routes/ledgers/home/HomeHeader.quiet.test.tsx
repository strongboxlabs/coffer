import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

import { homeStub, renderHome } from './homeTestFixtures';

// The quiet line of the attention sentence, through the real page with the server mocked
// at fetch. The narrow form is a sentence of its own, so it starts with a capital; the
// wide form runs on after "Checked:" and stays lower case. Every figure is invented.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 12, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

// jsdom applies no CSS, so the wide and the narrow form are both present. The settled
// narrow form is the span whose own text opens "Nothing needs you today."
const narrow = () => waitFor(() => {
    const el = screen.getAllByText(/^Nothing needs you today\./).find((e) => e.tagName === 'SPAN' && e.parentElement?.tagName === 'DIV');
    if (!el) throw new Error('the narrow quiet line has not settled');
    return el;
});
const wide = () => waitFor(() => {
    const el = screen.getAllByText(/Nothing needs you today\. Checked:/).find((e) => e.parentElement?.tagName === 'P');
    if (!el) throw new Error('the wide quiet line has not settled');
    return el;
});

describe('the attention sentence when nothing needs the reader', () => {
    it('narrow form: a verdict never taken reads as its own capitalised sentence', async () => {
        homeStub();
        renderHome();

        expect((await narrow()).textContent).toBe('Nothing needs you today. Consistency not checked yet.');
    });

    it('narrow form: a verdict taken earlier reads as its own capitalised sentence', async () => {
        homeStub({
            consistency: {
                lastCheckedAt: new Date(2026, 2, 12, 13, 0, 0).toISOString(),
                healthy: true,
                failingProjections: [],
                lastRepairedAt: null,
            },
        });
        renderHome();

        expect((await narrow()).textContent).toBe('Nothing needs you today. Consistency checked 2h ago.');
    });

    it('wide form: unchanged, the phrase runs on after "Checked:" in lower case', async () => {
        homeStub();
        renderHome();

        expect((await wide()).textContent).toBe('· Nothing needs you today. Checked: consistency not checked yet');
    });
});
