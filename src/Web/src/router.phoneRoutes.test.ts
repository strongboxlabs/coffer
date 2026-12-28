import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

import { AccountSecurityRouter } from '@/routes/account/AccountSecurityRouter';
import { ImportRouter } from '@/routes/imports/ImportRouter';
import { InviteRouter } from '@/routes/invite/InviteRouter';
import { HubRouter } from '@/routes/landing/HubRouter';
import { BudgetRouter } from '@/routes/ledgers/budget/BudgetRouter';
import { HomeRouter } from '@/routes/ledgers/home/HomeRouter';
import { RegisterRouter } from '@/routes/ledgers/register/RegisterRouter';
import { RemindersRouter } from '@/routes/ledgers/reminders/RemindersRouter';
import { ReportViewRouter } from '@/routes/ledgers/reports/ReportViewRouter';
import { ReportsRouter } from '@/routes/ledgers/reports/ReportsRouter';
import { SecuritiesRouter } from '@/routes/ledgers/security/SecuritiesRouter';
import { SecurityRouter } from '@/routes/ledgers/security/SecurityRouter';
import { SettingsRouter } from '@/routes/ledgers/settings/SettingsRouter';
import { AccountsRouter } from '@/routes/ledgers/structure/AccountsRouter';
import { CategoriesRouter } from '@/routes/ledgers/structure/CategoriesRouter';
import { StructureRouter } from '@/routes/ledgers/structure/StructureRouter';
import { TagPageRouter } from '@/routes/ledgers/structure/TagPageRouter';
import { TagsRouter } from '@/routes/ledgers/structure/TagsRouter';
import { LoginRouter } from '@/routes/login/LoginRouter';
import { RecoveryLoginRouter } from '@/routes/login/RecoveryLoginRouter';
import { ConsentRouter } from '@/routes/oauth/ConsentRouter';
import { SetupRouter } from '@/routes/setup/SetupRouter';
import { SystemRouter } from '@/routes/system/SystemRouter';

import { createAppRouter } from './router';

// Every page route is mounted through its dispatcher (ADR-0132, ADR-0134, ADR-0135), never through
// the desktop page directly: a route that named the page would draw the desktop layout on a phone
// whatever the preference says, and every dispatcher test would still pass.

type RouteLike = { id: string; fullPath: string; options: { component?: unknown } };

const router = createAppRouter(new QueryClient());
const routes = router.routesById as unknown as Record<string, RouteLike>;
const componentOfPath = (path: string) =>
    (router.routesByPath as unknown as Record<string, RouteLike>)[path]?.options.component;

describe('the routes that have a phone drawing', () => {
    it.each([
        ['/login', LoginRouter],
        ['/login/recovery', RecoveryLoginRouter],
        ['/setup/$token', SetupRouter],
        ['/invite/$token', InviteRouter],
        ['/', HubRouter],
        ['/imports/moneydance', ImportRouter],
        ['/ledgers/$ledgerId', HomeRouter],
        ['/ledgers/$ledgerId/accounts', AccountsRouter],
        ['/ledgers/$ledgerId/categories', CategoriesRouter],
        ['/ledgers/$ledgerId/tags', TagsRouter],
        ['/ledgers/$ledgerId/tags/$tagId', TagPageRouter],
        ['/ledgers/$ledgerId/securities', SecuritiesRouter],
        ['/ledgers/$ledgerId/securities/$securityId', SecurityRouter],
        ['/ledgers/$ledgerId/settings', SettingsRouter],
        ['/ledgers/$ledgerId/reminders', RemindersRouter],
        ['/ledgers/$ledgerId/budget', BudgetRouter],
        ['/ledgers/$ledgerId/reports', ReportsRouter],
        ['/ledgers/$ledgerId/reports/view', ReportViewRouter],
        ['/ledgers/$ledgerId/accounts/$accountId', RegisterRouter],
        ['/system', SystemRouter],
        ['/account/security', AccountSecurityRouter],
        ['/oauth/consent', ConsentRouter],
    ])('%s is mounted through its dispatcher', (path, dispatcher) => {
        expect(componentOfPath(path)).toBe(dispatcher);
    });

    // The Structure layout has an id and no path of its own, so `routesByPath` never lists it.
    it('the Structure layout is mounted through its dispatcher', () => {
        expect(routes['/_authed/_structure']?.options.component).toBe(StructureRouter);
    });
});

