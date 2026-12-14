import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as apiModule from '@/lib/api';
import type {
    OfxImportResponse,
    OfxPreviewResponse,
    OfxPreviewSecurity,
    SecuritySummary,
} from '@/lib/types';

import { ImportFileDialog } from './ImportFileDialog';
import { suggestSecurity } from './securityMatching';

// FU-023: the OFX import dialog's "Match securities" step. Synthetic securities only.

const BLOCK = 'inv:brokerM:MATCH-0001';

const IMPORTED: OfxImportResponse = {
    syncRunId: '11111111-1111-1111-1111-111111111111',
    accountsDiscovered: 1,
    transactionsForReview: 4,
    alreadyKnown: 0,
    errors: [],
};

const fileSecurity = (over: Partial<OfxPreviewSecurity> & { providerSecurityId: string }): OfxPreviewSecurity => ({
    name: null,
    ticker: null,
    cusip: null,
    idType: 'CUSIP',
    transactionCount: 1,
    mappedSecurityId: null,
    ...over,
});

const ledgerSecurity = (over: Partial<SecuritySummary> & { id: string; name: string }): SecuritySummary => ({
    ticker: null,
    cusip: null,
    assetClass: 'equity',
    exchange: null,
    isActive: true,
    totalQuantity: 0,
    latestPrice: null,
    latestPriceAsOf: null,
    priceCurrencyCode: 'USD',
    shareDecimals: 12,
    ...over,
});

const ALPHA = fileSecurity({
    providerSecurityId: 'ALPH', name: 'Alpha Test Fund', ticker: 'ALPH', cusip: 'ALPH00001', transactionCount: 2,
});
const BRAVO = fileSecurity({
    providerSecurityId: 'BRAVFI', name: 'Bravo Test Fund', cusip: 'BRAV00002',
});
const CHARLIE = fileSecurity({
    providerSecurityId: 'CHAR00003', cusip: 'CHAR00003',
});

const MINE_ALPHA = ledgerSecurity({ id: 'sec-alpha', name: 'Alpha Test Fund', ticker: 'ALPH', cusip: 'ALPH00001' });
const MINE_OTHER = ledgerSecurity({ id: 'sec-other', name: 'Unrelated Test Fund', ticker: 'UNRL' });

function previewOf(securities: OfxPreviewSecurity[]): OfxPreviewResponse {
    return {
        accounts: [{
            providerAccountId: BLOCK,
            accountType: 'investment',
            currency: 'USD',
            transactionCount: 4,
            securities,
        }],
        errors: [],
    };
}

/** Drives the dialog from the file picker to its preview step. */
async function atPreview(
    securities: OfxPreviewSecurity[],
    ledger: SecuritySummary[],
    file = 'statement.qfx',
) {
    vi.spyOn(apiModule, 'previewOfx').mockResolvedValue(previewOf(securities));
    // A QIF preview is shape-compatible, and carries securities only if a server bug
    // put them there, which the QIF test below proves the dialog ignores.
    vi.spyOn(apiModule, 'previewQif').mockResolvedValue(previewOf(securities) as never);
    const importOfx = vi.spyOn(apiModule, 'importOfx').mockResolvedValue(IMPORTED);
    const fetchSecurities = vi.spyOn(apiModule, 'fetchSecurities').mockResolvedValue(ledger);

    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
        <QueryClientProvider client={queryClient}>
            <ImportFileDialog
                ledgerId="led-1"
                accountId="acc-1"
                accountName="Brokerage"
                accountKind="investment"
                onClose={vi.fn()}
                onImported={vi.fn()}
                onUndone={vi.fn()}
            />
        </QueryClientProvider>,
    );
    const user = userEvent.setup();
    await user.upload(
        screen.getByLabelText('Statement file'),
        new File(['OFXHEADER:100'], file, { type: 'application/x-ofx' }),
    );
    await user.click(screen.getByRole('button', { name: /upload/i }));
    await screen.findByRole('heading', { name: 'Confirm the import' });
    return { user, importOfx, fetchSecurities };
}

