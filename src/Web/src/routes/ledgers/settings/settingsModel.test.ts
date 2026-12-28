import { describe, expect, it } from 'vitest';

import type { ConsistencyMismatch, ProjectionConsistency } from '@/lib/types';
import type { UnfitAmountAdvisory } from '@/lib/types/ledger';
import {
    NOT_DERIVED,
    REPAIR_EFFECT,
    mismatchDetail,
    mismatchTarget,
    notRepairedReason,
    outOfStepText,
    outOfStepWords,
    projectionLabel,
    repairEffect,
    unfitReasonText,
    unfitTarget,
} from './settingsModel';

// The words and link targets of Settings → General's consistency report, as the desktop panel and the
// phone's General read them. Every name is invented.

function projection(name: string, checked: number, mismatchedCount: number): ProjectionConsistency {
    return { projection: name, healthy: false, checked, mismatchedCount, mismatches: [] };
}
function finding(over: Partial<ConsistencyMismatch> = {}): ConsistencyMismatch {
    return { scope: 'Checking A', field: 'balance', stored: 10, expected: 12, diff: -2, ...over };
}
function unfit(over: Partial<UnfitAmountAdvisory> & Pick<UnfitAmountAdvisory, 'kind'>): UnfitAmountAdvisory {
    return { accountId: 'a1', account: 'Checking A', currencyCode: 'JPY', places: 0, ...over };
}

describe('projectionLabel and repairEffect', () => {
    it('names a projection the way the report does, and falls back to its key', () => {
        expect(projectionLabel('posting_counts')).toBe('Posting counts');
        expect(projectionLabel('a_projection_from_a_newer_server')).toBe('a_projection_from_a_newer_server');
    });

    it('says what a repair does, with one sentence for a projection it does not know', () => {
        expect(repairEffect('balances')).toBe(REPAIR_EFFECT.balances);
        expect(repairEffect('a_projection_from_a_newer_server'))
            .toBe('Repair recalculates these figures from the transactions and stores the result.');
    });

    it('has an effect sentence for every projection that has a label', () => {
        // A projection the report can name and the panel cannot describe would offer a Repair
        // with nothing said about what it writes.
        expect(Object.keys(REPAIR_EFFECT).sort()).toEqual(
            ['balances', 'holdings', 'realized_gains', 'posting_counts', 'trade_prices', 'stored_notes',
                'holdings_currency', 'quote_currency', 'category_amounts', 'reminder_auto_post',
                'transfer_lots', 'stray_cleared_marks'].sort(),
        );
    });
});

describe('outOfStepWords', () => {
    it.each([
        // name, checked, mismatched, the words
        ['balances', 7, 2, '2 of 7 disagree'],
        ['quote_currency', 1, 1, '1 of 1 security out of step'],
        ['quote_currency', 9, 2, '2 of 9 securities out of step'],
        ['holdings_currency', 1, 1, '1 of 1 brokerage out of step'],
        ['holdings_currency', 3, 2, '2 of 3 brokerages out of step'],
        ['transfer_lots', 1, 1, '1 of 1 transfer out of step'],
        ['transfer_lots', 8, 4, '4 of 8 transfers out of step'],
        ['stray_cleared_marks', 1, 1, '1 of 1 mark on a line no register reconciles'],
        ['stray_cleared_marks', 6, 5, '5 of 6 marks on a line no register reconciles'],
        ['category_amounts', 1, 1, '1 of 1 category line out of step'],
        ['category_amounts', 5, 2, '2 of 5 category lines out of step'],
    ])('counts %s over %i checked with %i out of step', (name, checked, mismatched, text) => {
        expect(outOfStepText(projection(name, checked, mismatched))).toBe(text);
    });

    it('says the job is not set up for the reminder auto-post row, with no count', () => {
        const words = outOfStepWords(projection('reminder_auto_post', 1, 1));
        expect(words).toEqual({ kind: 'job', text: 'the auto-post job is not set up' });
        expect(outOfStepText(projection('reminder_auto_post', 1, 1))).toBe('the auto-post job is not set up');
    });

    it('keeps the count apart from the rest, which the drawings put the count in bold from', () => {
        expect(outOfStepWords(projection('holdings', 8, 3))).toEqual({ kind: 'count', count: 3, checked: 8, rest: 'disagree' });
    });
});

describe('mismatchTarget and mismatchDetail', () => {
    it('links a finding that names a transaction to its register at that transaction', () => {
        const m = finding({ accountId: 'a1', headerId: 'h1' });
        expect(mismatchTarget(m)).toEqual({ kind: 'register', accountId: 'a1', search: { focus: 'h1' } });
    });

    it('opens the Hidden view for a hidden row', () => {
        const m = finding({ accountId: 'a1', headerId: 'h1', hidden: true });
        expect(mismatchTarget(m)).toEqual({
            kind: 'register', accountId: 'a1', search: { focus: 'h1', status: 'hidden' },
        });
    });

    it('links a position with no one transaction behind it to the security', () => {
        expect(mismatchTarget(finding({ securityId: 's1' }))).toEqual({ kind: 'security', securityId: 's1' });
    });

    it('prefers the transaction when a finding names both', () => {
        const m = finding({ accountId: 'a1', headerId: 'h1', securityId: 's1' });
        expect(mismatchTarget(m).kind).toBe('register');
    });

    it('links nothing for a running balance stored on a row the register skips', () => {
        // Even with an account and header named: no register can show the row.
        expect(mismatchTarget(finding({ reason: NOT_DERIVED, accountId: 'a1', headerId: 'h1' }))).toEqual({ kind: 'text' });
    });

    it('falls to the security for a not-derived row that names one', () => {
        expect(mismatchTarget(finding({ reason: NOT_DERIVED, securityId: 's1' }))).toEqual({ kind: 'security', securityId: 's1' });
    });

    it('links nothing for a finding that names neither', () => {
        expect(mismatchTarget(finding())).toEqual({ kind: 'text' });
    });

    it('prints the stored and the expected figure only where they differ', () => {
        expect(mismatchDetail(finding())).toBe(': stored 10, expected 12');
        expect(mismatchDetail(finding({ stored: 0, expected: 0 }))).toBeNull();
    });

    it('prints "none expected" for a not-derived row, never "expected 0"', () => {
        expect(mismatchDetail(finding({ reason: NOT_DERIVED, stored: 5, expected: 0 }))).toBe(': stored 5, none expected');
        expect(mismatchDetail(finding({ reason: NOT_DERIVED, stored: 0, expected: 0 }))).toBe(': stored 0, none expected');
    });
});

