import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch } from '@/lib/annotations/fetchStub';

import { ConsentPage } from '../ConsentPage';
import { ConsentPhone } from './ConsentPhone';

/**
 * The consent page on a phone (ADR-0135): the desktop's card in the public phone frame, the same
 * request and the same decision POST. Mocked at `fetch`; every name is synthetic. The decision is a
 * form POST and a full navigation, so `submit` is stubbed (jsdom cannot navigate) and the form read back.
 */

/** 80 characters: the end of a host says whose it is, so a cut loses the part that matters. */
const HOST = `${'a1'.repeat(29)}b.client-a.example.net`;
const CLIENT_ID = `client-${'0123456789'.repeat(7)}`;

type Info = Record<string, unknown>;

function serveConsent(info: Info | ReturnType<typeof problem> | Promise<Info> = {}) {
    window.history.replaceState({}, '', '/oauth/consent?client_id=client-a&scope=coffer.read&state=s1&consent_ticket=ticket-a');
    return stubFetch()
        .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false })
        .on('GET', /\/api\/oauth\/consent\/ticket-a$/, info instanceof Promise
            ? () => info
            : 'status' in info
                ? info
                : {
                    clientId: CLIENT_ID,
                    clientName: 'Client A',
                    redirectUri: `https://${HOST}/cb`,
                    redirectHost: HOST,
                    scopes: ['coffer.read'],
                    ...info,
                });
}

function renderPhone(Page: () => React.ReactElement = ConsentPhone) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={queryClient}>
            <Page />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
    document.body.querySelectorAll('form').forEach((f) => f.remove());
});

function submittedForm(): Record<string, string> {
    const form = Array.from(document.body.querySelectorAll('form')).at(-1);
    expect(form).toBeTruthy();
    expect(form!.method).toBe('post');
    expect(form!.action).toContain('/oauth/authorize');
    return Object.fromEntries(Array.from(form!.querySelectorAll('input')).map((i) => [i.name, i.value]));
}

/** The elements from the node's parent up to the document's body. */
function ancestors(el: HTMLElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (let node = el.parentElement; node !== null && node !== document.body; node = node.parentElement) out.push(node);
    return out;
}

