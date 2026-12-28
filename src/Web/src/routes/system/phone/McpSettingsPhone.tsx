import { Button } from '@/components/ui/Button';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PendingScope } from '@/components/ui/pending';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';

import { CopyBlock } from '../../ledgers/phone/CopyBlock';
import { useMcpSetting } from '../useMcpSetting';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * System, MCP, the server panel on a phone (ADR-0135 D1): the desktop's panel in its words, drawn
 * as the desktop draws it, a status line with a full-width Enable or Disable button (not a switch),
 * the address in a wrapping mono block with Copy, and the AI writes button with its red warning. Both
 * buttons write one setting, each built from the last one read (`useMcpSetting`), so a press of either
 * holds both until its save has landed (one pending group).
 */
export function McpSettingsPhone() {
    const { query, mutation, setting, pendingRestart, toggleMcp, toggleWrites } = useMcpSetting();
    return (
        <section className="space-y-3">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">MCP server</h2>
                <p className={NOTE}>
                    Lets AI clients (Claude, Gemini) read your financial reports over an
                    authenticated connection — and, if you enable AI writes below, make
                    AI-assisted edits. Off by default. Enabling MCP takes effect after the
                    server restarts; the AI-writes switch takes effect immediately.
                </p>
            </header>
            <PendingScope>
                <Panel>
                    <PanelBody>
                        {query.isPending ? (
                            <p className="text-base text-text-muted">Loading…</p>
                        ) : query.isError || !setting ? (
                            <p className="text-base text-state-danger">
                                {errorMessage(query.error, 'Could not load the MCP setting.')}
                            </p>
                        ) : (
                            <div className="space-y-3">
                                <div className="space-y-3">
                                    <p className="text-base">
                                        <span className="font-medium">
                                            MCP is {setting.active ? 'running' : 'stopped'}
                                        </span>
                                        {setting.active !== setting.enabled ? (
                                            <span className="text-text-muted">
                                                {' '}· will be {setting.enabled ? 'enabled' : 'disabled'} after restart
                                            </span>
                                        ) : null}
                                    </p>
                                    <Button
                                        size="touch"
                                        className="w-full"
                                        onClick={toggleMcp}
                                        disabled={setting.configForced}
                                        pending={mutation.isPending}
                                    >
                                        {setting.enabled ? 'Disable MCP' : 'Enable MCP'}
                                    </Button>
                                </div>

                                {pendingRestart ? (
                                    <p className={cn('rounded-md bg-state-warning-soft px-3 py-2 text-text', PHONE_FIELD_TEXT.note)}>
                                        Saved. Restart the API for this to take effect.
                                    </p>
                                ) : null}

                                {setting.configForced ? (
                                    <p className={NOTE}>
                                        MCP is forced on by configuration
                                        (<code>COFFER_API__Mcp__Enabled</code>); this toggle can't disable it.
                                    </p>
                                ) : null}

                                {/* The address to paste into a client. Shown only while MCP is
                                    actually running: an address for a server that isn't
                                    answering is an invitation to debug the wrong thing. */}
                                {setting.active && setting.publicUrl ? (
                                    <div className="space-y-2 border-t border-border pt-3">
                                        <div className="text-base font-medium">Connect a client to</div>
                                        <CopyBlock
                                            value={`${setting.publicUrl}/mcp`}
                                            label="MCP address"
                                            unsupportedNote="Couldn't reach the clipboard — select the address and copy it manually."
                                        />
                                    </div>
                                ) : null}

                                {/* Write tools (ADR-0068): a second, narrower opt-in, only meaningful while MCP is on. */}
                                {setting.enabled ? (
                                    <div className="space-y-3 border-t border-border pt-3">
                                        <div className="space-y-3">
                                            <p className="text-base font-medium">
                                                AI writes are {setting.writesActive ? 'enabled' : 'disabled'}
                                            </p>
                                            <Button
                                                variant={setting.writesEnabled ? 'secondary' : 'primary'}
                                                size="touch"
                                                className="w-full"
                                                onClick={toggleWrites}
                                                disabled={setting.writesConfigForced}
                                                pending={mutation.isPending}
                                            >
                                                {setting.writesEnabled ? 'Disable AI writes' : 'Enable AI writes'}
                                            </Button>
                                        </div>

                                        {setting.writesEnabled ? (
                                            <p className="rounded-md border-2 border-state-danger bg-state-danger-soft px-3 py-2 text-sm font-semibold text-state-danger">
                                                ⚠ AI writes are ON. A connected AI agent can <strong>modify, merge,
                                                reclassify, and delete</strong> your accounts, securities,
                                                categories, and transactions — in bulk. There is no per-change
                                                confirmation. You are responsible for reviewing what you ask it to
                                                do; take a snapshot first if you want a restore point. Turn this
                                                off when you're done cleaning up.
                                            </p>
                                        ) : null}
                                        {setting.writesEnabled ? (
                                            <p className={NOTE}>
                                                The AI reads payee names and memos exactly as your bank sent
                                                them, and a crafted one could try to steer it. While writes are
                                                on, a crafted payee could get it to change data; off, it can
                                                only read.
                                            </p>
                                        ) : (
                                            <p className={NOTE}>
                                                Off by default. When on, MCP also exposes mutating tools (set /
                                                merge / delete / recategorize / convert) for AI-assisted cleanup.
                                            </p>
                                        )}

                                        {setting.writesConfigForced ? (
                                            <p className={NOTE}>
                                                AI writes are forced on by configuration
                                                (<code>COFFER_API__Mcp__WritesEnabled</code>).
                                            </p>
                                        ) : null}
                                    </div>
                                ) : null}

                                {mutation.isError ? (
                                    <p className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>
                                        {errorMessage(mutation.error, 'Could not save the setting.')}
                                    </p>
                                ) : null}
                            </div>
                        )}
                    </PanelBody>
                </Panel>
            </PendingScope>
        </section>
    );
}
