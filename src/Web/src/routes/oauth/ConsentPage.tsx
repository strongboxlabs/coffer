import { ActionFooter } from '@/components/ui/ActionFooter';
import { Button } from '@/components/ui/Button';
import { FIELD_LABEL_CLASS, useFieldText } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { usePublicPhone } from '../ledgers/phone/usePublicPhone';
import { PublicDesktopShell } from '../PublicDesktopShell';
import { PUBLIC_CARD_BODY } from '../publicCardBodies';
import { PUBLIC_PHONE_SENTENCE } from '../publicPhoneLink';
import { useConsentRequest } from './useConsentRequest';

/**
 * `/oauth/consent` — the OAuth authorization consent screen (ADR-0063 §D2).
 * Reached when /oauth/authorize finds an authenticated user but no prior consent
 * for the requesting client; the server redirects here preserving the OAuth
 * request in the query string, plus a single-use `consent_ticket`.
 *
 * What the page SHOWS comes from the server, looked up by that ticket: the name
 * the app registered with and the redirect it registered (ADR-0105 D5). Read from
 * the link, both would be chosen by whoever wrote the link — "Connect Claude…
 * sends results to localhost".
 *
 * Allow / Deny each POST the original OAuth parameters back to /oauth/authorize
 * (a server endpoint) with a `decision` and the ticket; the cookie rides the
 * same-origin POST. The server honours Allow only with the ticket it minted for
 * this user and this exact request (ADR-0105 D5). This is an authed route, so an anonymous
 * visitor is already bounced to /login by the route guard.
 *
 * The page is the desktop's shell around `ConsentCard`, the card body both layouts draw; the
 * request (ticket, what the server registered, the decision POST) is `useConsentRequest`'s.
 *
 * The signed-in shell around the page is `h-dvh overflow-hidden`, so the page scrolls in a
 * scroller of its own (ADR-0135, the consent page): a window shorter than the card would
 * otherwise cut the card, with Allow out of reach. The card stays centred when it fits.
 */
export function ConsentPage() {
    return (
        <div className="min-w-0 flex-1 overflow-y-auto">
            <PublicDesktopShell bodyClassName={PUBLIC_CARD_BODY.consent}>
                <ConsentCard />
            </PublicDesktopShell>
        </div>
    );
}

/** A desktop definition row: label and value on one line, wrapping once the list is narrower than 20rem. */
const WIDE_ROW = 'flex justify-between gap-3 @max-xs/consent:flex-wrap';
/** The value of such a row takes the whole line, under its label, in that narrow list. */
const UNDER_LABEL = '@max-xs/consent:basis-full';
/** A phone's host and client id: mono at 15px, a step under the 16px sentences around them. */
const PHONE_ID_TEXT = 'text-[0.9375rem]';

/**
 * The consent card's body, without its shell: expired, loading, or the request to decide on.
 *
 * On a phone (`PublicPhoneFrame`) the definition rows stack label over value, the request and the
 * scope box read at 16px, the host and the id at 15px in mono, the 11px lines print at 13px (the
 * warning in an amber box, the scope in mono), and Deny and Allow are the stacked footer's two
 * halves at 48px. On both layouts
 * the redirect host and the client id wrap in mono and are never cut: the end of a host says whose
 * it is.
 */
