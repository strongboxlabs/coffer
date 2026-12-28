import { useRef } from 'react';

import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';

import { DesktopOnlyNote } from '../../ledgers/phone/DesktopOnlyNote';
import { KeyValueRow } from '../../ledgers/phone/KeyValueRow';
import { OnceShownSecretSheet } from '../../ledgers/phone/OnceShownSecretSheet';
import { useMasterKey } from '../useMasterKey';

/**
 * System, Encryption on a phone (ADR-0135 D1): which key the install runs, Show key, and a desk-only
 * note where the desktop rotates the key (ADR-0135 D6). It reads and reveals through the same hook as
 * the desktop panel (`useMasterKey`).
 *
 * Show key runs the passkey step-up first, and only then opens the key in a once-shown sheet
 * (ADR-0135, once-shown sheets): full height, no Close, Back and Escape and the backdrop refused, one
 * docked Hide. Hiding closes the sheet and drops the key; the page can show it again, which asks for a
 * passkey again. Nothing is stored, logged or put in the address.
 *
 * Rotate is not drawn: it restarts the server and mints a key the operator must save, and it stays on
 * the desktop layout. A rotation someone else started is not drawn either: no read answers for it
 * (the status read carries only the key id, the fingerprint and the path), and this change adds no API.
 */
export function EncryptionPhone() {
    const { statusQuery, status, reveal, revealed, hasRevealed, copied, copyKey, hide } = useMasterKey();
    // Where focus goes when the sheet closes and the button it opened from is the one to take it back.
    const showRef = useRef<HTMLButtonElement | null>(null);

    return (
        <section className="space-y-3">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">Master key</h2>
                <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                    Wraps this install's sealed secrets — bank-feed tokens, the stored
                    backup passphrase, the Google Drive connection, and a private fork's
                    upgrade token. It is what carries
                    those to another install; your ledger data, passkeys, and backups do
                    not depend on it. Back it up somewhere separate from the server.
                </p>
            </header>

            <Panel>
                <PanelBody>
                    {statusQuery.isPending ? (
                        <p className="text-sm text-text-muted">Loading…</p>
                    ) : statusQuery.isError || !status ? (
                        <p className="text-sm text-state-danger">
                            {errorMessage(statusQuery.error, 'Could not load the master key status.')}
                        </p>
                    ) : (
                        <div className="space-y-4">
                            {/* ---- status: metadata only, no key material ---- */}
                            <div>
                                <KeyValueRow label="Key id" mono>{status.kekId}</KeyValueRow>
                                <KeyValueRow label="Fingerprint" mono stacked>{status.fingerprint}</KeyValueRow>
                            </div>
                            <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                The fingerprint identifies the key without revealing it — use it to
                                check whether a backup was sealed under this same key.
                            </p>

                            {/* ---- reveal ---- */}
                            <div className="space-y-2 border-t border-border pt-4">
                                <p className="text-sm font-medium">Show the key</p>
                                <Button
                                    ref={showRef}
                                    variant="secondary"
                                    size="touch"
                                    className="w-full"
                                    onClick={() => reveal.mutate()}
                                    pending={reveal.isPending}
                                    pendingLabel="Confirming…"
                                >
                                    {hasRevealed ? 'Show again' : 'Show key'}
                                </Button>
                                <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                    Asks for your passkey first. Your session alone isn't enough —
                                    this confirms you're at the keyboard right now.
                                </p>
                                {reveal.isError ? (
                                    <p className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>
                                        {errorMessage(reveal.error, 'Could not show the key.')}
                                    </p>
                                ) : null}
                            </div>

                            {/* ---- rotate: the desktop layout's ---- */}
                            <div className="space-y-2 border-t border-border pt-4">
                                <p className="text-sm font-medium">Rotate the key</p>
                                <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                    Generates a new key and moves every stored secret onto it. Your data
                                    isn't re-encrypted and nothing is lost. It checks first and stops
                                    before changing anything if something can't be read. The previous key
                                    is kept alongside the new one, so a mistake is reversible, and the
                                    server restarts to pick it up.
                                </p>
                                <DesktopOnlyNote sentence="Rotate the key on the desktop layout." />
                            </div>
                        </div>
                    )}
                </PanelBody>
            </Panel>

            {revealed !== null ? (
                <OnceShownSecretSheet
                    title="Master key"
                    doneLabel="Hide"
                    onDone={hide}
                    fallbackFocusRef={showRef}
                >
                    <div className="space-y-2 rounded border border-accent bg-accent-soft p-3">
                        <p className="text-xs font-semibold text-accent-soft-text">
                            Master key — save it somewhere safe
                        </p>
                        <code className="block select-all break-all font-mono text-sm text-text">{revealed}</code>
                        {/* Where it lives, shown at the one moment it's actionable. Labelled as an
                            in-container path because it is one. */}
                        {status ? (
                            <p className={cn('text-accent-soft-text', PHONE_FIELD_TEXT.note)}>
                                Stored in the container at{' '}
                                <code className="break-all">{status.path}</code>
                            </p>
                        ) : null}
                        <Button
                            variant="secondary"
                            size="touch"
                            className="w-full"
                            onClick={() => copyKey(revealed)}
                        >
                            {copied ? 'Copied' : 'Copy'}
                        </Button>
                    </div>
                </OnceShownSecretSheet>
            ) : null}
        </section>
    );
}