/** Preview, then Next into the securities step, settled on its rows. */
async function atSecuritiesStep(securities: OfxPreviewSecurity[], ledger: SecuritySummary[]) {
    const ctx = await atPreview(securities, ledger);
    await ctx.user.click(screen.getByRole('button', { name: /next: match securities/i }));
    await screen.findByRole('heading', { name: 'Match securities' });
    // Rows render once the ledger's securities have loaded.
    await screen.findAllByRole('listitem');
    return ctx;
}

describe('suggestSecurity', () => {
    it('suggests on an exact CUSIP, ignoring case and padding', () => {
        const hit = suggestSecurity(
            fileSecurity({ providerSecurityId: 'x', cusip: ' alph00001 ' }),
            [MINE_OTHER, MINE_ALPHA]);
        expect(hit).toEqual({ id: 'sec-alpha', by: 'cusip' });
    });

    it('suggests on an exact ticker, ignoring case', () => {
        const hit = suggestSecurity(
            fileSecurity({ providerSecurityId: 'x', ticker: 'unrl' }),
            [MINE_ALPHA, MINE_OTHER]);
        expect(hit).toEqual({ id: 'sec-other', by: 'ticker' });
    });

    it('does not suggest on a prefix, a substring or a name', () => {
        const list = [MINE_ALPHA, MINE_OTHER];
        expect(suggestSecurity(fileSecurity({ providerSecurityId: 'x', ticker: 'ALPHA' }), list)).toBeNull();
        expect(suggestSecurity(fileSecurity({ providerSecurityId: 'x', ticker: 'ALP' }), list)).toBeNull();
        expect(suggestSecurity(fileSecurity({ providerSecurityId: 'x', cusip: 'ALPH0000' }), list)).toBeNull();
        expect(suggestSecurity(fileSecurity({ providerSecurityId: 'x', name: 'Alpha Test Fund' }), list)).toBeNull();
    });

    it('prefers the CUSIP match when the ticker names another security', () => {
        const hit = suggestSecurity(
            fileSecurity({ providerSecurityId: 'x', cusip: 'ALPH00001', ticker: 'UNRL' }),
            [MINE_ALPHA, MINE_OTHER]);
        expect(hit).toEqual({ id: 'sec-alpha', by: 'cusip' });
    });

    it('suggests nothing when more than one security matches exactly', () => {
        const twin = ledgerSecurity({ id: 'sec-twin', name: 'Alpha Twin', ticker: 'ALPH' });
        const byTicker = suggestSecurity(
            fileSecurity({ providerSecurityId: 'x', ticker: 'ALPH' }), [MINE_ALPHA, twin]);
        expect(byTicker).toBeNull();
        const twinCusip = ledgerSecurity({ id: 'sec-twin2', name: 'Alpha Twin', cusip: 'ALPH00001' });
        const byCusip = suggestSecurity(
            fileSecurity({ providerSecurityId: 'x', cusip: 'ALPH00001' }), [MINE_ALPHA, twinCusip]);
        expect(byCusip).toBeNull();
    });

    it('never matches a blank identifier against a security that has none', () => {
        const blank = ledgerSecurity({ id: 'sec-blank', name: 'No Identifiers' });
        expect(suggestSecurity(fileSecurity({ providerSecurityId: 'x' }), [blank])).toBeNull();
        expect(suggestSecurity(fileSecurity({ providerSecurityId: 'x', cusip: '  ', ticker: '' }), [blank])).toBeNull();
    });
});

