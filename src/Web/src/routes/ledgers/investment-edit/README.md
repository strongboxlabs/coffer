# Investment transaction editor (A4.c.3)

Implementation surface for ADR-0029. The editor is mounted on the
investment register's strategy via `RegisterStrategy.Editor` —
brokerage rows route here; bank-shape rows continue to use
`../TxnRowEdit.tsx`. On a phone layout the investment register hosts the
phone editor sheet instead, over the same hook (see "Logic and layout" below).

## Folder layout

Principal files (not exhaustive; the folder also holds `accountDefaults.ts`,
`editContext.ts`, `hintToDraft.ts`, `inheritedAfterSave.ts`, `legsToDraft.ts`
and, under `fields/`, `FifoPreviewPopover.tsx`, `TransferAmountField.tsx`,
`moneyText.ts` and `useIdBackedTypeahead.ts`):

```
investment-edit/
├── README.md                     this file
├── InvestmentTxnRowEdit.tsx      the desktop layout: fields on a register row or in a
│                                 dialog, and the keys that cancel and save from a field
├── actionLayout.ts               ACTION × field matrix (data, not switches)
├── validation.ts                 pure per-action validation
├── acceptGate.ts                 whether the editor's Accept is enabled for a row,
│                                 and what it writes; the row menu and the bulk bar
│                                 read it (ADR-0123 amendment)
├── linkedFigures.ts              the Shares / Price / Amount link (ADR-0073 D2), pure
├── investmentSummary.ts          the footer summary line, pure text from the draft
├── fieldHints.ts                 the Shares sign hint and the Fee hint
├── mergeCandidateParts.ts        what a merge candidate's chip says
├── securityCreatePrefill.ts      what "Add security" opens with
├── securityRanking.ts            how securities are listed: label, holdings first with a
│                                 divider, the create row (any picker over the list reads it)
├── fields/                       reusable per-field widgets
│   ├── useFifoPreview.ts         the lot preview's request, plan, figures and sentences;
│   │                             FifoPreviewPopover.tsx is its desktop drawing
│   ├── pickerEligibility.ts      which accounts each account picker offers, and the words it shows
│   │                             while empty: written once for the desktop list and the phone sheet
│   ├── SecurityField.tsx
│   ├── SharesField.tsx
│   ├── PriceField.tsx
│   ├── AmountField.tsx
│   ├── CategoryField.tsx
│   ├── TransferField.tsx
│   └── FeeField.tsx
└── hooks/
    ├── useInvestmentTxnEditor.ts the editor's logic as one model any layout draws: queries,
    │                             validation and the reasons Save is blocked, the save, Accept
    │                             and merge fold, conflicts, Add security, the summary line
    └── useInvestmentTxnDraft.ts  draft state, the two derived-figure flags, dirty
```

