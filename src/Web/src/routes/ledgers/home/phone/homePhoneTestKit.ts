// What the phone Overview's tests share, from one import: the home screen's stubbed API and
// fixtures (`homeStub`, every read the page makes, mocked at `fetch`) and the render helpers.
//
// A barrel with no JSX, so it is a `.ts`: the fixtures' names (`CARD`, `CHECKING`, `LEDGER`,
// `TODAY`) read as components to react-refresh/only-export-components, and the router and the
// page are drawn in `homePhoneRender.tsx`, which exports functions only. Every name and figure
// is synthetic.

export {
    account, budget, CARD, CHECKING, bankRow, homeStub, investmentRow, layoutWith, LEDGER, occurrence, overview,
    schedule, series, splitEntry, TODAY, txnEntry,
} from '../homeTestFixtures';
export { installHomePhoneHarness, renderHomePhone } from './homePhoneRender';
