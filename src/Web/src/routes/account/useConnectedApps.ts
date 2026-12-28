import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    ApiError,
    createMcpToken,
    fetchMcpTokens,
    fetchOAuthGrants,
    renameMcpToken,
    renameOAuthGrant,
    revokeMcpToken,
    revokeOAuthGrant,
    type IssuedMcpToken,
    type McpTokenSummary,
    type OAuthGrantSummary,
} from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useLayoutHold } from '@/lib/layoutMode';
import { useMutation } from '@/lib/mutation';

/** Which list a connection is in: a pasted token, or an app signed in through OAuth. */
export type ConnectionKind = 'token' | 'oauth';

/**
 * Account security, Connected apps (ADR-0063): mint, name and revoke the MCP bearer tokens an AI client
 * uses to reach `/mcp`, and name and revoke the apps the reader signed in through OAuth (FU-087), for
 * the section of either layout. The plaintext of a made token is shown exactly once, the same
 * once-only treatment as recovery codes: while it is on screen the layout is held, and dismissing it
 * (`dismissIssued`) drops every copy this hook made: the page's own state and the mutation's result,
 * which the client's mutation cache would otherwise keep for its garbage time (ADR-0135, the issued
 * token's lifetime in the mutation cache). When MCP is disabled for the deployment the token API isn't
 * mapped (404), which is a quiet "turned off" state (`mcpDisabled`), not an error. Where focus goes
 * after a row, a form or the token dialog goes is each drawing's own.
 */
export function useConnectedApps() {
    const queryClient = useQueryClient();
    const [name, setName] = useState('');
    const [issued, setIssued] = useState<IssuedMcpToken | null>(null);
    const [pendingRevoke, setPendingRevoke] = useState<McpTokenSummary | null>(null);

    const tokensQuery = useQuery({
        queryKey: ['mcp-tokens'],
        queryFn: fetchMcpTokens,
        // A 404 means MCP is disabled for this deployment — an expected state,
        // not a transient failure, so don't retry it.
        retry: (count, error) =>
            !(error instanceof ApiError && error.status === 404) && count < 3,
    });

    const mcpDisabled = tokensQuery.error instanceof ApiError && tokensQuery.error.status === 404;

    const createMutation = useMutation({
        mutationFn: () => createMcpToken(name.trim()),
        // The result is the once-shown token, and a mutation's result stays in the client's mutation
        // cache for its garbage time once nothing observes it. Zero drops it the moment the observer
        // lets go (dismissIssued's reset, or the page unmounting).
        gcTime: 0,
        // The list is read again without waiting on it: the create settles once
        // the token is issued. Awaiting it would keep the create pending through
        // the read, and the name field disabled with it while "Copy your token
        // now" is open, so a dialog closed before the read answered would have
        // no field to give focus to.
        onSuccess: (token) => {
            setName('');
            setIssued(token);
            void queryClient.invalidateQueries({ queryKey: ['mcp-tokens'] });
        },
    });

    const resetCreate = createMutation.reset;
    /** Done with the issued token: drops it from the page's state and from the mutation's result. */
    const dismissIssued = useCallback(() => {
        setIssued(null);
        resetCreate();
    }, [resetCreate]);

    useLayoutHold(issued !== null);

    const revokeMutation = useMutation({
        mutationFn: (id: string) => revokeMcpToken(id),
        onSuccess: async () => {
            setPendingRevoke(null);
            await queryClient.invalidateQueries({ queryKey: ['mcp-tokens'] });
        },
    });

    // Apps connected by signing in through OAuth rather than with a pasted token (FU-087).
    // Same 404 as the tokens when MCP is off; the tokens query already says so.
    const grantsQuery = useQuery({
        queryKey: ['oauth-grants'],
        queryFn: fetchOAuthGrants,
        retry: (count, error) =>
            !(error instanceof ApiError && error.status === 404) && count < 3,
    });
    const [pendingRevokeGrant, setPendingRevokeGrant] = useState<OAuthGrantSummary | null>(null);
    const revokeGrantMutation = useMutation({
        mutationFn: (id: string) => revokeOAuthGrant(id),
        onSuccess: async () => {
            setPendingRevokeGrant(null);
            await queryClient.invalidateQueries({ queryKey: ['oauth-grants'] });
        },
    });
    const grants = grantsQuery.data ?? [];
    const revokeGrantError = revokeGrantMutation.error
        ? errorMessage(revokeGrantMutation.error, 'Could not revoke the app.')
        : null;

    // Naming a connection: one row at a time, a token or a sign-in, so one state says which.
    const [renaming, setRenaming] = useState<{ kind: ConnectionKind; id: string } | null>(null);
    const renameMutation = useMutation({
        mutationFn: (v: { kind: ConnectionKind; id: string; name: string }) =>
            v.kind === 'token' ? renameMcpToken(v.id, v.name) : renameOAuthGrant(v.id, v.name),
        onSuccess: async (_, v) => {
            setRenaming(null);
            await queryClient.invalidateQueries({
                queryKey: [v.kind === 'token' ? 'mcp-tokens' : 'oauth-grants'],
            });
        },
    });
    const renameError = renameMutation.error
        ? errorMessage(renameMutation.error, 'Could not rename it.')
        : null;
    const resetRename = renameMutation.reset;
    /** Opens the naming of one connection, with the last refusal cleared. */
    const startRenaming = useCallback((kind: ConnectionKind, id: string) => {
        resetRename();
        setRenaming({ kind, id });
    }, [resetRename]);

    const tokens = tokensQuery.data ?? [];
    const serverUrl = `${window.location.origin}/mcp`;

    const createError = createMutation.error
        ? errorMessage(createMutation.error, 'Could not create the token.')
        : null;
    const revokeError = revokeMutation.error
        ? errorMessage(revokeMutation.error, 'Could not revoke the token.')
        : null;

    return {
        tokensQuery, tokens, mcpDisabled, serverUrl,
        name, setName, createMutation, createError, issued, dismissIssued,
        pendingRevoke, setPendingRevoke, revokeMutation, revokeError,
        grantsQuery, grants,
        pendingRevokeGrant, setPendingRevokeGrant, revokeGrantMutation, revokeGrantError,
        renaming, setRenaming, startRenaming, renameMutation, renameError,
    };
}
