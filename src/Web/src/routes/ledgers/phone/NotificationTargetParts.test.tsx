import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import type { NotificationSubscriber } from '@/lib/types';

import { TargetCard } from './NotificationTargetParts';

// A delivery target's card on a phone (ADR-0135, shared phone pieces). Every name is synthetic.

const target: NotificationSubscriber = {
    id: 'target-a',
    subscriberKey: 'message-a',
    displayName: 'Message target A',
    isEnabled: true,
    minSeverity: 'warning',
    topics: null,
    lastSuccessAt: '2026-12-25T07:00:00Z',
    lastFailureAt: null,
    lastError: null,
    consecutiveFailures: 0,
    monitors: null,
};

describe('TargetCard', () => {
    it('draws Remove as the large secondary button with its own side padding, as the register of targets draws it', () => {
        render(<TargetCard target={target} detail="at warning and above" onRemove={() => {}} />);

        const remove = screen.getByRole('button', { name: 'Remove' });
        expect(remove).toHaveClass('h-control-44px', 'px-8', 'shrink-0');
        expect(remove).not.toHaveClass('px-4');
    });

    it('puts the key on its own line under the name, so a hyphenated key does not break inside its brackets', () => {
        render(<TargetCard target={target} detail="at warning and above" />);

        const key = screen.getByText('(message-a)');
        expect(key).toHaveClass('block', 'text-text-muted');
        expect(key.parentElement).toHaveTextContent('Message target A (message-a)');
    });

    it('draws no Remove when the caller gives none', () => {
        render(<TargetCard target={target} detail="at warning and above" />);

        expect(screen.getByText('Message target A')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    });
});
