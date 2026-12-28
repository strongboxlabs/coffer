import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';

import { homeStub, installHomePhoneHarness, renderHomePhone } from './homePhoneTestKit';
import { panelOf } from './homePhoneFixtures';

installHomePhoneHarness();

// The Overview's desk-only line says where Customise is and now names the way there: a link to the
// Layout choice in System (ADR-0135 D6). The sentence itself is pinned in HomePhone.test.tsx and
// stays a separate element. Mocked at fetch; every name is synthetic.

describe('the Overview\'s desk-only note', () => {
    it('keeps its sentence and adds a link to the Layout choice, a 44 px target', async () => {
        homeStub();
        renderHomePhone();
        await panelOf(/^Cash flow/);

        const sentence = screen.getByText('Customise the Overview on the desktop layout.');
        expect(sentence.tagName).toBe('P');

        const link = screen.getByRole('link', { name: 'Change the layout in System, Appearance →' });
        expect(link).toHaveAttribute('href', '/system?tab=appearance');
        expect(link).toHaveClass('min-h-control-44px');
        // The link is not part of the sentence's element.
        expect(sentence).not.toContainElement(link);
    });
});
