import type { ReactNode } from 'react';

/**
 * One section of Account security on a phone: the desktop's panel (a heading, a line of what it is
 * for, then its content) as a card at the page's width (ADR-0135, Account security as one page). The sections stack in the
 * desktop's order; none of them is an index. Its text faces are `securityText`'s.
 */
export function SecuritySection({
    title,
    description,
    children,
}: {
    title: string;
    description: ReactNode;
    children: ReactNode;
}) {
    return (
        <section className="space-y-3 rounded border border-border bg-surface p-4">
            <header className="space-y-0.5">
                <h2 className="text-base font-semibold">{title}</h2>
                <p className="text-sm text-text-muted">{description}</p>
            </header>
            {children}
        </section>
    );
}
