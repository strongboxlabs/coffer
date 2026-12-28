import {
    createRootRouteWithContext,
    createRoute,
    createRouter,
    redirect,
} from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';

import { RootLayout, AuthedOutlet } from '@/App';
import { LoginRouter } from '@/routes/login/LoginRouter';
import { RecoveryLoginRouter } from '@/routes/login/RecoveryLoginRouter';
import { SetupRouter } from '@/routes/setup/SetupRouter';
import { InviteRouter } from '@/routes/invite/InviteRouter';
import { AccountSecurityRouter } from '@/routes/account/AccountSecurityRouter';
import { HubRouter } from '@/routes/landing/HubRouter';
import { LaunchPage } from '@/routes/launch/LaunchPage';
import { ImportRouter } from '@/routes/imports/ImportRouter';
import { ConsentRouter } from '@/routes/oauth/ConsentRouter';
import { HomeRouter } from '@/routes/ledgers/home/HomeRouter';
import { RegisterRouter } from '@/routes/ledgers/register/RegisterRouter';
import { arrivalStatusOf, type RegisterArrivalStatus } from '@/routes/ledgers/register/shell/registerStatus';
import { SecuritiesRouter } from '@/routes/ledgers/security/SecuritiesRouter';
import { StructureRouter } from '@/routes/ledgers/structure/StructureRouter';
import { AccountsRouter } from '@/routes/ledgers/structure/AccountsRouter';
import { CategoriesRouter } from '@/routes/ledgers/structure/CategoriesRouter';
import { TagsRouter } from '@/routes/ledgers/structure/TagsRouter';
import { TagPageRouter } from '@/routes/ledgers/structure/TagPageRouter';
import { BudgetRouter } from '@/routes/ledgers/budget/BudgetRouter';
import { ReportsRouter } from './routes/ledgers/reports/ReportsRouter';
import { ReportViewRouter } from './routes/ledgers/reports/ReportViewRouter';
import type { ReportSearch } from './routes/ledgers/reports/reportSpec';
import { readAsOf } from './routes/ledgers/reports/asOf';
import type { ReportKind, ReportTaxTreatment, ReportTransactionKind } from './types/report';
import { SecurityRouter } from '@/routes/ledgers/security/SecurityRouter';
import { SettingsRouter } from '@/routes/ledgers/settings/SettingsRouter';
import { RemindersRouter } from '@/routes/ledgers/reminders/RemindersRouter';
import { validateRemindersSearch } from '@/routes/ledgers/reminders/remindersSearch';
import { validateAccountsSearch } from '@/routes/ledgers/accounts/accountsSearch';
import { coerceSettingsTab, type SettingsTab } from '@/routes/ledgers/settings/settingsTabs';
import { coerceSystemTab, type SystemTab } from '@/routes/system/SystemSettingsPage';
import { SystemRouter } from '@/routes/system/SystemRouter';
import { StyleGuidePage } from '@/routes/__styleguide/StyleGuidePage';
import { benchmarkSymbol } from '@/routes/ledgers/reports/returnsModel';
import { fetchCurrentUser } from '@/lib/api';

// Code-based route tree. Every route declaration lives here in
// reading order, top-to-bottom. The alternative (file-based routing
// with codegen) was rejected for this codebase — see memory
// feedback_frontend_engineering_posture: explicit over magic.
//
// The router context carries the TanStack Query client so route
// loaders can use it without prop-drilling.

export interface RouterContext {
    queryClient: QueryClient;
}

// --- Root --------------------------------------------------------------
// The root route is the shell that every other route renders inside.
// Component lives in App.tsx so this file has no React JSX — that
// makes the react-refresh boundary cleanly "components-only files
// for HMR-tracked code."
const rootRoute = createRootRouteWithContext<RouterContext>()({
    component: RootLayout,
});

// --- Public routes -----------------------------------------------------
const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/login',
    component: LoginRouter,
});

// /login/recovery — account-recovery fallback (ADR-0013). Public, like
// /login: the recovery code IS the credential. Reached from a link on the
// passkey sign-in page.
const recoveryLoginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/login/recovery',
    component: RecoveryLoginRouter,
});

// /setup/$token — the first-run bootstrap ceremony. Public because
// the bootstrap token IS the authentication credential at this point;
// the API validates it server-side. The token rides in the path
// rather than a query param so the operator can paste a single URL
// to the user without quoting concerns (ADR-0013 design).
const setupRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/setup/$token',
    component: SetupRouter,
});