describe('the card on a phone', () => {
    it('is drawn in the public phone frame, with the brand and no rail', async () => {
        serveConsent();
        renderPhone();

        expect(await screen.findByRole('heading', { level: 1, name: 'Connect Client A to Coffer?' })).toBeInTheDocument();
        expect(screen.getByText('Coffer')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    });

    it('stacks each definition label over its value, labels at 13px', async () => {
        serveConsent();
        renderPhone();
        const host = await screen.findByText(HOST);

        const rows = [
            ['Sends results to', host],
            ['Client ID', screen.getByText(CLIENT_ID)],
            ['Signed in as', await screen.findByText('User A')],
        ] as const;
        for (const [label, value] of rows) {
            const dt = screen.getByText(label);
            expect(dt.tagName).toBe('DT');
            expect(dt.className).toContain('text-[0.8125rem]');
            expect(dt.className).not.toContain('text-[0.625rem]');
            expect(dt.parentElement).toHaveClass('flex-col');
            expect(dt.parentElement).not.toHaveClass('justify-between');
            expect(dt.parentElement).toContainElement(value);
        }
    });

    it('prints the self-asserted-name warning and the scope line at 13px, not 11px', async () => {
        serveConsent();
        renderPhone();

        const warning = await screen.findByText(/The name is the one the app gave itself/);
        expect(warning.className).toContain('text-[0.8125rem]');
        expect(warning.className).not.toContain('text-[0.6875rem]');
        const scope = screen.getByText('Scope: coffer.read');
        expect(scope.className).toContain('text-[0.8125rem]');
        expect(scope.className).not.toContain('text-[0.6875rem]');
    });

    it('draws the self-asserted-name warning as an amber callout box on a phone, and as plain text on the desktop', async () => {
        serveConsent();
        renderPhone();

        const warning = await screen.findByText(/The name is the one the app gave itself/);
        expect(warning).toHaveClass('rounded', 'border', 'border-state-warning/40', 'bg-state-warning-soft', 'px-3', 'py-2', 'text-state-warning');
        expect(warning).not.toHaveClass('text-text-subtle');
        cleanup();

        serveConsent();
        renderPhone(ConsentPage);
        const plain = await screen.findByText(/The name is the one the app gave itself/);
        expect(plain).toHaveClass('text-text-subtle', 'text-[0.6875rem]');
        expect(plain).not.toHaveClass('bg-state-warning-soft', 'border');
    });

    it('reads the request and the scope box at 16px, the scope in mono at 13px', async () => {
        serveConsent();
        renderPhone();

        const request = (await screen.findByText(/is requesting/)).closest('p')!;
        expect(request).toHaveClass('text-base');
        expect(request).not.toHaveClass('text-sm');
        const box = screen.getByText(/^✓ Read ledgers/).parentElement!;
        expect(box).toHaveClass('text-base');
        expect(box).not.toHaveClass('text-sm');
        const scope = screen.getByText('Scope: coffer.read');
        expect(scope).toHaveClass('font-mono', 'text-[0.8125rem]');
    });

    it('reads the host and client id in mono at 15px and the account at 16px', async () => {
        serveConsent();
        renderPhone();

        for (const text of [HOST, CLIENT_ID]) {
            const dd = await screen.findByText(text);
            expect(dd).toHaveClass('font-mono', 'text-[0.9375rem]');
            expect(dd).not.toHaveClass('text-sm');
        }
        const who = await screen.findByText('User A');
        expect(who).toHaveClass('text-base');
        expect(who).not.toHaveClass('text-sm');
    });

    it('says Loading and an expired approval as 16px sentences', async () => {
        serveConsent(new Promise(() => {}));
        renderPhone();
        expect(await screen.findByText('Loading…')).toHaveClass('text-base');
        cleanup();

        serveConsent(problem(404, 'Gone.'));
        renderPhone();
        const expired = await screen.findByText(/^Approving an app only works/);
        expect(expired).toHaveClass('text-base');
        expect(expired).not.toHaveClass('text-sm');
    });

    it('spaces the heading, the request and the warning 16px apart on a phone, 4px on the desktop', async () => {
        serveConsent();
        renderPhone();
        const heading = await screen.findByRole('heading', { level: 1, name: 'Connect Client A to Coffer?' });
        expect(heading.parentElement).toHaveClass('space-y-4');
        expect(heading.parentElement).not.toHaveClass('space-y-1');
        cleanup();

        serveConsent();
        renderPhone(ConsentPage);
        const desktop = await screen.findByRole('heading', { level: 1, name: 'Connect Client A to Coffer?' });
        expect(desktop.parentElement).toHaveClass('space-y-1');
    });

    it('keeps the desktop\'s 14px sentences on the desktop page', async () => {
        serveConsent();
        renderPhone(ConsentPage);

        const request = (await screen.findByText(/is requesting/)).closest('p')!;
        expect(request).toHaveClass('text-sm');
        expect(request).not.toHaveClass('text-base');
        expect(screen.getByText(/^✓ Read ledgers/).parentElement).toHaveClass('text-sm');
        expect(screen.getByText('Scope: coffer.read')).not.toHaveClass('font-mono');
        expect(await screen.findByText(HOST)).not.toHaveClass('text-[0.9375rem]');
    });

    it('wraps an 80-character host and client id whole, never cut', async () => {
        expect(HOST).toHaveLength(80);
        serveConsent();
        renderPhone();

        for (const text of [HOST, CLIENT_ID]) {
            const dd = await screen.findByText(text);
            expect(dd.tagName).toBe('DD');
            expect(dd).not.toHaveClass('truncate');
            expect(dd.className).toMatch(/\bbreak-all\b/);
            expect(dd).toHaveClass('min-w-0', 'font-mono');
        }
    });

    it('has Deny then Allow side by side as two 48px halves of one row', async () => {
        serveConsent();
        renderPhone();
        const allow = await screen.findByRole('button', { name: 'Allow' });
        const deny = screen.getByRole('button', { name: 'Deny' });

        expect(deny.className).toContain('h-control-48px');
        expect(allow.className).toContain('h-control-48px');
        expect(deny.className).toContain('flex-1');
        expect(allow.className).toContain('flex-1');
        expect(deny.parentElement).toBe(allow.parentElement);
        expect(deny.compareDocumentPosition(allow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('is the desktop card\'s words: the same heading, request lines and notes', async () => {
        serveConsent({ scopes: ['coffer.read', 'coffer.write'] });
        renderPhone();
        await screen.findByRole('heading', { name: 'Connect Client A to Coffer?' });
        const phoneText = document.body.textContent;
        cleanup();

        serveConsent({ scopes: ['coffer.read', 'coffer.write'] });
        renderPhone(ConsentPage);
        await screen.findByRole('heading', { name: 'Connect Client A to Coffer?' });

        // The desktop page adds nothing of its own to the card but the shell's brand line.
        for (const sentence of [
            'requesting full access',
            'The name is the one the app gave itself.',
            '✓ Read ledgers, transactions, categories, and investments.',
            'Scope: coffer.read, coffer.write',
        ]) {
            expect(phoneText.replace(/\s+/g, ' ')).toContain(sentence);
            expect(document.body.textContent!.replace(/\s+/g, ' ')).toContain(sentence);
        }
    });
});

describe('the page scrolls', () => {
    it('keeps the card, Deny and Allow in the main pane, the shell\'s one scroller', async () => {
        serveConsent();
        renderPhone();
        const allow = await screen.findByRole('button', { name: 'Allow' });
        const deny = screen.getByRole('button', { name: 'Deny' });

        const pane = ancestors(allow).find((el) => el.tagName === 'MAIN');
        expect(pane).toBeDefined();
        expect(pane!.className).toMatch(/(^|\s)overflow-y-auto(\s|$)/);
        expect(pane!.contains(deny)).toBe(true);
        expect(pane!.contains(screen.getByRole('heading', { level: 1 }))).toBe(true);
        // The frame inside it is a div: the pane is the page's one main.
        expect(document.querySelectorAll('main')).toHaveLength(1);
        expect(ancestors(allow).filter((el) => /(^|\s)overflow-y-auto(\s|$)/.test(el.className))).toHaveLength(1);
    });
});

describe('the decision', () => {
    it('posts the OAuth request back with the ticket on Allow, as the desktop does', async () => {
        serveConsent();
        renderPhone();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Allow' }));

        const fields = submittedForm();
        expect(fields.decision).toBe('allow');
        expect(fields.consent_ticket).toBe('ticket-a');
        expect(fields.client_id).toBe('client-a');
        expect(fields.scope).toBe('coffer.read');
        expect(fields.state).toBe('s1');
        // client_name is not an OAuth parameter and must not be replayed as one.
        expect(fields.client_name).toBeUndefined();
        expect(fields.submit).toBeUndefined();
    });

    it('posts a deny decision on Deny, with the same fields but the decision', async () => {
        serveConsent();
        renderPhone();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Deny' }));

        const deny = submittedForm();
        expect(deny.decision).toBe('deny');
        expect(deny.consent_ticket).toBe('ticket-a');
        expect(deny.submit).toBeUndefined();
        expect(Object.keys(deny).sort()).toEqual(
            ['client_id', 'consent_ticket', 'decision', 'scope', 'state'].sort(),
        );
    });

    it('sends the same fields from the phone page and the desktop page', async () => {
        serveConsent();
        renderPhone(ConsentPage);
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Allow' }));
        const desktop = submittedForm();
        cleanup();
        document.body.querySelectorAll('form').forEach((f) => f.remove());

        serveConsent();
        renderPhone();
        await user.click(await screen.findByRole('button', { name: 'Allow' }));

        expect(submittedForm()).toEqual(desktop);
    });
});

describe('the other states', () => {
    it('says the approval expired when the server no longer knows the ticket, with no Allow', async () => {
        serveConsent(problem(404, 'Not found.'));
        renderPhone();

        expect(await screen.findByRole('heading', { name: 'This approval has expired' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull();
    });

    it('prints Loading… until the request is read, and no decision', async () => {
        let release: (info: Info) => void = () => {};
        serveConsent(new Promise<Info>((resolve) => { release = resolve; }));
        renderPhone();

        expect(await screen.findByText('Loading…')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
        release({
            clientId: CLIENT_ID, clientName: 'Client A', redirectUri: `https://${HOST}/cb`, redirectHost: HOST, scopes: ['coffer.read'],
        });
        const allow = await screen.findByRole('button', { name: 'Allow' });
        expect(within(document.body).queryByText('Loading…')).toBeNull();
        expect(allow).toBeInTheDocument();
    });
});
