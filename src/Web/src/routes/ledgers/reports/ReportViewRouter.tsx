import { useParams, useSearch } from '@tanstack/react-router';

import { useLayoutMode } from '@/lib/layoutMode';

import { AllocationPhone } from './phone/kinds/AllocationPhone';
import { BalancesPhone } from './phone/kinds/BalancesPhone';
import { GainsPhone } from './phone/kinds/GainsPhone';
import { HoldingsPerformancePhone } from './phone/kinds/HoldingsPerformancePhone';
import { IncomeExpensesPhone } from './phone/kinds/IncomeExpensesPhone';
import { InvestmentIncomePhone } from './phone/kinds/InvestmentIncomePhone';
import { LoanSchedulePhone } from './phone/kinds/LoanSchedulePhone';
import { NetWorthPhone } from './phone/kinds/NetWorthPhone';
import { PortfolioPhone } from './phone/kinds/PortfolioPhone';
import { ReturnsPhone } from './phone/kinds/ReturnsPhone';
import { TransactionsPhone } from './phone/kinds/TransactionsPhone';
import { ReportView } from './ReportView';
import type { ReportSearch } from './reportSpec';
import { useSavedReport } from './useSavedReport';

/**
 * The one `/reports/view` route's dispatcher (ADR-0132, ADR-0134, ADR-0135): the phone drawing of a report on a
 * phone layout, the desktop's `ReportView` everywhere else. The two are separate drawings over the same view
 * models, so a layout change swaps one for the other; the layout holds still while a sheet is open
 * (lib/layoutMode.ts), so a window change never drops what someone is typing into a report's Settings or Filter.
 *
 * The phone picks its view by the spec's `kind`, as the desktop does: a spec with no `kind` is Income and
 * Expenses, so a saved report or a link written before a second report existed opens as it always did. The
 * switch names every kind (one it did not name is a type error), so a new kind cannot fall through to the
 * aggregation. A Loan schedule link from a loan's register opens `LoanSchedulePhone` on a phone, as
 * on the desktop it opens the Loan schedule page.
 *
 * The saved report is read once here (the same read the frame makes, under one key) and handed to the views
 * that take it; a view reads the spec itself, from the same URL.
 */
export function ReportViewRouter() {
    const { layout } = useLayoutMode();
    return layout === 'phone' ? <ReportViewPhone /> : <ReportView />;
}

function ReportViewPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const { report } = useSavedReport(ledgerId, search.saved);
    switch (search.kind) {
        case 'returns': return <ReturnsPhone report={report} />;
        case 'transactions': return <TransactionsPhone />;
        case 'net-worth': return <NetWorthPhone />;
        case 'balances': return <BalancesPhone />;
        case 'portfolio': return <PortfolioPhone report={report} />;
        case 'allocation': return <AllocationPhone report={report} />;
        case 'gains': return <GainsPhone report={report} />;
        case 'investment-income': return <InvestmentIncomePhone report={report} />;
        case 'holdings-performance': return <HoldingsPerformancePhone report={report} />;
        case 'loan-schedule': return <LoanSchedulePhone report={report} />;
        case undefined: return <IncomeExpensesPhone />;
    }
}
