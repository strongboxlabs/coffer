# Phone layout of the investment register

The phone drawing of an investment account's register and of its transaction editor
([ADR-0132](../../../../../../../../docs/decisions/0132-phone-layout-by-device.md)). It is a second
drawing over the same logic as the desktop page, not a narrower copy of it.

The register-side and editor-side pieces here are shared: the phone pages for bank-type and category
registers (`../../bank/phone/`), the Overview (`../../../home/phone/`) and Reminders
(`../../../reminders/phone/`) import them in place, with parameters whose defaults are the investment
values ([ADR-0134](../../../../../../../../docs/decisions/0134-phone-layout-for-bank-registers-the-overview-and-reminders.md)).
Only the pieces that belong to no one page live in `routes/ledgers/phone/` (`ActionsSheet`, `GoToSheet`,
`GoToMenu`, and the page-level pieces its own README lists). A change to a shared piece here is a change to every phone page that imports it.

## When it is drawn

`RegisterRouter.tsx` draws `InvestmentRegisterPhone.tsx` for an investment account, and
`BankRegisterPhone` (`../../bank/phone/`) for every other account type and for a category, when
`useLayoutMode()` (`@/lib/layoutMode`) says `phone`: a phone device on Automatic, or Phone
chosen in System, Appearance; `PhoneRegisterLoading` stands in while the type is unknown. The
Overview and Reminders routers draw `HomePhone` and `RemindersPhone` the same way. The editor
sheet is also drawn outside this folder on the same condition, by Review on the Overview
(`ReviewDialog.tsx`) and Post or skip on a due reminder (`ReminderOccurrenceModal.tsx`): for an
investment row or occurrence it is `InvestmentTxnEditorSheet`, for a bank row or occurrence
`BankTxnEditorSheet` (`../../bank/phone/editor/`). Create reminder, from a row's sheet here, opens
the reminder series editor as a phone sheet (`ReminderEditorDialog.tsx` dispatches on the layout to
`reminders/phone/ReminderEditorSheet.tsx`; an investment series draws this folder's fields in fire
mode). Every other page route chooses its drawing the same way, from its own dispatcher
([ADR-0135](../../../../../../../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md)); a
`phone/` folder beside each page holds that drawing.

## Rules for code here