describe('notRepairedReason', () => {
    it('says why by the code the server names, else shows the field', () => {
        expect(notRepairedReason(finding({ reason: 'rate-limited' })))
            .toBe('Yahoo Finance was limiting requests; repair again later');
        expect(notRepairedReason(finding({ reason: 'a-code-from-a-newer-server', field: 'currency' }))).toBe('currency');
        expect(notRepairedReason(finding({ field: 'currency' }))).toBe('currency');
    });
});

describe('unfitTarget', () => {
    it('links a transaction to its register, naming account, date and payee', () => {
        const t = unfitTarget(unfit({ kind: 'transaction', headerId: 'h1', date: '2026-03-04', payee: 'Payee 1' }));
        expect(t).toMatchObject({ kind: 'register', accountId: 'a1', search: { focus: 'h1' } });
        expect(t.text).toContain('Checking A');
        expect(t.text).toContain('Payee 1');
        expect(t.text.split(' · ')).toHaveLength(3);
    });

    it('opens a hidden transaction in the Hidden view, and with no header focuses nothing', () => {
        expect(unfitTarget(unfit({ kind: 'transaction', headerId: 'h1', hidden: true })))
            .toMatchObject({ search: { focus: 'h1', status: 'hidden' } });
        expect(unfitTarget(unfit({ kind: 'transaction' }))).toMatchObject({ kind: 'register', search: {} });
    });

    it('drops the parts of a transaction line that are empty', () => {
        expect(unfitTarget(unfit({ kind: 'transaction', payee: '' })).text).toBe('Checking A');
    });

    it('links an opening balance and a loan\'s terms to the account\'s editor', () => {
        expect(unfitTarget(unfit({ kind: 'opening_balance' })))
            .toEqual({ kind: 'account-editor', accountId: 'a1', text: 'Checking A · opening balance' });
        expect(unfitTarget(unfit({ kind: 'loan_terms', account: 'Loan C' })))
            .toEqual({ kind: 'account-editor', accountId: 'a1', text: 'Loan C · loan terms' });
    });

    it('links a budget target to its month as YYYY-MM, and to the budget alone with no month', () => {
        const t = unfitTarget(unfit({ kind: 'budget_target', account: 'Category A', month: '2026-03-01' }));
        expect(t).toMatchObject({ kind: 'budget', month: '2026-03' });
        expect(t.text).toMatch(/^Category A · .+ target$/);
        expect(unfitTarget(unfit({ kind: 'budget_target', account: 'Category A', month: null })))
            .toEqual({ kind: 'budget', month: null, text: 'Category A' });
        expect(unfitTarget(unfit({ kind: 'budget_target', account: 'Category A', month: 'not a date' })))
            .toEqual({ kind: 'budget', month: null, text: 'Category A' });
    });

    it('links a reminder to the reminder, named by its payee when it has one', () => {
        expect(unfitTarget(unfit({ kind: 'reminder', reminderId: 'r1', payee: 'Payee 2' })))
            .toEqual({ kind: 'reminder', text: 'Payee 2 · reminder', search: { reminder: 'r1' } });
        expect(unfitTarget(unfit({ kind: 'reminder' })))
            .toEqual({ kind: 'reminder', text: 'Checking A · reminder', search: {} });
    });

    it('names an unknown kind and links nothing', () => {
        expect(unfitTarget(unfit({ kind: 'a_kind_from_a_newer_server' as UnfitAmountAdvisory['kind'] })))
            .toEqual({ kind: 'plain', text: 'Checking A' });
    });
});

describe('unfitReasonText', () => {
    it('says why Repair cannot set a category line, and nothing for a reason it does not know', () => {
        expect(unfitReasonText(unfit({ kind: 'transaction', reason: 'category-line-between-categories' })))
            .toBe('both lines are on categories, so Repair cannot set it');
        expect(unfitReasonText(unfit({ kind: 'transaction', reason: 'category-line-many-lines' })))
            .toBe('more than one account or category line, so Repair cannot set it');
        expect(unfitReasonText(unfit({ kind: 'transaction' }))).toBeNull();
        expect(unfitReasonText(unfit({ kind: 'transaction', reason: null }))).toBeNull();
        expect(unfitReasonText(unfit({
            kind: 'transaction', reason: 'a-reason-from-a-newer-server' as UnfitAmountAdvisory['reason'],
        }))).toBeNull();
    });
});