// /invite/$token — accept an invite link (ADR-0083 slice B). Public, like /setup:
// the invite token IS the credential; the API validates it server-side.
const inviteRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/invite/$token',
    component: InviteRouter,
});

// --- Protected routes --------------------------------------------------
// `beforeLoad` runs before the route's component renders. We check
// the auth state via the API: if the request returns 401, the loader
// redirects to /login. The check is fast (single round trip) and
// happens once per route navigation; TanStack Query caches the user
// for subsequent reads.
//
// Why a server round trip instead of a localStorage flag: the cookie
// is HttpOnly (the SPA can't read it), so the only authoritative
// "am I authenticated" answer comes from the server. localStorage is
// also a XSS target — we don't store auth state client-side.
const authedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '_authed',
    beforeLoad: async ({ context, location }) => {
        try {
            await context.queryClient.fetchQuery({
                queryKey: ['me'],
                queryFn: fetchCurrentUser,
                staleTime: 30_000,
            });
        } catch (error) {
            if (isUnauthorized(error)) {
                throw redirect({
                    to: '/login',
                    // The page the session lapsed on, search string included (a budget month, a
                    // report's controls); the hash is not carried. A path with no search stays
                    // the bare path. `LoginPage` validates it (safeNextPath) before following it.
                    search: { next: location.pathname + location.searchStr },
                });
            }
            throw error;
        }
    },
    component: AuthedOutlet,
});

const landingRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/',
    component: HubRouter,
});

// /launch — where an installed Coffer opens (the manifest's start_url). Authed like every
// other surface, so a launch while signed out goes through sign-in and comes back here
// (the `next` the parent's redirect carries). It sends the reader on to the investment
// register they last had open, or to the ledger list, replacing its own history entry.
const launchRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/launch',
    component: LaunchPage,
});

// /imports/moneydance — create a new ledger from a Moneydance export
// (ADR-0071 D2). Authed; any user can seed a new ledger they own. Reached
// from the "Import from Moneydance" action on the landing page.
const importLedgerRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/imports/moneydance',
    component: ImportRouter,
});

// (No /welcome route, per ADR-0088: setup creates no ledger, the importer is
// in-app, and the ledger hub at `/` is the post-setup landing.)

// /ledgers/$ledgerId — the ledger's home screen, the Overview (ADR-0056 as amended).
const ledgerDetailRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId',
    component: HomeRouter,
});

// Structure (ADR-0111) — the three lists that describe a ledger, one page with a
// tab for each: Accounts, Categories and Tags. A layout with no path of its own: it
// owns the trail, the heading and the tab strip, and each tab keeps the URL it had
// before the three pages were joined, so every existing link still lands where it did.
const structureRoute = createRoute({
    getParentRoute: () => authedRoute,
    id: '_structure',
    component: StructureRouter,
});

// /ledgers/$ledgerId/accounts — the Accounts tab: accounts management (ADR-0050),
// create / edit across the real account types. Distinct from the
// /accounts/$accountId register route below (that one carries the id segment);
// the router matches by specificity.
const accountsManagementRoute = createRoute({
    getParentRoute: () => structureRoute,
    path: '/ledgers/$ledgerId/accounts',
    component: AccountsRouter,
    // `edit=<id>` opens that account's editor on arrival: the consistency check's
    // advisories link an opening balance, a loan's terms or a currency there.
    validateSearch: validateAccountsSearch,
});

// /ledgers/$ledgerId/accounts/$accountId — per-account register
// (virtualised). Sibling route rather than nested under the detail
// route because the register is a full-page surface, not a child of
// the accounts list — they're alternative views into the same
// ledger.
//
// Search params:
//   * `focus` (optional) — owning header id of a row the register
//     should scroll-to + focus on load. Used by the "Show other side"
//     row action to navigate from one account's register to its
//     counterparty with the matching transaction still in view.
// /ledgers/$ledgerId/securities — Securities catalog (slice A3).
// Full management surface; the Ledger Hub's Securities section links
// here for search / add / edit / deactivate.
const securitiesCatalogRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/securities',
    component: SecuritiesRouter,
});

