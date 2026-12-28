import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { FieldTextContext, NO_FIELD_TEXT, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';

import { WelcomePanel } from './WelcomePanel';

// The welcome panel's phone drawing (ADR-0135): the key in a wrapping block with Copy and Download
// stacked at 48px, Get started at 48px. The default drawing is pinned by WelcomePanel.test.tsx, which
// is not edited. The key is synthetic.

const KEY = 'Zm9vYmFyYmF6cXV1eGZvb2JhcmJhenF1dXhmb28xMjM=';

describe('WelcomePanel touch', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('draws Copy and Download as full-width 48px buttons and keeps the key whole in a wrapping block', () => {
        render(<WelcomePanel keyBase64={KEY} onContinue={vi.fn()} touch />);

        const key = screen.getByLabelText('Master key');
        expect(key).toHaveTextContent(KEY);
        expect(key).toHaveClass('break-all');
        for (const name of ['Copy to clipboard', 'Download .txt', 'Get started']) {
            expect(screen.getByRole('button', { name })).toHaveClass('h-control-48px', 'w-full');
        }
    });

    it('copies the key and says "Copied", as the default drawing does', async () => {
        const user = userEvent.setup();
        const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        render(<WelcomePanel keyBase64={KEY} onContinue={vi.fn()} touch />);

        await user.click(screen.getByRole('button', { name: 'Copy to clipboard' }));

        expect(writeText).toHaveBeenCalledWith(KEY);
        expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    });

    it('says so, in the desktop\'s words, when the clipboard cannot be reached', async () => {
        const user = userEvent.setup();
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('NotAllowedError'));
        render(<WelcomePanel keyBase64={KEY} onContinue={vi.fn()} touch />);

        await user.click(screen.getByRole('button', { name: 'Copy to clipboard' }));

        expect(await screen.findByRole('status')).toHaveTextContent('Clipboard unavailable — copy it manually above.');
    });

    it('downloads the key as the default drawing does', async () => {
        const createObjectURL = vi.fn(() => 'blob:mock');
        vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        render(<WelcomePanel keyBase64={KEY} onContinue={vi.fn()} touch />);

        await userEvent.setup().click(screen.getByRole('button', { name: 'Download .txt' }));

        expect(createObjectURL).toHaveBeenCalledOnce();
        expect(click).toHaveBeenCalledOnce();
    });

    it('continues without a gate', async () => {
        const onContinue = vi.fn();
        render(<WelcomePanel keyBase64={KEY} onContinue={onContinue} touch />);

        await userEvent.setup().click(screen.getByRole('button', { name: 'Get started' }));

        expect(onContinue).toHaveBeenCalledOnce();
        expect(screen.queryByRole('checkbox')).toBeNull();
    });

    it('prints its four paragraphs at the phone field text\'s 13px, the "Not urgent" note included', () => {
        render(
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                <WelcomePanel keyBase64={KEY} onContinue={vi.fn()} touch />
            </FieldTextContext.Provider>,
        );

        for (const text of [/^This install generated a key/, /^Not urgent, and not a last chance/, /^This is the one that protects your data/, /^Create an empty ledger/]) {
            const paragraph = screen.getByText(text);
            expect(paragraph).toHaveClass('text-[0.8125rem]');
            expect(paragraph).not.toHaveClass('text-sm', 'text-xs');
        }
    });

    it('runs the three body paragraphs on a 1.4 line and the "Not urgent" note on the note\'s 1.3', () => {
        render(
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                <WelcomePanel keyBase64={KEY} onContinue={vi.fn()} touch />
            </FieldTextContext.Provider>,
        );

        for (const text of [/^This install generated a key/, /^This is the one that protects your data/, /^Create an empty ledger/]) {
            expect(screen.getByText(text)).toHaveClass('leading-[1.4]');
            expect(screen.getByText(text)).not.toHaveClass('leading-[1.3]');
        }
        expect(screen.getByText(/^Not urgent, and not a last chance/)).toHaveClass('leading-[1.3]');
    });

    it('keeps the desktop\'s 14px and 12px paragraphs where no layout asks for a note size', () => {
        render(
            <FieldTextContext.Provider value={NO_FIELD_TEXT}>
                <WelcomePanel keyBase64={KEY} onContinue={vi.fn()} />
            </FieldTextContext.Provider>,
        );

        expect(screen.getByText(/^This install generated a key/)).toHaveClass('text-sm');
        expect(screen.getByText(/^Not urgent, and not a last chance/)).toHaveClass('text-xs');
        expect(screen.getByText(/^This is the one that protects your data/)).toHaveClass('text-sm');
        expect(screen.getByText(/^Create an empty ledger/)).toHaveClass('text-sm');
    });

    it('does not draw the phone form by default', () => {
        render(<WelcomePanel keyBase64={KEY} onContinue={vi.fn()} />);

        expect(screen.getByRole('button', { name: 'Copy to clipboard' })).not.toHaveClass('w-full');
        expect(screen.getByRole('button', { name: 'Get started' })).not.toHaveClass('h-control-48px');
    });
});
