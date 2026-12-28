import { useQuery, useQueryClient } from '@tanstack/react-query';

import { clearMcpAudit, fetchMcpAudit, type McpInvocationStatus } from '@/lib/api';
import { useMutation } from '@/lib/mutation';

const AUDIT_KEY = ['admin-mcp-audit'] as const;

/**
 * How each lifecycle state (ADR-0086) reads in the log. `ok` is the silent
 * baseline (no marker); the other three are called out because they are the
 * outcomes an oversight log exists to surface: `pending` includes a call whose
 * process died before it could finalize (a visible unknown), and `cancelled` is
 * a client timeout/abort, distinct from a tool error.
 */
export const MCP_STATUS_UI: Record<
    Exclude<McpInvocationStatus, 'ok'>,
    { marker: string; label: string }
> = {
    error: { marker: '⚠', label: 'error' },
    cancelled: { marker: '⊘', label: 'cancelled' },
    pending: { marker: '⋯', label: 'pending' },
};

/**
 * The MCP write-tool audit (ADR-0081 D3): who ran which write tool, when, against which ledger, and
 * its lifecycle outcome (ADR-0086), read and cleared for the AI write activity section of either
 * layout. Kept for the configured retention window (default 180 days) then auto-pruned; Clear log
 * purges it now. When MCP is off the endpoint 404s and the page shows a hint.
 */
export function useMcpAudit() {
    const queryClient = useQueryClient();
    const query = useQuery({ queryKey: AUDIT_KEY, queryFn: () => fetchMcpAudit(100), retry: false });
    const clear = useMutation({
        mutationFn: () => clearMcpAudit(),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: AUDIT_KEY }),
    });
    return { query, entries: query.data, clear };
}