// /ledgers/$ledgerId/settings — per-ledger settings (ADR-0037
// slice 2). Tabbed surface; snapshots is the only inhabitant in
// v1. Future neighbors (rename ledger, delete ledger, etc.) land
// alongside.
const settingsRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/settings',
    component: SettingsRouter,
    // Active tab is URL state (ADR-0069 nav swap): tabs deep-link + survive
    // refresh, and the Overview's "View activity" link targets the Activity
    // tab. Absent → no key (the desktop reads General; the phone reads the section
    // index). An explicit tab is kept, General included, because on the phone it is
    // a section's page and not the index; an unknown one is coerced to General.
    // `check` is an ARRIVAL instruction, not a view: it asks the General tab to run
    // the consistency check once on landing, so a notification saying "your
    // projections drifted" can hand the reader the check and its repair instead of
    // a panel that shows nothing until they press a button themselves.
    //
    // Not a boolean toggle in state, because the check is expensive — it walks every
    // position — and nothing should run it except an explicit act by the reader. The
    // param is consumed and stripped on arrival so a refresh does not re-run it.
    validateSearch: (
        search: Record<string, unknown>,
    ): { tab?: SettingsTab; check?: true } => {
        const check = search.check === true || search.check === '1' ? true as const : undefined;
        return {
            ...(search.tab === undefined ? {} : { tab: coerceSettingsTab(search.tab) }),
            ...(check ? { check } : {}),
        };
    },
});

// /ledgers/$ledgerId/reminders — recurring-transaction reminders hub
// (ADR-0049): calendar + agenda (Upcoming) and the series List. Sibling of
// settings/feeds — a per-ledger surface, not a drilldown from the accounts list.
const remindersRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/reminders',
    component: RemindersRouter,
    validateSearch: validateRemindersSearch,
});

// /ledgers/$ledgerId/categories — the Categories tab (ADR-0069 nav swap: promoted
// from a Settings tab to a top-level nav surface, now one tab of Structure). Manage
// the income / expense hierarchy; each category links to its register. Activity
// moved the other way — into a Settings tab (?tab=activity).
const categoriesRoute = createRoute({
    getParentRoute: () => structureRoute,
    path: '/ledgers/$ledgerId/categories',
    component: CategoriesRouter,
});

// /ledgers/$ledgerId/tags — the Tags tab (Tags v1). Manage the tag dictionary
// (rename / recolour / merge / delete / cleanup).
const tagsRoute = createRoute({
    getParentRoute: () => structureRoute,
    path: '/ledgers/$ledgerId/tags',
    component: TagsRouter,
});

// /ledgers/$ledgerId/tags/$tagId — what one tag labels, across every account (ADR-0111 D6).
// Opened from a tag's name. A page of its own rather than a child of the Structure layout,
// because it has its own heading and trail: the Tags tab is where it is reached from, not where
// it lives. The rail still lights Structure for it (the entry names the /tags prefix).
const taggedTransactionsRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/tags/$tagId',
    component: TagPageRouter,
});

// /ledgers/$ledgerId/budget — spend this month against what is typical per
// category. A sibling of Structure (Accounts / Categories / Tags) rather than a Settings tab: a budget
// is checked, not configured.
const budgetRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/budget',
    component: BudgetRouter,
    // The month lives in the URL, not in component state. As state it would
    // make the page un-linkable and lose the month on every round trip:
    // open a category's register, press Back, and you land on the CURRENT
    // month having forgotten which one you were reading. Omitted means "this
    // month", so the bare path keeps working and stays the canonical entry.
    validateSearch: (search: Record<string, unknown>): { month?: string } =>
        typeof search.month === 'string' && /^\d{4}-\d{2}$/.test(search.month)
            ? { month: search.month }
            : {},
});

// /ledgers/$ledgerId/securities/$securityId — Securities Detail.
// Hero + tabs: Holdings, Transactions, Prices. `?tab=` names the one showing; absent is
// Holdings, so the bare path stays the canonical entry.
const securityDetailRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/securities/$securityId',
    component: SecurityRouter,
    validateSearch: (search: Record<string, unknown>): { tab?: 'transactions' | 'prices' } =>
        search.tab === 'transactions' || search.tab === 'prices' ? { tab: search.tab } : {},
});

const registerRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/accounts/$accountId',
    // A4.d Phase 1: dispatcher picks BankRegisterPage (today = the
    // legacy RegisterPage) or InvestmentRegisterPage based on the
    // resolved account's type. Bank/credit/cash/asset/liability/loan
    // accounts continue to use RegisterPage unchanged; investment
    // accounts get the new standalone page (ADR-0030 §3).
    component: RegisterRouter,
    // Return an object whose `focus` key is conditionally present
    // (not always-present-with-undefined). That distinction matters
    // to TanStack Router's type inference: if `focus` is always in
    // the returned object, `search` becomes required on every `<Link
    // to="/ledgers/...">` even when the caller doesn't care about
    // focus. The branched return narrows the inferred type to
    // `{ focus?: string }`, making the param truly optional at the
    // call site.
    // `subcategories` joins it on the same terms: present only when true, so an
    // ordinary account register keeps the URL it has always had. It decides
    // which register you are reading — a category alone, or the category and
    // its descendants — which is why it belongs in the URL rather than in
    // component state: the budget links here with it ON (its rows are
    // rollups), and Back has to bring you back to what you were reading.
    // `status` is an ARRIVAL instruction, like settings' `check`: it opens the
    // register on its Needs review view, which is how the home screen's review counts
    // land on the rows they count, or on its Hidden view, which is how a link to a
    // hidden row lands on the one view that shows it (ADR-0072 D1). Only those values
    // (`arrivalStatusOf`); the view is the register's own state after arrival.
    validateSearch: (
        search: Record<string, unknown>,
    ): { focus?: string; subcategories?: true; status?: RegisterArrivalStatus } => {
        const status = arrivalStatusOf(search.status);
        return {
            ...(typeof search.focus === 'string' ? { focus: search.focus } : {}),
            ...(status !== undefined ? { status } : {}),
            // Accept the string forms too — a hand-typed or copied URL carries
            // `subcategories=true`, not a JSON boolean.
            ...(search.subcategories === true
                || search.subcategories === 'true'
                || search.subcategories === '1'
                ? { subcategories: true as const }
                : {}),
        };
    },
});

// /system — deployment-wide (non-ledger) settings (ADR-0060): About (everyone)
// + Backups (admin-only tab). No admin gate on the route itself — About is
// universal; the Backups tab self-hides for non-admins and the
// /api/admin/backups endpoints are RequireAdmin server-side regardless.
const systemRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/system',
    component: SystemRouter,
    // Active tab is URL state, same contract as the per-ledger settings route
    // above (ADR-0069 / ADR-0090): tabs deep-link and survive refresh, and the
    // sidebar's System section links straight to them. Absent → no key (the desktop
    // reads About; the phone reads the section index). An explicit tab is kept, About
    // included, because on the phone it is a section's page and not the index; an
    // unknown one is coerced to About.
    //
    // Component state seeded ONLY from ?tab=backups (the Drive OAuth callback)
    // would make ?tab=mcp silently render About and leave the URL stale when
    // switching tabs.
    validateSearch: (search: Record<string, unknown>): { tab?: SystemTab } =>
        search.tab === undefined ? {} : { tab: coerceSystemTab(search.tab) },
});

// /account/security — per-user passkey + recovery-code management
// (ADR-0013 follow-through). Authed; the landing spot after a recovery-code
// sign-in (?recovered shows a re-key nudge).
const accountSecurityRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/account/security',
    component: AccountSecurityRouter,
    validateSearch: (search: Record<string, unknown>): { recovered?: boolean } =>
        search.recovered === true || search.recovered === 'true' ? { recovered: true } : {},
});

// /oauth/consent — OAuth authorization consent (ADR-0063). Authed: /oauth/authorize
// (server) redirects an authenticated-but-not-yet-consented user here with the
// OAuth request preserved in the query; Allow/Deny POST it back to the server.
const oauthConsentRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/oauth/consent',
    component: ConsentRouter,
});

// /__styleguide — dev-only route that renders every token + primitive
// from ADR-0021 in one auditable surface. Gated on `import.meta.env.DEV`
// so it's literally absent from the production bundle (the route is
// excluded from the tree, not just rendered conditionally). The
// double-underscore prefix is the convention for "system" routes that
// aren't part of the product surface.
const devRoutes = import.meta.env.DEV
    ? [
          createRoute({
              getParentRoute: () => rootRoute,
              path: '/__styleguide',
              component: StyleGuidePage,
          }),
      ]
    : [];

// --- Tree assembly -----------------------------------------------------
// /ledgers/$ledgerId/reports — the Reports destination (ADR-0104 D1). One
// place, with the canned catalog and the memorized list behind it.
const reportsRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/reports',
    component: ReportsRouter,
});

