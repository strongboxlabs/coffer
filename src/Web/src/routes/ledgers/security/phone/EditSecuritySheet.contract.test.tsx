import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { SecurityDetail } from '@/lib/types';

import {
    MULTI, SLEEVES, detail, renderDesktopPage, renderEditSheet, serve,
} from './securitySheetsFixtures';

/**
 * Edit security's write contract, mocked at `fetch`, held equal to the desktop dialog's: each case
 * renders the dialog (on the security page) and the sheet over the same routes, makes the same edits
 * (a native select on one, a picker row on the other), and holds the requests each save sends equal, in
 * order (the PATCH, then for a multi-asset security the PUT of its sleeves at the version the PATCH
 * answered). No money is written: the figures here are the places a share count may carry, typed as
 * text. Every name and figure is synthetic.
 */

type Draw = 'desktop' | 'phone';
type User = ReturnType<typeof userEvent.setup>;

let stub: FetchStub;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    localStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); });

/** The dialog or the sheet, open on `security`, with its sleeves read. */
async function open(draw: Draw, security: SecurityDetail, components: unknown) {
    serve(stub, { security, components });
    const user = userEvent.setup({ delay: null });
    if (draw === 'desktop') {
        renderDesktopPage();
        await user.click(await screen.findByRole('button', { name: 'Edit' }));
    } else {
        renderEditSheet({ security });
    }
    await screen.findByRole('dialog', { name: 'Edit security' });
    if (security.assetClass === 'multi_asset') {
        // The sleeves are read and seeded: the dialog draws a Remove for each, the sheet a row.
        if (draw === 'desktop') await waitFor(() => expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(3));
        else await screen.findByText('equity \u00b7 us');
    }
    await waitFor(() => expect(within(screen.getByRole('dialog', { name: 'Edit security' })).getByRole('button', { name: 'Save' })).toBeEnabled());
    return user;
}

/** Sets a classification: a native select on the dialog, a picker row and its sheet on the phone. */
async function choose(draw: Draw, user: User, label: string, value: string, words: string) {
    if (draw === 'desktop') {
        await user.selectOptions(screen.getByLabelText(new RegExp(`^${label}`)), value);
        return;
    }
    await user.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
    const sheet = await screen.findByRole('dialog', { name: label });
    await user.click(within(sheet).getByRole('button', { name: words }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: label })).toBeNull());
}

async function fill(user: User, label: RegExp, text: string) {
    const field = screen.getByLabelText(label);
    await user.clear(field);
    if (text !== '') await user.type(field, text);
}

type Edit = (draw: Draw, user: User) => Promise<void>;

/** Every write a save sent, in order. */
const writes = () => stub.calls.filter((c) => c.method !== 'GET');
const shape = (c: StubbedCall) => ({ method: c.method, path: c.path, body: c.body });

/** Makes `edit` on one drawing, saves, and returns what it sent once `count` writes are in. */
async function saved(draw: Draw, security: SecurityDetail, components: unknown, edit: Edit, count: number) {
    const user = await open(draw, security, components);
    await edit(draw, user);
    await user.click(within(screen.getByRole('dialog', { name: 'Edit security' })).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toHaveLength(count));
    return writes().map(shape);
}

/** Both drawings send the same writes, in the same order; returns them. */
async function bothSend(security: SecurityDetail, components: unknown, edit: Edit, count = 1) {
    const desktop = await saved('desktop', security, components, edit, count);
    cleanup();
    stub.calls.length = 0;
    const phone = await saved('phone', security, components, edit, count);

    expect(phone).toEqual(desktop);
    expect(stub.unrouted).toEqual([]);
    return phone;
}

