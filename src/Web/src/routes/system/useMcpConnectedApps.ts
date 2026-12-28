import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    fetchMcpClients,
    fetchMcpConnections,
    fetchMcpSetting,
    pruneMcpClients,
    renameMcpConnection,
    revokeMcpClient,
    revokeMcpConnection,
    type McpConnection,
} from '@/lib/api';
import { groupConnectedApps } from '@/lib/mcpConnectedApps';
import { useMutation } from '@/lib/mutation';

import { MCP_SETTING_KEY } from './useMcpSetting';

const CONNECTIONS_KEY = ['admin-mcp-connections'] as const;
const CLIENTS_KEY = ['admin-mcp-clients'] as const;

/** Row identity: a token id and an authorization id are different id spaces. */
export const connectionKey = (c: Pick<McpConnection, 'kind' | 'id'>) => `${c.kind}:${c.id}`;

/** A date as the connected apps list prints it. */
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString();

/** What the page does when a rename or a revoke has landed: close the form or the confirm it came from. */
export interface McpConnectedAppsDone {
    onRenamed?: () => void;
    onRevoked?: () => void;
}

/**
 * Every app that can reach the MCP server, with the live sign-ins made through it, and personal
 * tokens beside them (ADR-0113, amending ADR-0107 D1), read and written for the Connected apps
 * section of either layout. A registration is the app; a sign-in is one person's connection through
 * it. Revoke a sign-in to end only that person's access; disconnect an app to end every sign-in
 * through it; remove the apps nobody holds a live sign-in through. When MCP is off the endpoints 404
 * and the page shows a hint rather than an error. Admin-only; the endpoints are the boundary.
 */
export function useMcpConnectedApps({ onRenamed, onRevoked }: McpConnectedAppsDone = {}) {
    const queryClient = useQueryClient();
    const connectionsQuery = useQuery({ queryKey: CONNECTIONS_KEY, queryFn: fetchMcpConnections, retry: false });
    const clientsQuery = useQuery({ queryKey: CLIENTS_KEY, queryFn: fetchMcpClients, retry: false });
    const settingQuery = useQuery({ queryKey: MCP_SETTING_KEY, queryFn: fetchMcpSetting, retry: false });

    const invalidate = async () => {
        await queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY });
        await queryClient.invalidateQueries({ queryKey: CLIENTS_KEY });
    };

    const rename = useMutation({
        mutationFn: (v: { c: McpConnection; name: string }) =>
            renameMcpConnection(v.c.kind, v.c.id, v.name),
        onSuccess: async () => {
            onRenamed?.();
            await queryClient.invalidateQueries({ queryKey: CONNECTIONS_KEY });
        },
    });
    const revoke = useMutation({
        mutationFn: (c: McpConnection) => revokeMcpConnection(c.kind, c.id),
        onSuccess: async () => {
            onRevoked?.();
            await invalidate();
        },
    });
    const disconnect = useMutation({
        mutationFn: (clientId: string) => revokeMcpClient(clientId),
        onSuccess: invalidate,
    });
    const remove = useMutation({ mutationFn: () => pruneMcpClients(), onSuccess: invalidate });

    // Expiry is measured from when the lists were read, which is what the rows describe; a
    // refetch moves it on.
    const readAt = Math.max(connectionsQuery.dataUpdatedAt, clientsQuery.dataUpdatedAt);
    const grouped = useMemo(
        () =>
            connectionsQuery.data && clientsQuery.data
                ? groupConnectedApps(clientsQuery.data, connectionsQuery.data, readAt)
                : null,
        [connectionsQuery.data, clientsQuery.data, readAt],
    );
    // Read-only is worth saying only where it differs from the deployment's setting: with AI
    // writes on, a connection without the write scope is the exception; with them off, every
    // connection is read-only and saying so on each row says nothing.
    const writesOn = settingQuery.data?.writesActive === true;
    const unused = grouped?.apps.filter((a) => a.status.kind === 'no-live-sign-in') ?? [];

    const isPending = connectionsQuery.isPending || clientsQuery.isPending;
    const isError = connectionsQuery.isError || clientsQuery.isError;
    const isEmpty = grouped !== null
        && grouped.apps.length === 0 && grouped.orphans.length === 0 && grouped.tokens.length === 0;

    return {
        grouped, readAt, writesOn, unused, isPending, isError, isEmpty,
        rename, revoke, disconnect, remove,
    };
}