// The fail-closed catalog. It walks every route the router holds, so a page route added later is
// caught the day it is added: it either gets a dispatcher here or an entry in EXCLUDED with its reason.
// An entry here is a decision, reviewed with the route; the reasons are the whole justification.
const EXCLUDED: Record<string, string> = {
    __root__: 'The root layout: the shell every route renders inside, no page of its own.',
    '/_authed': 'The signed-in layout: it checks the session and renders an outlet, no page of its own.',
    '/_authed/launch':
        'A forwarding step, not a page: it sends the reader to the register they last had open, or to the ledger list, replacing its own history entry, and draws only a placeholder while it decides.',
    '/__styleguide':
        'The development-only token catalogue (absent from a production build); it documents the desktop tokens and has no phone drawing.',
};

describe('every page route is mounted through a dispatcher (fail-closed catalog)', () => {
    // The dispatchers by route id: one source for the walk below.
    const DISPATCHERS: Record<string, unknown> = {
        '/login': LoginRouter,
        '/login/recovery': RecoveryLoginRouter,
        '/setup/$token': SetupRouter,
        '/invite/$token': InviteRouter,
        '/_authed/': HubRouter,
        '/_authed/imports/moneydance': ImportRouter,
        '/_authed/ledgers/$ledgerId': HomeRouter,
        '/_authed/_structure': StructureRouter,
        '/_authed/_structure/ledgers/$ledgerId/accounts': AccountsRouter,
        '/_authed/_structure/ledgers/$ledgerId/categories': CategoriesRouter,
        '/_authed/_structure/ledgers/$ledgerId/tags': TagsRouter,
        '/_authed/ledgers/$ledgerId/tags/$tagId': TagPageRouter,
        '/_authed/ledgers/$ledgerId/securities': SecuritiesRouter,
        '/_authed/ledgers/$ledgerId/securities/$securityId': SecurityRouter,
        '/_authed/ledgers/$ledgerId/settings': SettingsRouter,
        '/_authed/ledgers/$ledgerId/reminders': RemindersRouter,
        '/_authed/ledgers/$ledgerId/budget': BudgetRouter,
        '/_authed/ledgers/$ledgerId/reports': ReportsRouter,
        '/_authed/ledgers/$ledgerId/reports/view': ReportViewRouter,
        '/_authed/ledgers/$ledgerId/accounts/$accountId': RegisterRouter,
        '/_authed/system': SystemRouter,
        '/_authed/account/security': AccountSecurityRouter,
        '/_authed/oauth/consent': ConsentRouter,
    };

    const ids = Object.keys(routes);

    it('walks the routes the router holds', () => {
        // A walk that found nothing would pass every check below.
        expect(ids.length).toBeGreaterThanOrEqual(Object.keys(DISPATCHERS).length);
    });

    it.each(ids.filter((id) => !(id in EXCLUDED)))('%s has a dispatcher row and draws it', (id) => {
        expect(Object.keys(DISPATCHERS), `route ${id} has no dispatcher row and no exclusion`).toContain(id);
        expect(routes[id]?.options.component).toBe(DISPATCHERS[id]);
    });

    it('every dispatcher row and every exclusion names a route that exists', () => {
        for (const id of [...Object.keys(DISPATCHERS), ...Object.keys(EXCLUDED)]) {
            expect(ids, `no route has the id ${id}`).toContain(id);
        }
    });

    it('no route is both excluded and given a dispatcher', () => {
        for (const id of Object.keys(EXCLUDED)) expect(DISPATCHERS).not.toHaveProperty(id);
    });
});
