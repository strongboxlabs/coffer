import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { KindStates } from './kindPhoneParts';

/** What a report body says before it has a figure: the empty sentence at the note size, a failure in one row. */

const noop = () => undefined;

describe('KindStates', () => {
    it('says an empty answer at the phone\'s 13px note size, muted', () => {
        render(
            <KindStates running={false} failed={false} error={null} onRetry={noop} emptyText="Nothing in this range.">
                <p>body</p>
            </KindStates>,
        );

        const sentence = screen.getByText('Nothing in this range.');
        expect(sentence).toHaveClass('text-[0.8125rem]', 'text-text-muted');
        expect(sentence.className).not.toContain('text-sm');
        expect(screen.queryByText('body')).toBeNull();
    });

    it('says a failure as the message at the left and a 48px Try again at the right, in one row', () => {
        render(
            <KindStates running={false} failed error={new Error('It broke.')} onRetry={noop} emptyText={null}>
                <p>body</p>
            </KindStates>,
        );

        const message = screen.getByRole('alert');
        const card = message.parentElement!;
        expect(card).toHaveClass('flex', 'items-center', 'justify-between');
        expect(card).not.toHaveClass('flex-col');
        const retry = screen.getByRole('button', { name: 'Try again' });
        expect(retry.parentElement).toBe(card);
        expect(retry).toHaveClass('h-control-48px', 'shrink-0');
        expect(message.compareDocumentPosition(retry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('draws nothing while the report runs, and the body when there is one', () => {
        const { rerender } = render(
            <KindStates running failed={false} error={null} onRetry={noop} emptyText={null}><p>body</p></KindStates>,
        );
        expect(screen.queryByText('body')).toBeNull();
        rerender(<KindStates running={false} failed={false} error={null} onRetry={noop} emptyText={null}><p>body</p></KindStates>);
        expect(screen.getByText('body')).toBeInTheDocument();
    });
});
