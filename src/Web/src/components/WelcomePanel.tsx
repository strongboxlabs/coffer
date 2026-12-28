import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { useFieldText } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { CopyBlock } from '@/routes/ledgers/phone/CopyBlock';

/** The phone's body paragraphs run 13px on a 1.4 line, a little looser than a note's 1.3. */
const PHONE_BODY_LEADING = 'leading-[1.4]';

interface WelcomePanelProps {
    /** The install's master key, base64, from the one-time setup response. */
    keyBase64: string;
    /** Leave the welcome screen for the ledger hub. */
    onContinue: () => void;
    /**
     * The phone's drawing: the key in a wrapping block with Copy and Download stacked at 48px and
     * Get started at 48px, the words unchanged. Off by default: the desktop's drawing is unchanged.
     */
    touch?: boolean;
}

/**
 * Post-setup welcome screen (ADR-0095, amending ADR-0092 D2).
 *
 * The master key does not belong as the last **step of setup**, behind its own
 * acknowledgement checkbox and a "Finish setup" button, for two reasons. It cannot
 * be *explained* at that moment — there are no sealed secrets yet, no bank feed, no
 * backup passphrase, no Drive connection, and no backup to restore anywhere, so the
 * operator would be asked to file away a secret that currently protects nothing. And
 * gating progress on it ranks it alongside the recovery codes, which are one-time and
 * genuinely unrecoverable, when losing this key costs three re-establishable secrets
 * and no data at all.
 *
 * So setup ends at the recovery codes — one thing to save, the one that cannot
 * be recovered — and this screen follows it. Here the key comes with the reason it
 * exists and next to the thing that actually makes recovery work: a backup and its
 * passphrase. No checkbox: this is advice at the moment it is true, and the key stays
 * viewable under System → Encryption, so a gate would be theatre.
 *
 * Setup creates no ledger (ADR-0115 D2), so the last next step is always the
 * same: create, add a Demo, or import, from the hub.
 */
export function WelcomePanel({ keyBase64, onContinue, touch = false }: WelcomePanelProps) {
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'unsupported'>('idle');
    // The surrounding layout's text for notes: 13px in the phone's public frame, empty on the desktop.
    const { note } = useFieldText();

    async function handleCopy() {
        try {
            await navigator.clipboard.writeText(keyBase64);
            setCopyState('copied');
        } catch {
            setCopyState('unsupported');
        }
    }

    function handleDownload() {
        // Client-side only — the key came from the server, but generating the file
        // needs no round-trip and shouldn't have one.
        //
        // Mirrors RecoveryCodes.handleDownload exactly, and the two details that look
        // superfluous are not: the anchor must be IN the document for Firefox to
        // honour the click, and the object URL must outlive the click for Safari, or
        // the download is cancelled before the handler resolves.
        const blob = new Blob([`${keyBase64}\n`], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'coffer-master-key.txt';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        requestAnimationFrame(() => URL.revokeObjectURL(url));
    }

    return (
        <section aria-labelledby="welcome-heading" className="space-y-6">
            <h2 id="welcome-heading" className="text-lg font-semibold">
                You're set up
            </h2>

            <div className="space-y-3">
                <h3 className="text-sm font-semibold">Save your master key</h3>
                <p className={cn('text-sm text-text-muted', note, touch && PHONE_BODY_LEADING)}>
                    This install generated a key that wraps the secrets it seals —
                    bank-feed connections, your backup passphrase, and Google Drive.
                    Keeping a copy means those come across if you ever move to another
                    machine. Your ledger data, your passkeys and your backups do{' '}
                    <strong>not</strong> depend on it: a backup decrypts under its own
                    passphrase, so losing this key costs you three reconnections, not
                    your books.
                </p>

                {touch ? (
                    <CopyBlock
                        value={keyBase64}
                        label="Master key"
                        copyLabel="Copy to clipboard"
                        unsupportedNote="Clipboard unavailable — copy it manually above."
                    >
                        <Button type="button" variant="secondary" size="touch" className="w-full" onClick={handleDownload}>
                            Download .txt
                        </Button>
                    </CopyBlock>
                ) : (
                    <>
                        <code
                            aria-label="Master key"
                            className="block select-all break-all rounded border border-border bg-surface-muted p-4 font-mono text-sm text-text"
                        >
                            {keyBase64}
                        </code>

                        <div className="flex flex-wrap items-center gap-3">
                            <Button type="button" variant="secondary" onClick={handleCopy}>
                                {copyState === 'copied' ? 'Copied' : 'Copy to clipboard'}
                            </Button>
                            <Button type="button" variant="secondary" onClick={handleDownload}>
                                Download .txt
                            </Button>
                            {copyState === 'unsupported' ? (
                                <span role="status" className="text-sm text-text-muted">
                                    Clipboard unavailable — copy it manually above.
                                </span>
                            ) : null}
                        </div>
                    </>
                )}

                <p className={cn('text-xs text-text-muted', note)}>
                    Not urgent, and not a last chance — it's on the server and you can
                    read it again under System → Encryption after confirming with your
                    passkey. Keep a copy elsewhere, though: a server you've lost can't
                    show it to you.
                </p>
            </div>

            <div className="space-y-2 border-t border-border pt-4">
                <h3 className="text-sm font-semibold">Then set up backups</h3>
                <p className={cn('text-sm text-text-muted', note, touch && PHONE_BODY_LEADING)}>
                    This is the one that protects your data. Under{' '}
                    <strong>System → Backups</strong>, set a passphrase and turn on the
                    daily schedule, then download an artifact to keep off this machine.
                    A backup file plus its passphrase is all a restore needs — on this
                    install or a new one.
                </p>
            </div>

            <div className="space-y-2 border-t border-border pt-4">
                <h3 className="text-sm font-semibold">Add your first ledger</h3>
                <p className={cn('text-sm text-text-muted', note, touch && PHONE_BODY_LEADING)}>
                    Create an empty ledger, add a Demo ledger to look around first, or
                    import a Moneydance export to bring your history across with
                    accounts, splits, investment lots and cost basis intact.
                </p>
            </div>

            <Button
                type="button"
                size={touch ? 'touch' : undefined}
                className={touch ? 'w-full' : undefined}
                onClick={onContinue}
            >
                Get started
            </Button>
        </section>
    );
}
