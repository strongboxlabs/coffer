import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch } from '@/lib/annotations/fetchStub';

import { ConsentPage } from './ConsentPage';

/**
 * The consent page's layout on the desktop drawing (ADR-0135, the consent page): the page scrolls
 * where the signed-in shell does not, and the redirect host and the client id are never cut.
 * Mocked at `fetch`; every name is synthetic.
 *
 * The shell the page sits in is `h-dvh overflow-hidden` (SidebarLayout), so a card taller than the
 * window, or a window shorter than the card, is cut where the page has no scroller of its own, and
 * Allow can be out of reach. jsdom does not lay out, so the proof here is structural: the card has
 * an ancestor that scrolls. The render of the real page in a browser is the other half.
 */

/** 80 characters: the end of a host says whose it is, so a cut loses the part that matters. */
const HOST = `${'a1'.repeat(29)}b.client-a.example.net`;
const CLIENT_ID = `client-${'0123456789'.repeat(7)}`;

beforeEach(() => {
    window.history.replaceState({}, '', '/oauth/consent?consent_ticket=ticket-a');
    stubFetch()
        .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false })
        .on('GET', /\/api\/oauth\/consent\/ticket-a$/, {
            clientId: CLIENT_ID,
            clientName: 'Client A',
            redirectUri: `https://${HOST}/cb`,
            redirectHost: HOST,
            scopes: ['coffer.read'],
        });
});

afterEach(() => {
    window.history.replaceState({}, '', '/');
});

function renderConsent() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={queryClient}>
            <ConsentPage />
        </QueryClientProvider>,
    );
}

/** The elements from the heading's own up to the document's body. */
function ancestors(el: HTMLElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (let node = el.parentElement; node !== null && node !== document.body; node = node.parentElement) out.push(node);
    return out;
}

describe('the consent page scrolls', () => {
    it('draws the card inside a scroller of its own, because the shell around it does not scroll', async () => {
        renderConsent();
        const heading = await screen.findByRole('heading', { name: 'Connect Client A to Coffer?' });
        const scrollers = ancestors(heading).filter((el) => /(^|\s)overflow-y-auto(\s|$)/.test(el.className));

        expect(scrollers).toHaveLength(1);
        // The scroller takes the shell's whole height, so it is the shell's one scrolling child.
        expect(scrollers[0]).toHaveClass('flex-1', 'min-w-0');
    });

    it('keeps Deny and Allow inside that scroller, in the desktop\'s order', async () => {
        renderConsent();
        const allow = await screen.findByRole('button', { name: 'Allow' });
        const deny = screen.getByRole('button', { name: 'Deny' });
        const scroller = ancestors(allow).find((el) => /(^|\s)overflow-y-auto(\s|$)/.test(el.className));

        expect(scroller).toBeDefined();
        expect(scroller!.contains(deny)).toBe(true);
        expect(deny.compareDocumentPosition(allow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});

describe('the host and the client id wrap', () => {
    it('prints an 80-character host whole and lets it break, with no ellipsis cut', async () => {
        expect(HOST).toHaveLength(80);
        renderConsent();
        const host = await screen.findByText(HOST);

        expect(host.tagName).toBe('DD');
        expect(host).not.toHaveClass('truncate');
        expect(host.className).toMatch(/\bbreak-all\b/);
        expect(host).toHaveClass('min-w-0');
        expect(host).toHaveClass('font-mono');
    });

    it('does the same for the client id', async () => {
        expect(CLIENT_ID.length).toBeGreaterThanOrEqual(70);
        renderConsent();
        const id = await screen.findByText(CLIENT_ID);

        expect(id.tagName).toBe('DD');
        expect(id).not.toHaveClass('truncate');
        expect(id.className).toMatch(/\bbreak-all\b/);
        expect(id).toHaveClass('min-w-0');
    });

    it('keeps its labels on one line beside the wrapped values', async () => {
        renderConsent();
        await screen.findByText(HOST);

        expect(screen.getByText('Sends results to')).toHaveClass('flex-none');
        expect(screen.getByText('Client ID')).toHaveClass('flex-none');
    });

    it('drops a value under its label where the card is narrow, so it never shrinks to a column of single characters', async () => {
        renderConsent();
        const host = await screen.findByText(HOST);
        const clientId = screen.getByText(CLIENT_ID);

        // The rows answer the width of the list they sit in (a container query), so the wide card
        // is drawn as it always was: label and value on one line.
        const list = host.closest('dl');
        expect(list).not.toBeNull();
        expect(list!.className).toMatch(/(^|\s)@container\/consent(\s|$)/);
        for (const [label, value] of [['Sends results to', host], ['Client ID', clientId]] as const) {
            const row = value.parentElement!;
            expect(row).toContainElement(screen.getByText(label));
            expect(row).toHaveClass('flex', 'justify-between');
            expect(row).toHaveClass('@max-xs/consent:flex-wrap');
            expect(value).toHaveClass('@max-xs/consent:basis-full');
        }
    });
});
