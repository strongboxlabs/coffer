import type { QueryClient } from '@tanstack/react-query';

// What the System tests that follow a secret through the query client share.

/**
 * Everything the client keeps that a secret could be in: each mutation's variables (what was sent) and
 * result, and each query's data. A mutation keeps both for its garbage time after nothing observes it.
 */
export function keptByClient(queryClient: QueryClient): string {
    return JSON.stringify([
        ...queryClient.getMutationCache().getAll().map((m) => [m.state.variables ?? null, m.state.data ?? null]),
        ...queryClient.getQueryCache().getAll().map((q) => q.state.data ?? null),
    ]);
}

/** Lets a mutation that lost its last observer be collected: collection runs on a timer of its own. */
export async function collected() {
    await new Promise((resolve) => setTimeout(resolve, 20));
}
