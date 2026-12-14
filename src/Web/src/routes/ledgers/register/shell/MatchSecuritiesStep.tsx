import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchSecurities } from '@/lib/api';
import type { OfxPreviewSecurity, OfxSecurityMapping, SecuritySummary } from '@/lib/types';
import { errorMessage } from '@/lib/errorMessage';
import { ActionFooter } from '@/components/ui/ActionFooter';
import { Button } from '@/components/ui/Button';
import { SecurityField } from '../../investment-edit/fields/SecurityField';
import { AddSecurityDialog } from '../../components/AddSecurityDialog';
import { mappingsToSend, valueFor, type SecurityChoices } from './securityMatching';

/**
 * The OFX import dialog's "Match securities" step (FU-023): one decision per security
 * the file references, made before the rows land instead of one trip through the
 * editor per security. The choices become `provider_security_mappings` rows on import
 * (ADR-0038), so every row of a matched security resolves on its next read.
 *
 * A security the user skips keeps today's behaviour: its rows resolve in the editor.
 * The suggestion and send rules live in `securityMatching.ts`.
 */

const labelOf = (s: SecuritySummary) => (s.ticker ? `${s.ticker} · ${s.name}` : s.name);

const titleOf = (s: OfxPreviewSecurity) =>
    s.name ?? s.ticker ?? s.providerSecurityId;

export function MatchSecuritiesStep({
    ledgerId, securities, transactionCount, choices, onChoose,
    importing, importError, onBack, onCancel, onImport,
}: {
    ledgerId: string;
    securities: readonly OfxPreviewSecurity[];
    /** The chosen block's transaction count, for the Import button. */
    transactionCount: number;
    choices: SecurityChoices;
    /** A security id, or null to skip. */
    onChoose: (providerSecurityId: string, securityId: string | null) => void;
    importing: boolean;
    importError: string | null;
    onBack: () => void;
    onCancel: () => void;
    onImport: (mappings: OfxSecurityMapping[]) => void;
}) {
    const queryClient = useQueryClient();
    const ledger = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
    });
    const [creating, setCreating] = useState<OfxPreviewSecurity | null>(null);
    const list = ledger.data ?? [];
    const waiting = ledger.isPending;

    return (
        <>
            <div className="relative min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                <p className="text-sm text-text-muted">
                    Match each security in the file to one of yours, so its transactions
                    land linked to it. A security you skip is matched later, when you
                    review its transactions.
                </p>
                {ledger.isError ? (
                    <p role="alert" className="text-xs text-state-danger">
                        {errorMessage(ledger.error, 'Could not load your securities.')}{' '}
                        You can still import and match them later.
                    </p>
                ) : null}
                {waiting ? (
                    <p className="text-sm text-text-muted" role="status">Loading your securities…</p>
                ) : (
                    <ul className="space-y-2">
                        {securities.map((s) => {
                            const { id, suggestion } = valueFor(s, choices, list);
                            const mapped = s.mappedSecurityId === null
                                ? null
                                : list.find((l) => l.id === s.mappedSecurityId) ?? null;
                            const touched = choices[s.providerSecurityId] !== undefined;
                            return (
                                <li
                                    key={s.providerSecurityId}
                                    className="space-y-2 rounded border border-border px-3 py-2"
                                >
                                    <div className="flex items-baseline justify-between gap-3">
                                        <span className="min-w-0 truncate text-sm font-medium">
                                            {s.ticker !== null ? `${s.ticker} · ` : ''}{titleOf(s)}
                                        </span>
                                        <span className="shrink-0 font-mono text-xs tabular-nums text-text-muted">
                                            {s.transactionCount} txn{s.transactionCount === 1 ? '' : 's'}
                                        </span>
                                    </div>
                                    {s.cusip !== null ? (
                                        <p className="font-mono text-xs text-text-subtle">CUSIP {s.cusip}</p>
                                    ) : null}
                                    {s.mappedSecurityId !== null ? (
                                        <p className="text-xs text-text-muted">
                                            Already matched to{' '}
                                            <strong>{mapped !== null ? labelOf(mapped) : 'a security of yours'}</strong>.
                                            Nothing to do.
                                        </p>
                                    ) : (
                                        <>
                                            <SecurityField
                                                securities={list}
                                                valueId={id}
                                                onChangeId={(next) => onChoose(s.providerSecurityId, next)}
                                                label={`Match ${titleOf(s)}`}
                                                hideLabel
                                            />
                                            {suggestion !== null && !touched ? (
                                                <p className="text-xs text-text-muted">
                                                    Suggested: exact {suggestion.by === 'cusip' ? 'CUSIP' : 'ticker'} match.
                                                    Change it or skip it if it is wrong.
                                                </p>
                                            ) : null}
                                            {id === null ? (
                                                <p className="text-xs text-text-subtle">
                                                    No match chosen: its transactions are matched when you review them.
                                                </p>
                                            ) : null}
                                            <div className="flex gap-2">
                                                <Button
                                                    type="button"
                                                    variant="secondary"
                                                    size="sm"
                                                    aria-label={`Create new security for ${titleOf(s)}`}
                                                    onClick={() => setCreating(s)}
                                                >
                                                    Create new
                                                </Button>
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    aria-label={`Skip ${titleOf(s)}`}
                                                    onClick={() => onChoose(s.providerSecurityId, null)}
                                                >
                                                    Skip
                                                </Button>
                                            </div>
                                        </>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                )}
                {importError !== null ? (
                    <p role="alert" className="text-xs text-state-danger">{importError}</p>
                ) : null}
            </div>
            <ActionFooter
                className="shrink-0 border-t border-border bg-surface-muted/30 px-4 py-2"
                tertiary={{ label: '← Back', onClick: onBack }}
                cancel={{ label: 'Cancel', onClick: onCancel }}
                confirm={{
                    label: `Import ${transactionCount} txn${transactionCount === 1 ? '' : 's'} →`,
                    onClick: () => onImport(mappingsToSend(securities, choices, list)),
                    pending: importing || waiting,
                    pendingLabel: importing ? 'Importing…' : 'Loading…',
                }}
            />

            {creating !== null ? (
                <AddSecurityDialog
                    ledgerId={ledgerId}
                    initialTicker={creating.ticker ?? undefined}
                    initialName={creating.name ?? creating.ticker ?? undefined}
                    initialCusip={creating.cusip ?? undefined}
                    onClose={() => setCreating(null)}
                    onCreated={(securityId) => {
                        const provider = creating.providerSecurityId;
                        setCreating(null);
                        // The picker's list has to hold the new security before the
                        // choice can show it.
                        void queryClient
                            .invalidateQueries({ queryKey: ['securities', ledgerId] })
                            .then(() => onChoose(provider, securityId));
                    }}
                />
            ) : null}
        </>
    );
}