export function ConsentCard() {
    const { status, info, who, decide } = useConsentRequest();
    const phone = usePublicPhone();
    const { note, label } = useFieldText();

    if (status === 'expired') {
        return (
            <header className="space-y-1">
                <h1 className="text-lg font-semibold tracking-tight">This approval has expired</h1>
                <p className={cn('text-sm text-text-muted', phone && PUBLIC_PHONE_SENTENCE)}>
                    Approving an app only works from the screen Coffer shows you, for a few
                    minutes, once. Start connecting the app again from the app itself.
                </p>
            </header>
        );
    }

    if (status === 'loading' || !info) {
        return <p className={cn('text-sm text-text-muted', phone && PUBLIC_PHONE_SENTENCE)}>Loading…</p>;
    }

    const clientName = info.clientName?.trim() || 'An unnamed app';
    // DCR clients (mcp-remote) are granted the full read+write scope; the admin
    // "MCP writes" kill-switch (McpWriteGuard, ADR-0081) is what actually governs
    // whether writes execute — not the token's scope. So the copy reflects the
    // granted scope honestly (full vs read-only) instead of always claiming
    // read-only.
    const canWrite = info.scopes.includes('coffer.write');

    return (
        <>
            <header className={phone ? 'space-y-4' : 'space-y-1'}>
                <h1 className="text-lg font-semibold tracking-tight">
                    Connect {clientName} to Coffer?
                </h1>
                <p className={cn('text-sm text-text-muted', phone && PUBLIC_PHONE_SENTENCE)}>
                    {canWrite ? (
                        <>
                            <span className="font-medium text-text">{clientName}</span> is
                            requesting{' '}
                            <span className="font-medium text-text">full access</span> —
                            reading your data and, when writes are enabled, making changes
                            across your ledgers.
                        </>
                    ) : (
                        <>
                            <span className="font-medium text-text">{clientName}</span> is
                            requesting{' '}
                            <span className="font-medium text-text">read-only</span> access
                            to build reports across your ledgers.
                        </>
                    )}
                </p>
                <p
                    className={cn(
                        'text-[0.6875rem] text-text-subtle',
                        note,
                        // On a phone the warning is a callout: it is the line to read before Allow.
                        phone && 'rounded border border-state-warning/40 bg-state-warning-soft px-3 py-2 text-state-warning',
                    )}
                >
                    The name is the one the app gave itself. Check where it sends results
                    below before you allow it.
                </p>
            </header>

            <div className={cn('space-y-1.5 rounded border border-border bg-surface p-3 text-sm', phone && PUBLIC_PHONE_SENTENCE)}>
                <p className="text-text">
                    ✓ Read ledgers, transactions, categories, and investments.
                </p>
                {canWrite ? (
                    <p className="text-text">
                        ✓ Create, edit, and delete — subject to a global admin switch
                        for MCP writes, which is off by default.
                    </p>
                ) : (
                    <p className="text-text-muted">
                        ✗ No changes — it can't create, edit, or delete anything.
                    </p>
                )}
                {info.scopes.length > 0 ? (
                    <p className={cn('pt-1 text-[0.6875rem] text-text-subtle', note, phone && 'font-mono')}>
                        Scope: {info.scopes.join(', ')}
                    </p>
                ) : null}
            </div>

            {/* A host and a client id are long unbroken strings: they wrap anywhere and are never cut
                (the end of a host says whose it is). The phone stacks each label over its value so a
                value has the whole line; the desktop sets them side by side, and drops a value under
                its label where the card is narrow (the list's own width, a container query), so a value
                never shrinks to a column of single characters. */}
            <dl className={phone ? 'space-y-3 text-text-muted' : '@container/consent space-y-1 text-[0.6875rem] text-text-muted'}>
                <div className={phone ? 'flex flex-col gap-1' : WIDE_ROW}>
                    <dt className={phone ? cn(FIELD_LABEL_CLASS, label) : 'flex-none'}>Sends results to</dt>
                    <dd className={cn('min-w-0 break-all font-mono text-text', phone ? PHONE_ID_TEXT : UNDER_LABEL)}>{info.redirectHost}</dd>
                </div>
                <div className={phone ? 'flex flex-col gap-1' : WIDE_ROW}>
                    <dt className={phone ? cn(FIELD_LABEL_CLASS, label) : 'flex-none'}>Client ID</dt>
                    <dd className={cn('min-w-0 break-all font-mono', phone ? PHONE_ID_TEXT : UNDER_LABEL)}>{info.clientId}</dd>
                </div>
                {who ? (
                    <div className={phone ? 'flex flex-col gap-1' : 'flex justify-between gap-3'}>
                        <dt className={phone ? cn(FIELD_LABEL_CLASS, label) : undefined}>Signed in as</dt>
                        <dd className={cn('text-text', phone && PUBLIC_PHONE_SENTENCE)}>{who}</dd>
                    </div>
                ) : null}
            </dl>

            {phone ? (
                // The decision pair: Deny, then Allow, side by side at the touch size. Both stay the
                // desktop's form POST and full navigation (`decide`).
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Deny', onClick: () => decide('deny') }}
                    confirm={{ label: 'Allow', onClick: () => decide('allow') }}
                />
            ) : (
                <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" onClick={() => decide('deny')}>
                        Deny
                    </Button>
                    <Button type="button" onClick={() => decide('allow')}>
                        Allow
                    </Button>
                </div>
            )}
        </>
    );
}