// /ledgers/$ledgerId/reports/view — one report. The whole spec is in the
// search params, because the summary endpoint is a GET and a report someone is
// reading should be a link they can send. A control's change replaces the
// history entry rather than adding one, so Back leaves the report rather than
// stepping through every adjustment made to it.
const reportViewRoute = createRoute({
    getParentRoute: () => authedRoute,
    path: '/ledgers/$ledgerId/reports/view',
    component: ReportViewRouter,
    validateSearch: (search: Record<string, unknown>): ReportSearch => {
        // The report this one was opened from (a drill-down's "Open as Transactions
        // report"), read by the same rules, one level deep: its own `back` is not read.
        const back = search.back;
        return {
            ...readReportSearch(search),
            back: back !== null && typeof back === 'object' && !Array.isArray(back)
                ? readReportSearch(back as Record<string, unknown>)
                : undefined,
        };
    },
});

/** Every report's marker; the aggregation has none. */
const REPORT_KINDS: readonly ReportKind[] = [
    'returns', 'transactions', 'net-worth', 'balances', 'portfolio', 'allocation', 'gains', 'investment-income', 'holdings-performance', 'loan-schedule',
];

/** Capital gains' tax treatments, as its filter names them. */
const TAX_TREATMENTS: readonly ReportTaxTreatment[] = ['Taxable', 'TaxDeferred', 'TaxFree', 'Other', 'NotSet'];

