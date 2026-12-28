import type { ReactNode } from 'react';

import type { AccountSummary, Benchmark } from '@/lib/types';
import type { ReportKind, SavedReport } from '@/types/report';

import { ExportMenu } from '../ExportMenu';
import { ReportHeader } from '../ReportHeader';
import { useReportSpec } from '../useReportSpec';
import { ReportFramePhone, type ReportFrameExports } from './ReportFramePhone';
import { defaultReportName, type SettingsContext } from './reportSettingsModel';

/**
 * The view the frame's tests mount: it does what a report view does (reads its spec from the URL and hands the
 * frame its patch), or draws the desktop's header over the same address for a test that holds the two to one
 * request. A file of its own so the kit that routes it exports no component (react-refresh).
 */

export interface FrameOptions {
    kind?: ReportKind;
    /** The URL's search, after the `?`. */
    search?: string;
    /** The saved reports the server holds. */
    reports?: SavedReport[];
    /** A name a POST or a PATCH is refused for, as one the owner already uses. */
    taken?: string;
    reader?: { id: string; username: string; displayName: string; isAdmin: boolean };
    /** The ledger's reporting currency, and the currency of its one account. */
    currency?: string;
    accounts?: AccountSummary[];
    benchmarks?: Benchmark[];
    /** The ledger's role for the reader. */
    role?: 'owner' | 'editor' | 'viewer';
    exports?: ReportFrameExports;
    context?: SettingsContext;
    status?: { running: boolean; failed: boolean };
    back?: { name: string; search: Record<string, unknown> };
    /** False for a report whose one setting is a control of its own body (the Loan schedule). */
    withSettings?: boolean;
    /** Draw the desktop's header (ReportHeader) in place of the phone's frame, for a test that holds the two to one request. */
    desktop?: boolean;
}



export function FrameHarness({ opts, children }: { opts: FrameOptions; children?: ReactNode }) {
    const { ledgerId, search, spec, title, patch } = useReportSpec(opts.kind, defaultReportName(opts.kind));
    if (opts.desktop) {
        const exp = opts.exports;
        return (
            <ReportHeader
                ledgerId={ledgerId}
                search={search}
                spec={spec}
                title={title}
                exportMenu={exp === undefined ? null : (
                    <ExportMenu
                        ledgerId={ledgerId}
                        question={exp.question}
                        table={exp.table}
                        transactions={exp.transactions}
                        serverCsv={exp.serverCsv}
                    />
                )}
            >
                {children ?? <p>Body A</p>}
            </ReportHeader>
        );
    }
    return (
        <ReportFramePhone
            kind={opts.kind}
            spec={spec}
            onSpecChange={patch}
            status={opts.status}
            exports={opts.exports}
            context={opts.context}
            withSettings={opts.withSettings}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            back={opts.back as any}
        >
            {children ?? <p>Body A</p>}
        </ReportFramePhone>
    );
}


