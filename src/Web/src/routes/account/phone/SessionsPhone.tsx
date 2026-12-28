import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { describeUserAgent } from '@/lib/userAgent';

import { useSessions } from '../useSessions';
import { SecuritySection } from './SecuritySection';
import { FAILURE, NOTE } from './securityText';

/**
 * Account security, Sessions on a phone (ADR-0135, Account security as one page; ADR-0013, ADR-0105 D3): one card per browser or
 * device signed in to the account, "<Browser> on <System>" with its two dates. The current one says
 * "This device" as the desktop does, accent text in medium weight and not a chip, in the place a Sign
 * out would be; every other card has its own Sign out at the touch height, and "Sign out other
 * sessions" ends them all. Protective, so no passkey tap.
 */
export function SessionsPhone() {
    const { sessionsQuery, sessions, ended, signOutMutation, signOutOneMutation, signOutError } = useSessions();

    return (
        <SecuritySection
            title="Sessions"
            description="The browsers and devices signed in to your account. Sign out any you don't recognise."
        >
            {sessionsQuery.isLoading ? (
                <p className="text-sm text-text-muted">Loading…</p>
            ) : sessionsQuery.isError ? (
                <p role="alert" className={FAILURE}>
                    {errorMessage(sessionsQuery.error, 'Could not load your sessions.')}
                </p>
            ) : (
                <ul aria-label="Sessions" className="space-y-2">
                    {sessions.map((s) => (
                        <li key={s.id} className="space-y-2 rounded border border-border p-3">
                            <div className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0 break-words text-base font-medium text-text">
                                    {describeUserAgent(s.userAgent)}
                                </span>
                                {s.current ? (
                                    <span className={cn('flex-none font-medium text-accent', PHONE_FIELD_TEXT.note)}>This device</span>
                                ) : null}
                            </div>
                            <div className={NOTE}>
                                <div>signed in {new Date(s.createdAt).toLocaleDateString()}</div>
                                <div>active {new Date(s.lastSeenAt).toLocaleString()}</div>
                            </div>
                            {s.current ? null : (
                                <Button
                                    type="button"
                                    variant="secondary"
                                    size="touch"
                                    className="w-full"
                                    pending={signOutOneMutation.isPending}
                                    onClick={() => signOutOneMutation.mutate(s.id)}
                                >
                                    Sign out
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
            )}

            <Button
                type="button"
                variant="secondary"
                size="touch"
                className="w-full"
                onClick={() => signOutMutation.mutate()}
                pending={signOutMutation.isPending}
                pendingLabel="Signing out…"
            >
                Sign out other sessions
            </Button>

            {ended !== null ? (
                <p role="status" className={NOTE}>
                    {ended === 0
                        ? 'There were no other sessions.'
                        : `Signed out ${ended} other session${ended === 1 ? '' : 's'}.`}
                </p>
            ) : null}
            {signOutError ? <p role="alert" className={FAILURE}>{signOutError}</p> : null}
        </SecuritySection>
    );
}