describe('EditSecuritySheet: the PATCH equals the dialog\'s', () => {
    it('the form\'s own fields: ticker, quote symbol, CUSIP, name and share decimals', async () => {
        const sent = await bothSend(detail(), [], async (_, user) => {
            await fill(user, /^Ticker/, 'SECB');
            await fill(user, /^Quote symbol/, 'QSB');
            await fill(user, /^CUSIP/, '000AAA002');
            await fill(user, /^Name/, 'Security B');
            await fill(user, /^Share decimals/, '6');
        });

        expect(sent[0]!.body).toMatchObject({
            ticker: 'SECB', quoteSymbol: 'QSB', cusip: '000AAA002', name: 'Security B', shareDecimals: 6, version: 3,
        });
    });

    it.each([['no places', '0', 0], ['the most places', '12', 12], ['a few', '3', 3]])(
        'share decimals of %s are sent as the whole number typed', async (_, typed, sent) => {
            const body = (await bothSend(detail(), [], (_d, user) => fill(user, /^Share decimals/, typed)))[0]!.body;

            expect(body).toMatchObject({ shareDecimals: sent });
        },
    );

    it('the classification of an equity security: vehicle, region, size, style and tax character', async () => {
        const sent = await bothSend(detail({ assetClass: 'equity' }), [], async (draw, user) => {
            await choose(draw, user, 'Vehicle', 'mutual_fund', 'mutual fund');
            await choose(draw, user, 'Region', 'developed_ex_us', 'developed ex us');
            await choose(draw, user, 'Size', 'mid', 'mid');
            await choose(draw, user, 'Style', 'blend', 'blend');
            await choose(draw, user, 'Tax character', 'tax_exempt', 'tax-exempt');
        });

        expect(sent[0]!.body).toMatchObject({
            vehicleType: 'mutual_fund', region: 'developed_ex_us', equitySize: 'mid', equityStyle: 'blend',
            taxCharacter: 'tax_exempt', fiDuration: '', fiCredit: '',
        });
    });

    it('the classification of a fixed-income security: duration and credit', async () => {
        const sent = await bothSend(detail({ assetClass: 'fixed_income' }), [], async (draw, user) => {
            await choose(draw, user, 'Duration', 'intermediate', 'intermediate');
            await choose(draw, user, 'Credit', 'investment_grade', 'investment grade');
        });

        expect(sent[0]!.body).toMatchObject({
            fiDuration: 'intermediate', fiCredit: 'investment_grade', equitySize: '', equityStyle: '',
        });
    });

    it('a stored classification cleared to none', async () => {
        const sent = await bothSend(
            detail({ vehicleType: 'etf', region: 'us', taxCharacter: 'taxable' }), [],
            async (draw, user) => {
                await choose(draw, user, 'Vehicle', '', '\u2014 None \u2014');
                await choose(draw, user, 'Region', '', '\u2014 None \u2014');
            },
        );

        expect(sent[0]!.body).toMatchObject({ vehicleType: '', region: '', taxCharacter: 'taxable' });
    });

    it('Active off and Auto-update prices off', async () => {
        const sent = await bothSend(detail({ quoteSymbol: 'QSA' }), [], async (_, user) => {
            await user.click(screen.getByLabelText('Active'));
            await user.click(screen.getByLabelText('Auto-update prices'));
        });

        expect(sent[0]!.body).toMatchObject({ isActive: false, autoPrice: false });
    });

    it('the asset class changed to another, with the style pair of the old one dropped', async () => {
        const sent = await bothSend(
            detail({ assetClass: 'equity', equitySize: 'large', equityStyle: 'value' }), [],
            async (_, user) => { await user.selectOptions(screen.getByLabelText('Asset class'), 'fixed_income'); },
        );

        expect(sent[0]!.body).toMatchObject({ assetClass: 'fixed_income', equitySize: '', equityStyle: '' });
    });

    it('nothing changed: the security as it was read', async () => {
        const sent = await bothSend(detail({ vehicleType: 'etf', region: 'us' }), [], async () => {});

        expect(sent[0]!.body).toMatchObject({
            name: 'Security A', ticker: 'SECA', assetClass: 'equity', isActive: true, vehicleType: 'etf', region: 'us',
            shareDecimals: 4, version: 3,
        });
    });
});

describe('EditSecuritySheet: a multi-asset save equals the dialog\'s', () => {
    it('the fields, then the sleeves it read, each at the version the one before answered', async () => {
        const sent = await bothSend(MULTI(), SLEEVES, async (_, user) => { await fill(user, /^Name/, 'Fund D'); }, 2);

        expect(sent.map((c) => c.method)).toEqual(['PATCH', 'PUT']);
        expect(sent[0]!.body).toMatchObject({ name: 'Fund D', assetClass: 'multi_asset', version: 3 });
        expect(sent[1]!.body).toEqual({ components: SLEEVES, version: 4 });
    });

    it('the sleeves cleared when the class is moved off multi-asset', async () => {
        const sent = await bothSend(MULTI(), SLEEVES, async (_, user) => {
            await user.selectOptions(screen.getByLabelText('Asset class'), 'equity');
        }, 2);

        expect(sent[0]!.body).toMatchObject({ assetClass: 'equity' });
        expect(sent[1]!.body).toEqual({ components: [], version: 4 });
    });
});
