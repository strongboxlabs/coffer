import type { AdminUser } from '@/lib/api';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

/** The small word beside a user's name (Admin, Disabled), in the desktop's colours. */
export function UserBadge({ tone, children }: { tone: 'accent' | 'danger'; children: string }) {
    return (
        <span
            className={cn(
                'rounded px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide',
                tone === 'accent' ? 'bg-accent/15 text-accent' : 'bg-state-danger/15 text-state-danger',
            )}
        >
            {children}
        </span>
    );
}

/** The kebab glyph at the right of a card the whole of which is the target. */
export function KebabGlyph() {
    return (
        <svg width={14} height={14} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className="flex-none text-text-muted">
            <circle cx="8" cy="3" r="1.4" />
            <circle cx="8" cy="8" r="1.4" />
            <circle cx="8" cy="13" r="1.4" />
        </svg>
    );
}

/** The one line under the name: the username and the ledger count, as the desktop prints them. */
export function UserLine({ user }: { user: AdminUser }) {
    return (
        <div className={cn('break-words text-text-muted', PHONE_FIELD_TEXT.note)}>
            {user.username ?? '—'} · {user.ledgerCount} ledger(s)
        </div>
    );
}
