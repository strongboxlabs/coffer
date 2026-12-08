import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';

import { fetchReportLines, fetchReportLinesCsv, reportLinesQuery } from '@/lib/api';
import { triggerDownload } from '@/lib/download';
import { errorMessage } from '@/lib/errorMessage';
import { Button } from '@/components/ui/Button';
import { ContextMenu, type ContextMenuAnchor, type ContextMenuItem } from '@/components/ui/ContextMenu';
import type { ReportSpec } from '@/types/report';

import { csvBlob } from './reportExport';

/** A count as the reader's locale groups its thousands. */
const COUNT = new Intl.NumberFormat();

/**
 * A report's Export menu (ADR-0117 D7): the table as CSV, every transaction behind
 * the report as CSV, and Print. In the app's menu look: text and a hint on the right,
 * no icons or dividers.
 *
 * "Table as CSV" is built in the browser from the server's figures (reportExport).
 * "Transactions as CSV" is built by the server and holds every line, not one page;
 * its hint says how many, from the report's own count where it has one, else read
 * once the menu opens. "Print" prints the report as the print rules in index.css
 * lay it out. A report without a table to export, or without transactions behind
 * it, leaves its item out.
 *
 * An export holds the Export button until it settles, whatever changes on screen
 * meanwhile, so one press is one file. A failure is of the question it was asked
 * of, and the menu says it only while that question is on screen: once a setting
 * the server reads changes (a refusal of a file too large asks for a narrower
 * range), the menu no longer says it, and one that arrives after the change is
 * never said.
 *
 * A report of its own kind (ADR-0118) whose lines are not report lines hands the
 * server's file in as `serverCsv`: its label, its name, how it is fetched and, where
 * the report knows it, how many lines it holds (Investment income's "Transactions as
 * CSV", every income line of the report). It is listed where "Transactions as CSV"
 * is, and saved as that one is.
 */
export function ExportMenu({ ledgerId, question, table, transactions, serverCsv }: {
    ledgerId: string;
    /** The report's question as the server reads it: a failure is said only while this is unchanged. */
    question: string;
    /** The table's CSV and its file name. Absent where there is no table to export. */
    table?: { fileName: string; build: () => Promise<string> | string };
    /** The question whose lines the server writes, the file's name, and their count where known. */
    transactions?: { fileName: string; spec: ReportSpec; count?: number };
    /** A file the server writes for a report of its own kind: its menu label, its name, its fetch, its line count where known. */
    serverCsv?: { label: string; fileName: string; fetch: () => Promise<Blob>; count?: number };
}) {
    const [menu, setMenu] = useState<ContextMenuAnchor | null>(null);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<{ question: string; message: string } | null>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);

    // How many lines the file will hold, when the report does not already know:
    // one line read for the count it comes with, and only while the menu is open.
    const countQuery = useQuery({
        queryKey: ['report-lines', ledgerId, transactions ? reportLinesQuery(transactions.spec, null).toString() : '', 'count'],
        queryFn: () => fetchReportLines(ledgerId, transactions!.spec, null, 0, 1),
        enabled: menu !== null && transactions !== undefined && transactions.count === undefined,
    });
    const count = transactions?.count ?? countQuery.data?.count;

    const run = async (what: string, work: () => Promise<void>) => {
        // The question on screen at the press, which the file answers.
        const asked = question;
        setFailure(null);
        setBusy(true);
        try {
            await work();
        } catch (e) {
            setFailure({ question: asked, message: errorMessage(e, `Could not export the ${what}.`) });
        } finally {
            setBusy(false);
        }
    };
    const shownFailure = failure !== null && failure.question === question ? failure.message : null;

    const items: ContextMenuItem[] = [];
    if (table) {
        items.push({
            id: 'table',
            label: 'Table as CSV',
            shortcutHint: 'as shown',
            onSelect: () => void run('table', async () => {
                triggerDownload(csvBlob(await table.build()), table.fileName);
            }),
        });
    }
    if (transactions) {
        items.push({
            id: 'transactions',
            label: 'Transactions as CSV',
            shortcutHint: count === undefined ? undefined : `all ${COUNT.format(count)}`,
            onSelect: () => void run('transactions', async () => {
                const blob = await fetchReportLinesCsv(ledgerId, transactions.spec, null, transactions.fileName);
                triggerDownload(blob, transactions.fileName);
            }),
        });
    }
    if (serverCsv) {
        items.push({
            id: 'server-csv',
            label: serverCsv.label,
            shortcutHint: serverCsv.count === undefined ? undefined : `all ${COUNT.format(serverCsv.count)}`,
            onSelect: () => void run(serverCsv.label.replace(/ as CSV$/, '').toLowerCase(), async () => {
                triggerDownload(await serverCsv.fetch(), serverCsv.fileName);
            }),
        });
    }
    items.push({ id: 'print', label: 'Print', onSelect: () => window.print() });

    return (
        <div className="flex flex-col items-end gap-1">
            <Button
                ref={buttonRef}
                size="sm"
                variant="secondary"
                aria-haspopup="menu"
                aria-expanded={menu !== null}
                pending={busy}
                onClick={() => {
                    const r = buttonRef.current!.getBoundingClientRect();
                    setMenu({ x: r.left, y: r.bottom + 4 });
                }}
            >
                Export
                <ChevronDown aria-hidden className="size-icon-sm text-text-subtle" />
            </Button>
            {menu ? <ContextMenu anchor={menu} items={items} label="Export" onClose={() => setMenu(null)} /> : null}
            {shownFailure ? <p role="alert" className="text-[0.6875rem] text-state-danger">{shownFailure}</p> : null}
        </div>
    );
}