describe('ImportFileDialog securities step', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('offers the step from the preview and lists each security with what the file says', async () => {
        await atSecuritiesStep([ALPHA, BRAVO, CHARLIE], [MINE_ALPHA, MINE_OTHER]);

        const alpha = screen.getByLabelText('Match Alpha Test Fund').closest('li')!;
        expect(alpha.textContent).toContain('ALPH · Alpha Test Fund');
        expect(alpha.textContent).toContain('CUSIP ALPH00001');
        expect(alpha.textContent).toContain('2 txns');
        const bravo = screen.getByLabelText('Match Bravo Test Fund').closest('li')!;
        expect(bravo.textContent).toContain('1 txn');
        // A security the file does not name falls back to its id for a title.
        expect(screen.getByLabelText('Match CHAR00003')).toBeTruthy();
    });

    it('pre-selects an exact match only, shows it as a suggestion, and sends just that', async () => {
        const { user, importOfx } = await atSecuritiesStep([ALPHA, BRAVO, CHARLIE], [MINE_ALPHA, MINE_OTHER]);

        expect((screen.getByLabelText('Match Alpha Test Fund') as HTMLInputElement).value)
            .toBe('ALPH · Alpha Test Fund');
        expect((screen.getByLabelText('Match Bravo Test Fund') as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText('Match CHAR00003') as HTMLInputElement).value).toBe('');
        expect(screen.getByText(/suggested: exact cusip match/i)).toBeTruthy();

        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));

        await waitFor(() => expect(importOfx).toHaveBeenCalledTimes(1));
        // The unmatched securities are not sent; the suggestion is, keyed by the
        // provider id the preview gave.
        expect(importOfx.mock.calls[0]).toEqual([
            'led-1', expect.any(File), 'acc-1', BLOCK,
            [{ providerSecurityId: 'ALPH', securityId: 'sec-alpha' }],
        ]);
        await screen.findByText(/imported/i);
    });

    it('lets the user skip a suggestion, and sends nothing for it', async () => {
        const { user, importOfx } = await atSecuritiesStep([ALPHA, BRAVO], [MINE_ALPHA]);

        await user.click(screen.getByRole('button', { name: 'Skip Alpha Test Fund' }));
        expect((screen.getByLabelText('Match Alpha Test Fund') as HTMLInputElement).value).toBe('');
        expect(screen.queryByText(/suggested: exact/i)).toBeNull();

        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));
        await waitFor(() => expect(importOfx).toHaveBeenCalledTimes(1));
        expect(importOfx.mock.calls[0]![4]).toEqual([]);
    });

    it('sends a security the user picks by hand', async () => {
        const { user, importOfx } = await atSecuritiesStep([ALPHA, BRAVO], [MINE_ALPHA, MINE_OTHER]);

        const bravo = screen.getByLabelText('Match Bravo Test Fund');
        await user.click(bravo);
        await user.type(bravo, 'UNRL · Unrelated Test Fund');
        await waitFor(() => expect((bravo as HTMLInputElement).value).toBe('UNRL · Unrelated Test Fund'));

        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));
        await waitFor(() => expect(importOfx).toHaveBeenCalledTimes(1));
        expect(importOfx.mock.calls[0]![4]).toEqual([
            { providerSecurityId: 'ALPH', securityId: 'sec-alpha' },
            { providerSecurityId: 'BRAVFI', securityId: 'sec-other' },
        ]);
    });

    it('creates a security pre-filled from the file and selects it', async () => {
        const created = ledgerSecurity({ id: 'sec-new', name: 'Bravo Test Fund', cusip: 'BRAV00002' });
        const { user, importOfx, fetchSecurities } = await atSecuritiesStep([ALPHA, BRAVO], [MINE_ALPHA]);
        const createSecurity = vi.spyOn(apiModule, 'createSecurity').mockResolvedValue({ securityId: 'sec-new' });
        fetchSecurities.mockResolvedValue([MINE_ALPHA, created]);

        await user.click(screen.getByRole('button', { name: 'Create new security for Bravo Test Fund' }));
        // Pre-filled from the file: the SECLIST names no ticker, so none is invented.
        expect((await screen.findByPlaceholderText('e.g. Broad Market Index Fund') as HTMLInputElement).value)
            .toBe('Bravo Test Fund');
        expect((screen.getByPlaceholderText('e.g. 000000AA7') as HTMLInputElement).value).toBe('BRAV00002');
        expect((screen.getByPlaceholderText('e.g. ABCDX') as HTMLInputElement).value).toBe('');
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(createSecurity).toHaveBeenCalledTimes(1));
        expect(createSecurity.mock.calls[0]![1]).toMatchObject({ name: 'Bravo Test Fund', cusip: 'BRAV00002' });
        await waitFor(() =>
            expect((screen.getByLabelText('Match Bravo Test Fund') as HTMLInputElement).value)
                .toBe('Bravo Test Fund'));

        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));
        await waitFor(() => expect(importOfx).toHaveBeenCalledTimes(1));
        expect(importOfx.mock.calls[0]![4]).toEqual([
            { providerSecurityId: 'ALPH', securityId: 'sec-alpha' },
            { providerSecurityId: 'BRAVFI', securityId: 'sec-new' },
        ]);
    });

    it('shows a security that is already mapped as done, and never sends it', async () => {
        const mapped = fileSecurity({ ...ALPHA, mappedSecurityId: 'sec-other' });
        const { user, importOfx } = await atSecuritiesStep([mapped, BRAVO], [MINE_ALPHA, MINE_OTHER]);

        const row = screen.getByText(/already matched to/i).closest('li')!;
        expect(row.textContent).toContain('UNRL · Unrelated Test Fund');
        // No picker for it, though its CUSIP would have matched another security.
        expect(screen.queryByLabelText('Match Alpha Test Fund')).toBeNull();

        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));
        await waitFor(() => expect(importOfx).toHaveBeenCalledTimes(1));
        expect(importOfx.mock.calls[0]![4]).toEqual([]);
    });

    it('skips the step when every security is already mapped', async () => {
        const mapped = fileSecurity({ ...ALPHA, mappedSecurityId: 'sec-alpha' });
        const { user, importOfx } = await atPreview([mapped], [MINE_ALPHA]);

        expect(screen.queryByRole('button', { name: /next: match securities/i })).toBeNull();
        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));
        await waitFor(() => expect(importOfx).toHaveBeenCalledTimes(1));
        expect(importOfx.mock.calls[0]![4]).toEqual([]);
    });

    it('does not add the step to a file with no securities', async () => {
        const { user, importOfx } = await atPreview([], []);

        expect(screen.queryByRole('button', { name: /next: match securities/i })).toBeNull();
        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));
        await waitFor(() => expect(importOfx).toHaveBeenCalledTimes(1));
        expect(importOfx.mock.calls[0]![4]).toEqual([]);
    });

    it('keeps the user\'s choices across Back', async () => {
        const { user } = await atSecuritiesStep([ALPHA, BRAVO], [MINE_ALPHA]);

        await user.click(screen.getByRole('button', { name: 'Skip Alpha Test Fund' }));
        await user.click(screen.getByRole('button', { name: /back/i }));
        await screen.findByRole('heading', { name: 'Confirm the import' });
        await user.click(screen.getByRole('button', { name: /next: match securities/i }));

        // Still skipped: the suggestion did not come back.
        const alpha = await screen.findByLabelText('Match Alpha Test Fund');
        expect((alpha as HTMLInputElement).value).toBe('');
    });

    it('shows the server\'s refusal on the step and stays there', async () => {
        const { user, importOfx } = await atSecuritiesStep([ALPHA], [MINE_ALPHA]);
        importOfx.mockRejectedValue(new Error('A mapped security does not belong to this ledger.'));

        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));

        expect((await screen.findByRole('alert')).textContent)
            .toContain('A mapped security does not belong to this ledger.');
        expect(screen.getByRole('heading', { name: 'Match securities' })).toBeTruthy();
    });

    it('leaves a QIF import alone: no securities step, no mappings', async () => {
        const { user, importOfx } = await atPreview([ALPHA], [MINE_ALPHA], 'statement.qif');
        const importQif = vi.spyOn(apiModule, 'importQif').mockResolvedValue(IMPORTED);

        expect(screen.queryByRole('button', { name: /next: match securities/i })).toBeNull();
        await user.click(screen.getByRole('button', { name: /^import 4 txns/i }));
        await waitFor(() => expect(importQif).toHaveBeenCalledTimes(1));
        expect(importOfx).not.toHaveBeenCalled();
    });
});
