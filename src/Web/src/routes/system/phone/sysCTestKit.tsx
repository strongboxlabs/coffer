import type { ReactNode } from 'react';
import { act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { renderPage } from '../../ledgers/phone/pagePiecesTestKit';

// What the Upgrade, MCP and Users phone tests share: a section drawn inside a router that knows the
// routes it links to, with a query client that never retries. Functions only; every name is synthetic.

export function newQueryClient(): QueryClient {
    return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

/** Draws `ui` as the page at `/here`, inside `queryClient`. */
export async function renderSection(ui: ReactNode, queryClient: QueryClient = newQueryClient()) {
    const rendered = await renderPage(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
    return { ...rendered, queryClient };
}

/** A closed sheet gives its history entry back a moment later; tests wait that out. */
export function settleHistory() {
    return act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
}

/** How many sheets the browser's history holds open now. */
export function sheetDepth(): number {
    return (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;
}

/** The address the router is at now, as `/system?tab=backups`. */
export function locationOf(router: { state: { location: { pathname: string; searchStr: string } } }): string {
    return `${router.state.location.pathname}${router.state.location.searchStr}`;
}

/** The grab bar a sheet draws, or null where the dialog is not a sheet. */
export function grabBarOf(dialog: HTMLElement): Element | null {
    return dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');
}
