import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CopyBlock } from './CopyBlock';

// The copy block (ADR-0135): the string in wrapping mono, a 48px Copy under it that reads "Copy",
// then "Copied", and a sentence of the caller's when the clipboard cannot be reached. The strings are
// synthetic.

const VALUE = 'https://coffer.example.test/mcp';
const NOTE = 'Couldn\'t reach the clipboard — select the address and copy it manually.';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('CopyBlock', () => {
    it('draws the string in mono that wraps, named by its label, over a full-width 48px Copy', () => {
        render(<CopyBlock value={VALUE} label="Server URL" unsupportedNote={NOTE} />);

        const text = screen.getByLabelText('Server URL');
        expect(text).toHaveTextContent(VALUE);
        expect(text).toHaveClass('font-mono', 'break-all');
        expect(text).not.toHaveClass('truncate');
        expect(screen.getByRole('button', { name: 'Copy' })).toHaveClass('h-control-48px', 'w-full');
    });

    it('writes the string to the clipboard and says "Copied"', async () => {
        const user = userEvent.setup();
        const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        render(<CopyBlock value={VALUE} unsupportedNote={NOTE} />);

        await user.click(screen.getByRole('button', { name: 'Copy' }));

        expect(writeText).toHaveBeenCalledWith(VALUE);
        expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('says so in the caller\'s words when the clipboard refuses', async () => {
        const user = userEvent.setup();
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('NotAllowedError'));
        render(<CopyBlock value={VALUE} unsupportedNote={NOTE} />);

        await user.click(screen.getByRole('button', { name: 'Copy' }));

        expect(await screen.findByRole('status')).toHaveTextContent(NOTE);
        expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    });

    it('says so when the browser has no clipboard at all', async () => {
        const user = userEvent.setup();
        vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
        render(<CopyBlock value={VALUE} unsupportedNote={NOTE} />);

        await user.click(screen.getByRole('button', { name: 'Copy' }));

        expect(await screen.findByRole('status')).toHaveTextContent(NOTE);
    });

    it('reads "Copy" again when the string changes: "Copied" never describes another string', async () => {
        const user = userEvent.setup();
        vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        const { rerender } = render(<CopyBlock value={VALUE} unsupportedNote={NOTE} />);
        await user.click(screen.getByRole('button', { name: 'Copy' }));
        expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();

        rerender(<CopyBlock value="https://other.example.test/mcp" unsupportedNote={NOTE} />);

        expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
    });

    it('takes the desktop\'s longer word for the button and stacks further actions under it', () => {
        render(
            <CopyBlock value={VALUE} copyLabel="Copy to clipboard" unsupportedNote={NOTE}>
                <button type="button">Download .txt</button>
            </CopyBlock>,
        );

        const copy = screen.getByRole('button', { name: 'Copy to clipboard' });
        const download = screen.getByRole('button', { name: 'Download .txt' });
        expect(copy.nextElementSibling).toBe(download);
    });
});
