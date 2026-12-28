import { useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchMcpSetting, setMcpSetting } from '@/lib/api';
import { useMutation } from '@/lib/mutation';

/** The MCP setting's query key. Connected apps reads it too: whether AI writes are on decides when a row says read-only. */
export const MCP_SETTING_KEY = ['admin-mcp-setting'] as const;

/**
 * The MCP server setting (ADR-0063 D8), read and written for the MCP section of either layout.
 * Enabling MCP is persisted at once and takes effect on the next API restart; the AI-writes switch
 * takes effect at once. Both switches write one setting, each built from the last one read, so both
 * layouts send these bodies and no others: `toggleMcp` and `toggleWrites` are the only writers.
 * Admin-only; the endpoint is the boundary, the page is UX.
 */
export function useMcpSetting() {
    const queryClient = useQueryClient();
    const query = useQuery({ queryKey: MCP_SETTING_KEY, queryFn: fetchMcpSetting });
    const mutation = useMutation({
        mutationFn: (next: { enabled: boolean; writesEnabled: boolean }) =>
            setMcpSetting(next.enabled, next.writesEnabled),
        onSuccess: (saved) => queryClient.setQueryData(MCP_SETTING_KEY, saved),
    });

    const setting = query.data;
    const pendingRestart = setting ? setting.enabled !== setting.active : false;

    return {
        query,
        mutation,
        setting,
        pendingRestart,
        toggleMcp: () => {
            if (!setting) return;
            mutation.mutate({
                enabled: !setting.enabled,
                // Disabling MCP also turns writes off (writes imply MCP on).
                writesEnabled: setting.enabled ? false : setting.writesEnabled,
            });
        },
        toggleWrites: () => {
            if (!setting) return;
            mutation.mutate({ enabled: setting.enabled, writesEnabled: !setting.writesEnabled });
        },
    };
}
