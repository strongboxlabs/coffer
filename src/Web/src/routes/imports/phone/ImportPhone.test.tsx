import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';

import { renderPage } from '../../ledgers/phone/pagePiecesTestKit';
import { ImportPhone } from './ImportPhone';

// The phone's Import page is a message (ADR-0135 D6). Its lead sentence is the page's content, so it is
// drawn in the text colour at 17px, not the muted 16px of a note.

describe('ImportPhone', () => {
    it('says the lead sentence in the text colour at 17px', async () => {
        await renderPage(<ImportPhone />);

        const sentence = await screen.findByText('Importing needs the export file from the computer that runs Moneydance.');
        expect(sentence).toHaveClass('text-[1.0625rem]', 'text-text');
        expect(sentence.className).not.toContain('text-text-muted');
        expect(sentence.className).not.toContain('text-base');
    });
});