/** One report's search as the URL carries it, every value checked (reportViewRoute). */
function readReportSearch(search: Record<string, unknown>): Omit<ReportSearch, 'back'> {
    const str = (k: string) => (typeof search[k] === 'string' ? (search[k] as string) : undefined);
    // Free text the router's own parser may have read as a number or a
    // boolean (a hand-typed `?text=2024`): it was typed as text.
    const text = (k: string) => {
        const raw = search[k];
        const v = typeof raw === 'string' ? raw
            : typeof raw === 'number' || typeof raw === 'boolean' ? String(raw)
            : undefined;
        return v === undefined || v.trim() === '' ? undefined : v;
    };
    // A list filter: an array, or one bare value (a hand-typed
    // `?accountIds=a`). Its values are strings; a payee whose name is all digits
    // comes back from the router's parser as a number and is read as the name.
    // Repeats are dropped, and an empty list is no filter at all.
    const list = (k: string): string[] | undefined => {
        const raw = search[k];
        const items = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
        const out = [...new Set(items
            .map((v) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''))
            .filter((v) => v !== ''))];
        return out.length > 0 ? out : undefined;
    };
    const num = (k: string) => {
        const raw = search[k];
        const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
        return Number.isFinite(n) ? n : undefined;
    };
    const bool = (k: string) => {
        const raw = search[k];
        if (typeof raw === 'boolean') return raw;
        if (raw === 'true') return true;
        if (raw === 'false') return false;
        return undefined;
    };
    // Unknown values are DROPPED rather than passed through. A typo in a
    // hand-edited URL then falls back to the default instead of reaching
    // the API as a 400 the page has no way to explain.
    const oneOf = <T extends string>(k: string, allowed: readonly T[]): T | undefined => {
        const v = str(k);
        return v !== undefined && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
    };
    // A size: an amount filter compares absolute values, so a negative
    // bound is no bound the server would take.
    const size = (k: string) => {
        const n = num(k);
        return n !== undefined && n >= 0 ? n : undefined;
    };
    const kinds = list('kinds')?.filter(
        (k): k is ReportTransactionKind => k === 'Expense' || k === 'Income' || k === 'Transfer',
    );
    const taxTreatments = list('taxTreatments')?.filter((t): t is ReportTaxTreatment =>
        (TAX_TREATMENTS as readonly string[]).includes(t));
    const kind = oneOf('kind', REPORT_KINDS);
    // Returns took one account and "and each account" before it took a list and Show
    // each account (ADR-0118): an old link's keys read as what they meant, the new
    // keys winning where both are carried. Only Returns had them.
    const legacyAccountId = kind === 'returns' ? str('accountId') : undefined;
    const legacyEach = kind === 'returns' ? bool('includeAccounts') : undefined;
    return {
        measure: oneOf('measure', ['Spending', 'Income', 'Net'] as const),
        groupBy: oneOf('groupBy', ['Category', 'Account', 'Payee', 'Tag', 'CategoryKind'] as const),
        bucket: oneOf('bucket', ['None', 'Day', 'Month', 'Quarter', 'Year'] as const),
        dateMode: oneOf('dateMode', ['Static', 'Sliding'] as const),
        windowUnit: oneOf('windowUnit', ['Day', 'Month', 'Quarter', 'Year'] as const),
        windowCount: num('windowCount'),
        windowAlign: bool('windowAlign'),
        windowComplete: bool('windowComplete'),
        rollup: bool('rollup'),
        topN: num('topN'),
        from: str('from'),
        to: str('to'),
        dateBasis: oneOf('dateBasis', ['Posted', 'Tax'] as const),
        compare: oneOf('compare', ['PreviousPeriod', 'PreviousYear'] as const),
        accountIds: list('accountIds') ?? (legacyAccountId !== undefined && legacyAccountId !== '' ? [legacyAccountId] : undefined),
        categoryIds: list('categoryIds'),
        payees: list('payees'),
        noPayee: bool('noPayee'),
        // The tags filter took one tag before it took several: an old link's
        // `tagId` is the one-tag list it meant.
        tagIds: list('tagIds') ?? list('tagId'),
        untagged: bool('untagged'),
        minAmount: size('minAmount'),
        maxAmount: size('maxAmount'),
        text: text('text'),
        cleared: oneOf('cleared', ['Cleared', 'NotCleared'] as const),
        sortBy: oneOf('sortBy', [
            'Group', 'Total', 'Average', 'Percent', 'Change', 'Date', 'Amount', 'Payee',
        ] as const),
        sortDir: oneOf('sortDir', ['asc', 'desc'] as const),
        kinds: kinds !== undefined && kinds.length > 0 ? kinds : undefined,
        // Which report: every report but the aggregation is marked, and no
        // marker is the aggregation, so an older saved row or link reads as
        // it always did. A marker the app does not know is dropped with it.
        kind,
        returnsShow: oneOf('returnsShow', ['index', 'gain'] as const),
        showEachAccount: bool('showEachAccount')
            ?? (legacyEach !== undefined ? legacyEach && (legacyAccountId === undefined || legacyAccountId === '') : undefined),
        // The balance, investment and loan reports' own keys (ADR-0118): an as-of
        // preset or a calendar day, a grouping, the security and tax-treatment
        // filters, and the loan.
        asOf: readAsOf(search.asOf),
        grouping: oneOf('grouping', [
            'Type', 'Folder', 'Security', 'Account', 'AssetClass', 'Region', 'Vehicle', 'TaxTreatment', 'Category',
        ] as const),
        securityIds: list('securityIds'),
        taxTreatments: taxTreatments !== undefined && taxTreatments.length > 0 ? taxTreatments : undefined,
        loanAccountId: str('loanAccountId'),
        // A symbol's shape only, as the server checks it (ADR-0114 D1): one the
        // ledger no longer holds still reads, and its footnote says so.
        benchmark: benchmarkSymbol(str('benchmark')),
        // Holdings performance: only `false` is a choice; shown is the absence of the key.
        showInactive: bool('showInactive') === false ? false : undefined,
        // The table/chart choice (and the bar shape) ride in the URL too;
        // the Returns view opens as a chart and needs the choice to survive.
        view: oneOf('view', ['table', 'chart'] as const),
        chartStack: oneOf('chartStack', ['stacked', 'grouped'] as const),
        saved: str('saved'),
        name: str('name'),
    };
}

const routeTree = rootRoute.addChildren([
    loginRoute,
    recoveryLoginRoute,
    setupRoute,
    inviteRoute,
    authedRoute.addChildren([
        landingRoute,
        launchRoute,
        importLedgerRoute,
        ledgerDetailRoute,
        structureRoute.addChildren([accountsManagementRoute, categoriesRoute, tagsRoute]),
        taggedTransactionsRoute,
        securitiesCatalogRoute,
        securityDetailRoute,
        settingsRoute,
        remindersRoute,
    budgetRoute,
    reportsRoute,
    reportViewRoute,
        registerRoute,
        systemRoute,
        accountSecurityRoute,
        oauthConsentRoute,
    ]),
    ...devRoutes,
]);

export function createAppRouter(queryClient: QueryClient) {
    return createRouter({
        routeTree,
        defaultPreload: 'intent',
        context: { queryClient },
    });
}

/** Module-augmentation so router calls are type-safe. */
declare module '@tanstack/react-router' {
    interface Register {
        router: ReturnType<typeof createAppRouter>;
    }
}

function isUnauthorized(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        (error as { status: unknown }).status === 401
    );
}