Logic and layout are separate files. `useInvestmentTxnEditor` holds everything the
editor knows and does; a layout reads its model and decides where the fields sit. There
are two layouts ([ADR-0132](../../../../../../docs/decisions/0132-phone-layout-by-device.md)):
the desktop one is `InvestmentTxnRowEdit.tsx`, and the phone one is the editor sheet,
`InvestmentTxnEditorSheet.tsx` in `../register/investment/phone/`, chosen by the layout
mode (a phone device, or Phone chosen in System, Appearance) wherever the editor is
hosted: the phone register, Review on the Overview, a due reminder's Post, and the reminder series
editor's fire mode. A bank row or occurrence in those hosts draws `BankTxnEditorSheet` instead
(`../bank-edit/README.md`). Neither
layout holds a rule the other lacks, and the phone adds no operation. A layout drives
saving through a real press of its Save button (`editor.save`), never from an input
handler, so a save in flight holds the button as the pending contract requires (a Return
in the phone's Payee, Memo or Check # presses that button, as Enter does on the desktop). Memo is a
textarea in both layouts, because a text input strips a stored line break and the next save would
persist it joined: on the desktop Enter saves and Shift+Enter adds a line, on the phone Return saves,
and the field grows to four lines ([ADR-0134](../../../../../../docs/decisions/0134-phone-layout-for-bank-registers-the-overview-and-reminders.md)).
It reads `editor.reasons` for why Save is blocked: one list, which also names the
share-places limit and the tag limit, printed whole in the desktop's disabled-Save hover
title and as at most three lines and "and N more" in the phone's footer.

API plumbing lives at `src/Web/src/lib/api/investment.ts`
(POST / PATCH / DELETE per ADR-0029 endpoint surface, ADR-0030
domain-pure split). Re-exported from `@/lib/api`.

## Design choices (locked 2026-05-21)

### 1. The ADR-0029 matrix is data, not switch statements

`actionLayout.ts` exports `ACTION_LAYOUTS: Record<LedgerInvestmentAction, readonly FieldKey[]>`
— one row per action listing the field keys that show. The orchestrator
iterates the array and renders the corresponding field component for
each key.

**Why:** adding a future action becomes a one-row addition. Changing
a field becomes a single file edit. The action × field matrix in the
ADR matches the data structure 1:1; no scattered `switch(action)`
ifs to keep in sync.

### 2. Per-field components, not per-action components

Field widgets (`SecurityField`, `SharesField`, etc.) are reusable
controlled inputs. There are NO `<BuyEditor>` / `<SellEditor>` /
... shell components — each action is just a different selection of
the same field widgets, composed by the orchestrator's data-driven
render loop.

**Why:** 10 per-action shells would be 10 copies of the same input
boilerplate. Per-field components mean one input, one validation
rule, one place to fix a bug.

### 3. Reusing the existing `<Typeahead>` primitive

The bank editor uses `src/Web/src/components/ui/Typeahead.tsx` for
its category typeahead. The investment editor's `CategoryField`,
`TransferField`, and `FeeField` (category half) all consume the same
`<Typeahead>` with pre-filtered `items` lists (income / expense /
bank-shape / etc. — filter logic is colocated with each field
component, not in the picker).

**Why:** the primitive already exists and is well-tested. A wrapping
`<AccountPicker>` would be ceremony without value — three lines of
`<Typeahead items={filtered} … />` is clearer than a wrapper that
hides a one-line filter. Per [engineering-standards §4.3.1](../../../../../../docs/engineering-standards.md):
extend what's there rather than add a new abstraction.

### 4. `useState` over `react-hook-form`

State lives in `useInvestmentTxnDraft` (a `useState`-based hook
called by `useInvestmentTxnEditor`). Fields are controlled components
with explicit `value` + `onChange` props. No form library.

**Tradeoff considered:**
- `react-hook-form` would give us fewer re-renders, built-in field
  errors, and less per-input boilerplate.
- `useState` is consistent with the existing bank editor, keeps
  state explicit ("what's in `useState` IS the truth"), adds no
  dependency, and keeps field components portable (controlled
  `value`/`onChange` works in any context, not just inside this
  form).

**Decision:** the form is small (≤7 fields per action). Re-render
perf is invisible at this scale; consistency with the bank editor +
explicit-over-magic posture (per [engineering-standards §4.3.1](../../../../../../docs/engineering-standards.md))
matter more. If a much larger form ships later, that's the time to
introduce `react-hook-form`.

The draft and the two facts the Shares / Price / Amount link keeps beside it
(whether the share count or the Amount was worked out rather than typed) are one
state, so an edit of one of the three figures and what it implies land in one
update. The link itself is `linkedFigures.ts`, a pure function: every layout of
the editor calls it, so two screens cannot disagree about it.

### 5. Validation is a pure function

`validation.ts` exports `validate(draft): ValidationErrors` (`Partial<Record<ValidationKey, string>>`)
— a pure function. No React deps. Drives both the per-field error
display AND the save-button disable check.

**Why:** the action × field matrix's required-field rules can be
encoded once. Pure-function design means we can unit-test the rules
without rendering anything; the same function could later run
server-side for double-defence if needed.

Every action needs a Date: a blank one is reported as `postedAt` ("Date is required."),
shown under the Date field and blocking Save, so a request is never built from it. The bank editor refuses a blank Date the same way, with the one sentence (`DATE_REQUIRED` in `../bank-edit/validation.ts`).

It judges only the fields the action shows (`shownFieldsOnly`), and the save
(`draftAsSent` in `acceptGate.ts`) sends only those. Switching the action keeps
the other fields in the draft, so switching back restores what was typed, but a
value no field shows is neither judged nor sent: a fee typed on a Buy and hidden
by a switch to Xfr would otherwise be refused by the server, with no field left
to clear it from.

### 6. Edit mode loads the full leg set from the `/legs` endpoint

The register window returns **collapsed** investment events (ADR-0080:
the server-side `InvestmentEventProjector` does the aggregation, and
`InvestmentRow` carries the synthesized `categoryAccountId` /
`transferAccountId` / `feeAmount` / etc. slots directly). The raw per-leg
detail the editor needs — including the off-account income / transfer / fee
legs — is therefore fetched on demand from
`GET /transactions/{headerId}/legs` (`fetchHeaderLegs`) and inverted into a
draft via `legsToDraft`. Duplicate and "Create reminder" reuse the same fetch
+ inversion (cached under `['header-legs']`).

**Why:** one authoritative leg source (all accounts), shared by edit,
Duplicate, and the raw-data modal — no reliance on the register window,
which carries no raw legs.

### 7. Tags sit with the header fields, not in the action matrix

The `TagSelect` renders between Payee/Memo and the action-specific row,
outside `ACTION_LAYOUTS`. Tags are a property of the **event** (ADR-0009):
they apply to every action, so putting a `tags` key in the matrix would mean
repeating it on all ten rows and inviting someone to leave it off one.

`InvestmentTxnDraft.tags` is therefore always an array, never null, and
`validate()` ignores it — there is no action for which a tag is required or
forbidden. Memo and tags follow PRESENCE: an edit sends each only when it
differs from what the editor opened with (`changedNotes` in `validation.ts`),
so an untouched save writes neither. The server reads an omitted key as
"leave it", and `null` or `[]` as "clear it"; on a one-posting event, clearing
means inheriting the other side's value again.

What the editor shows as inherited is what the save will leave
(`inheritedAfterSave.ts`). The save rebuilds the event's legs and keeps a
stored leg, with its memo and tags, only where the new event has a leg on the
same account in the same role, or, for a stored leg with no role yet (a feed
row's), on the same account in any role (`ShapeChange.ByAccountAndRole`). So
the stored value shows only while the draft saves one posting (a transfer, or
a cash dividend or misc entry with no fee) across from that account, in a role
that keeps the leg. A draft that writes several postings (a fee, or a
multi-posting action) shows nothing inherited: the event then owns its memo
and tags, and the save copies what the brokerage showed onto them. An action
whose one posting faces the brokerage's holdings account shows nothing either,
because a leg on the investment side never carries a value.

One memo and one tag set for the whole event, stored on its editable side
(ADR-0108): on the brokerage leg of a one-posting event, on the header of a
multi-posting one. The legs an action derives never carry a value of their
own on the investment side.

## Out of scope here

- **Lot-edit affordance** — A5 (per ADR-0029's parked list).
- **Manual security inline add** — reuses the existing A3 securities
  modal; the editor's security picker just opens it.