- **No operation of its own.** Reads and writes go through the hooks the desktop page uses:
  `useInvestmentRegister.ts` (state, windowed rows, selection, actions, row menu, the editor
  session) and `useInvestmentTxnEditor.ts` (the editor's model). A rule the desktop held inline is
  extracted into a hook or a pure module that both call; nothing is copied here. The phone has UI
  state only (selection mode, which sheet is open, a held card).
- **The same words** as the desktop for the same thing; sentences both print are one constant.
- **Sheets, not dialogs.** Every dialog, picker and menu this register opens is a `PhoneSheet`
  (a `Modal` with the `sheet` placement) or a shared dialog given `placement="sheet"`. A sheet owns
  one state-only history entry (`@/components/ui/sheetHistory`), so Back closes the top sheet and
  nothing else; a sheet needs no code of its own for that. There is no unsaved-changes guard:
  closing an editor sheet drops its draft. A write refused for a stale version asks in a sheet
  wherever the editor sheet is drawn: the register passes `placement` to `useTransactionConflict`,
  Review does too, and Post or skip passes it to `useEntityConflict`; both dialogs draw through
  `components/conflict/ConflictDialogFrame.tsx`, and a host mounts the dialog after its editor sheet
  so it is drawn over it.
- **The rail is hidden** while a phone page is mounted (`useHideRail` from `@/lib/shellChrome`).
- **Touch size and lengths** come from the `touch` size of `Button` and `SegmentedControl`, the
  stacked `ActionFooter`, and tokens in `index.css`; no literal lengths.
- **Return in a single-line editor field presses the real Save button** (`saveRef` in
  `InvestmentTxnEditorSheet.tsx`), as Enter does on the desktop; in Payee, with its suggestions on
  screen, it takes the highlighted one instead. Memo is a textarea, so a stored line break survives an
  edit; its Return presses Save.
- **Shared pieces take parameters, with today's values as defaults.** `FilterSheet`, `SortSheet`,
  `MatchChips`, `PhoneTitleBar` (a crumb trail, a `leading` slot), `PhoneBulkBar` (per-action
  refusals, the Move label, the Edit entries), `RowSheet` (a header slot), `RegisterStates`' button
  size and `EditorFooter` (a neutral summary and keyed reasons) are driven by the register's counterparty
  kind and facts; the investment register passes its own values and must keep passing its tests
  unchanged.
- **Frames are shared too.** `editor/EditorSheetFrame.tsx` is the full-height editor frame (`bodyLead`,
  `bodySections`) for the investment, bank, Post and series sheets; `editor/TaxDateField.tsx` is the
  shared Tax date block; `HostStateSheet.tsx` draws the states with no editor.
- **The footer keeps clear of the keyboard** with `useKeypadInset.ts` (`window.visualViewport`), and
  of the notch and home bar with the safe-area utilities.

## Files

```
phone/
├── InvestmentRegisterPhone.tsx     the page: it composes the pieces below over useInvestmentRegister
├── PhoneControls.tsx               the title bar, the control row, the search field, the match chips
├── PhoneRegisterLoading.tsx        what a phone shows while the account's type is unknown
├── TransactionCard.tsx             one transaction; useLongPress.ts selects, a tap opens its sheet
├── PhoneSentinel.tsx               a list's edge marker (the start and the end of the history)
├── DateThumb.tsx                   the date rail: a thumb shown while the list scrolls, seeking by month
├── NewTransactionPill.tsx          the floating New transaction button; pillCoverage.ts measures
│                                   how far up the list it reaches
├── PortfolioPhone.tsx, NoRate.tsx  the Holdings view's summary and positions; the sheet behind a
│                                   "no rate" figure
├── RowSheet.tsx, MoreSheets.tsx,   the sheets the register opens: a row's actions, More and Jump to
│   ViewSheets.tsx, FilterSheet.tsx date, Show and Sort, Filter
├── BulkBar.tsx, SelectionChrome.tsx  selection mode: its docked bulk strip, title bar and select-all bar
├── EditorSheetHost.tsx             opens the editor sheet for New, Edit and Duplicate
├── HostStateSheet.tsx              the states with no editor: reading, a failed read, a row gone
├── InvestmentTxnEditorSheet.tsx    the editor as a full-height sheet over useInvestmentTxnEditor: the
│                                   frame, InvestmentSheetFields, InvestmentPickerSheets and
│                                   useInvestmentSheetModel are its parts
├── PhoneSheet.tsx                  the sheet frame: header, scrolling body, stacked footer
├── useClearOnInteraction.ts,       small hooks: an arrival's outline clears on the next touch; a
│   useSidewaysReach.ts,            sideways scroller's "more to reach" state; a callback of stable
│   useStableCallback.ts            identity for the memoised cards
└── editor/                         the editor's phone fields and pickers as sheets
    ├── PickerRow.tsx, PhonePickerFields.tsx    a field chosen in a sheet; the Tags and Fee rows
    ├── PhonePayeeField.tsx, SimilarChips.tsx   Payee with its suggestions in the page's flow; the
    │                                           Similar chips
    ├── SecuritySheet.tsx, AddSecuritySheet.tsx, ActionSheet.tsx,
    │   AccountCategorySheet.tsx, TagsSheet.tsx the pickers, a sheet each; SheetSearch.tsx is their
    │                                           search box
    ├── LotCard.tsx, MergeCandidates.tsx        the lot preview and the merge candidates, as cards
    ├── SignKey.tsx, useSignedFigure.ts         the sign key at the edge of Shares and of a signed Amount;
    │                                           signedTextFigure adapts the bank's string Amount rules
    ├── EditorSheetFrame.tsx, TaxDateField.tsx  the full-height editor frame; the Tax date block
    ├── EditorFooter.tsx                        the footer: reasons (keyed ones are buttons), a neutral
    │                                           summary, Cancel and the primary
    ├── reasonLines.ts                          Save's blocked reasons as the footer prints them
    ├── pickedAccountText.ts                    what an account row shows once one is picked
    └── useKeypadInset.ts                       the keyboard's height over the layout viewport
```

## Tests

`phoneRegisterTestKit.tsx` and `editorSheetFixtures.tsx` render the register and the editor with
the stored layout set to `phone`, mocked at `fetch`; the bank, Overview and Reminders phone folders
have kits of their own (`bankPhoneTestKit.tsx`, `homePhoneTestKit.ts`, `remindersPhoneTestKit.tsx`). A contract suite runs the desktop editor and
the phone sheet over the same drafts and expects identical request bodies. Money and share
figures use the boundary matrix (`boundaryTestFixtures`).
