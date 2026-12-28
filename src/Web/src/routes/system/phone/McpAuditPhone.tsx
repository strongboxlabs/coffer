import { useId, useRef, useState } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';

import { MCP_STATUS_UI, useMcpAudit } from '../useMcpAudit';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * System, MCP, the AI write activity on a phone (ADR-0135 D1; ADR-0081 D3, ADR-0086): who ran which
 * write tool and when, as two-line rows. The first line is the tool, with the desktop's mark for an
 * outcome that is not ok, and the time; the second is what the desktop's row holds under them, the
 * person, the arguments and a refusal's message, wrapped where the desktop cuts it short. Clear log
 * purges the log at once for everyone, behind a confirm sheet.
 */
export function McpAuditPhone() {
    const { query, entries, clear } = useMcpAudit();
    const [clearOpen, setClearOpen] = useState(false);
    // Clear log empties the list and goes with it: focus goes to the list itself, which has no add control.
    const listRef = useRef<HTMLDivElement | null>(null);
    const headingId = useId();
    return (
        <section className="space-y-3">
            <header className="space-y-2">
                <div className="space-y-1">
                    <h2 id={headingId} className="text-base font-semibold">AI write activity</h2>
                    <p className={NOTE}>
                        Every change an AI client made through the MCP write tools. Kept for 180
                        days, then removed automatically.
                    </p>
                </div>
                {entries && entries.length > 0 ? (
                    <Button variant="secondary" size="touch" className="w-full" onClick={() => setClearOpen(true)}>
                        Clear log
                    </Button>
                ) : null}
            </header>
            <Panel
                ref={listRef}
                role="group"
                aria-labelledby={headingId}
                tabIndex={-1}
                className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                <PanelBody>
                    {query.isPending ? (
                        <p className="text-base text-text-muted">Loading…</p>
                    ) : query.isError ? (
                        <p className="text-base text-text-muted">
                            Couldn&rsquo;t load the activity log — make sure MCP is enabled above.
                        </p>
                    ) : !entries || entries.length === 0 ? (
                        <p className="text-base text-text-muted">No AI writes recorded yet.</p>
                    ) : (
                        <ul className="divide-y divide-border">
                            {entries.map((e) => {
                                const ui = e.status === 'ok' ? null : MCP_STATUS_UI[e.status];
                                return (
                                    <li key={e.id} className="py-2">
                                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                            <span className="break-all text-base font-medium">
                                                {ui ? `${ui.marker} ` : ''}
                                                {e.toolName}
                                                {ui ? (
                                                    <span className={cn('ml-1 font-normal', NOTE)}>({ui.label})</span>
                                                ) : null}
                                            </span>
                                            <span className={cn('shrink-0', NOTE)}>
                                                {new Date(e.createdAt).toLocaleString()}
                                            </span>
                                        </div>
                                        <div className={cn('break-words', NOTE)}>
                                            {e.user}
                                            {e.arguments ? ` · ${e.arguments}` : ''}
                                            {(e.status === 'error' || e.status === 'cancelled') && e.result
                                                ? ` · ${e.result}`
                                                : ''}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                    {clear.isError && !clearOpen ? (
                        <p className={cn('mt-2 text-state-danger', PHONE_FIELD_TEXT.note)}>
                            {errorMessage(clear.error, 'Could not clear the log.')}
                        </p>
                    ) : null}
                </PanelBody>
            </Panel>

            <ConfirmDialog
                placement="sheet"
                open={clearOpen}
                title="Clear the AI write log?"
                body={(
                    <div className="space-y-2">
                        <p>Permanently removes every recorded MCP write. This can't be undone.</p>
                        {clear.isError ? (
                            <p role="alert" className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>
                                {errorMessage(clear.error, 'Could not clear the log.')}
                            </p>
                        ) : null}
                    </div>
                )}
                confirmLabel="Clear log"
                variant="danger"
                isConfirming={clear.isPending}
                fallbackFocusRef={listRef}
                onConfirm={() => clear.mutate(undefined, { onSuccess: () => setClearOpen(false) })}
                onCancel={() => setClearOpen(false)}
            />
        </section>
    );
}
