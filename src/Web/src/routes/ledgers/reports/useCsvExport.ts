import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { fetchReportLines, fetchReportLinesCsv, reportLinesQuery } from '@/lib/api';
import { triggerDownload } from '@/lib/download';
import { errorMessage } from '@/lib/errorMessage';
import type { ReportSpec } from '@/types/report';

import { csvBlob } from './reportExport';

/** A count as the reader's locale groups its thousands. */
const COUNT = new Intl.NumberFormat();

/** A file an export saves: text built in the browser (saved as CSV), or a file the server wrote. */
export interface CsvFile {
    content: string | Blob;
    fileName: string;
}

export interface CsvExport {
    /** An export is in flight: one press is one file, whatever changes on screen meanwhile. */
    busy: boolean;
    /** The failure to say, only while the question it was of is on screen. */
    failure: string | null;
    /**
     * Run an export and save its file. A failure is said in the error's own words, else
     * `fallback`, and belongs to the question on screen at the press.
     */
    run: (fallback: string, work: () => Promise<CsvFile> | CsvFile) => Promise<void>;
}

/**
 * The state every CSV export shares (the Export menu, the drill panel, the investment side
 * panels; the phone's actions sheet and drill sheet): busy until the work settles, and a failure
 * kept with the question it was asked of.
 *
 * A failure is of the question it was asked of, and `failure` says it only while that question is
 * on screen: once a setting the server reads changes (a refusal of a file too large asks for a
 * narrower range), it is no longer said, and one that arrives after the change is never said.
 * Surfaces with no changing question pass none, so a failure stays until the next press.
 */
export function useCsvExport(question?: string): CsvExport {
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<{ question: string | undefined; message: string } | null>(null);

    const run = async (fallback: string, work: () => Promise<CsvFile> | CsvFile) => {
        // The question on screen at the press, which the file answers.
        const asked = question;
        setFailure(null);
        setBusy(true);
        try {
            const file = await work();
            triggerDownload(typeof file.content === 'string' ? csvBlob(file.content) : file.content, file.fileName);
        } catch (e) {
            setFailure({ question: asked, message: errorMessage(e, fallback) });
        } finally {
            setBusy(false);
        }
    };

    return { busy, failure: failure !== null && failure.question === question ? failure.message : null, run };
}

export interface CsvItem {
    id: 'table' | 'transactions' | 'server-csv';
    label: string;
    /** What the item says beside its label: "as shown", "all 12". */
    hint: string | undefined;
    run: () => void;
}

export interface ReportCsvItems {
    items: CsvItem[];
    busy: boolean;
    failure: string | null;
}

/**
 * A report's CSV exports as a list (ADR-0117 D7): the table as CSV, every transaction behind the
 * report as CSV, and the file a report of its own kind has the server write. A report without a
 * table to export, or without transactions behind it, leaves its item out. The desktop's Export
 * menu lists them with Print; the phone's actions sheet lists them without.
 *
 * "Table as CSV" is built in the browser from the server's figures (reportExport). "Transactions
 * as CSV" is built by the server and holds every line, not one page; its hint says how many, from
 * the report's own count where it has one, else read once `open`.
 *
 * A report of its own kind (ADR-0118) whose lines are not report lines hands the server's file in
 * as `serverCsv`: its label, its name, how it is fetched and, where the report knows it, how many
 * lines it holds. It is listed where "Transactions as CSV" is, and saved as that one is.
 */
export function useReportCsvItems({ ledgerId, question, table, transactions, serverCsv, open }: {
    ledgerId: string;
    /** The report's question as the server reads it: a failure is said only while this is unchanged. */
    question: string;
    /** The table's CSV and its file name. Absent where there is no table to export. */
    table?: { fileName: string; build: () => Promise<string> | string };
    /** The question whose lines the server writes, the file's name, and their count where known. */
    transactions?: { fileName: string; spec: ReportSpec; count?: number };
    /** A file the server writes for a report of its own kind: its label, its name, its fetch, its line count where known. */
    serverCsv?: { label: string; fileName: string; fetch: () => Promise<Blob>; count?: number };
    /** Whether the menu or sheet that lists them is open: the count is read only then. */
    open: boolean;
}): ReportCsvItems {
    const exporter = useCsvExport(question);

    // How many lines the file will hold, when the report does not already know: one line read for
    // the count it comes with, and only while the list is open.
    const countQuery = useQuery({
        queryKey: ['report-lines', ledgerId, transactions ? reportLinesQuery(transactions.spec, null).toString() : '', 'count'],
        queryFn: () => fetchReportLines(ledgerId, transactions!.spec, null, 0, 1),
        enabled: open && transactions !== undefined && transactions.count === undefined,
    });
    const count = transactions?.count ?? countQuery.data?.count;

    const items: CsvItem[] = [];
    if (table) {
        items.push({
            id: 'table',
            label: 'Table as CSV',
            hint: 'as shown',
            run: () => void exporter.run('Could not export the table.', async () => ({
                content: await table.build(),
                fileName: table.fileName,
            })),
        });
    }
    if (transactions) {
        items.push({
            id: 'transactions',
            label: 'Transactions as CSV',
            hint: count === undefined ? undefined : `all ${COUNT.format(count)}`,
            run: () => void exporter.run('Could not export the transactions.', async () => ({
                content: await fetchReportLinesCsv(ledgerId, transactions.spec, null, transactions.fileName),
                fileName: transactions.fileName,
            })),
        });
    }
    if (serverCsv) {
        items.push({
            id: 'server-csv',
            label: serverCsv.label,
            hint: serverCsv.count === undefined ? undefined : `all ${COUNT.format(serverCsv.count)}`,
            run: () => void exporter.run(
                `Could not export the ${serverCsv.label.replace(/ as CSV$/, '').toLowerCase()}.`,
                async () => ({ content: await serverCsv.fetch(), fileName: serverCsv.fileName }),
            ),
        });
    }
    return { items, busy: exporter.busy, failure: exporter.failure };
}
