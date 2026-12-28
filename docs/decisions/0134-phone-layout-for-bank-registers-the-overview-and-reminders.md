# 0134 — The phone layout reaches bank and category registers, the Overview and reminders

* Status: Accepted (amends [0132](0132-phone-layout-by-device.md) D2, D6 and D7: bank, credit card, cash, asset, liability, loan and category registers, the Overview and the Reminders page join the phone layout, and the Review, Post and series-editor hosts follow the layout for every row and series kind; amends [0109](0109-overview-is-an-attention-first-home.md) and [0021](0021-ui-layout-and-principles.md) D.3, whose notes said the Overview stays the desktop drawing on a phone; D2 amended 2026-12-27 by [0135](0135-phone-layout-for-the-remaining-pages.md): the other pages join, so no route is drawn only as the desktop)
* Date: 2026-12-24
* Related: [0132](0132-phone-layout-by-device.md) (the device rule, sheets, the editor on a phone, the desktop's cues), [0133](0133-installable-app.md) (the installed app), [0023](0023-ui-ux-interaction-conventions.md) §H (sign colour, an unposted amount), [0025](0025-transaction-as-postings-list.md) (no balance rule), [0047](0047-reminders-recurring-transactions.md), [0049](0049-reminders-spa.md) and [0097](0097-reminder-auto-post.md) (reminders), [0103](0103-tags-at-both-levels.md) and [0108](0108-memo-and-tags-per-side.md) (memo and tags per side), [0114](0114-benchmarks-and-currency-conversion.md) (the second amount of a cross-currency transfer)

## Context

[0132](0132-phone-layout-by-device.md) drew the phone layout for one family of screens, the
investment register and its editor, and left every other route as the desktop drawing on a phone,
each to join in its own change with its own approved design. The bank-type registers, the Overview and
the reminders were the next screens a phone reaches: the register of a bank, credit card, cash,
asset, liability or loan account, the register of a category, the Overview that links to them, the
Reminders page, and the dialogs those pages open (Review…, Post or skip, the reminder series
editor). Each is a dense grid, a row of inline fields or a reflowing set of panels that a phone cannot
read or hit.

The same rules hold as in 0132: separate phone components over the same hooks and pure modules, the
same API and request bodies, no phone-only operation, the desktop's words and cues, sheets for
dialogs. This record adds the screens, the decisions the design round made, and the divergences it
keeps. It changes no API and no schema.

## Decision

### Amendments to ADR-0132

**D2 — the list of phone screens (the approved design, 2026-12-24).** The phone layout is drawn for:

- the register of an investment account (0132), and the register of a bank, credit card, cash, asset,
  liability or loan account, and of a category (one page, `BankRegisterPhone`, chosen in
  `RegisterRouter.tsx`);
- the Overview (`HomePhone`, chosen by `HomeRouter.tsx`);
- the Reminders page (`RemindersPhone`, chosen by `RemindersRouter.tsx`);
- Review… on any row of the Overview's To review list, Post or skip on any due occurrence, and the
  reminder series editor from every place it opens (the Reminders page, the Bills widget, a register's
  Create reminder and the `?reminder=` link).

While the register's type is not yet known, a phone shows `PhoneRegisterLoading`, so an unknown type
never draws the desktop grid and then swaps. Every other route is the desktop drawing on a phone,
whatever the preference: the account list, sign-in, the budget, the reports (the Loan schedule report
that a loan register's More sheet opens included), Settings, System, Structure, the securities pages
and the ledger hub. Choosing Phone does not change them. Import and Customise exist on the desktop
layout only (C14, C21).

*(Amended 2026-12-27, [ADR-0135](0135-phone-layout-for-the-remaining-pages.md): the account list, sign-in, the
budget, the reports (the Loan schedule report included), Settings, System, Structure, the securities pages and the
ledger hub are phone pages too, so no route is left as the desktop drawing on a phone. The Import message page
replaces the desktop wizard on a phone.)*

**D6 — Review and Post open the phone editor sheet for every kind (the approved design, 2026-12-24).**
When the layout is phone, Review… on a bank row opens the bank editor sheet (title "Review: <payee>",
Similar chips, merge candidates, the rounded-at-import note, the line "Already accepted. Changes save as
a normal edit." where it applies; primary Accept, or Fold into selected → when a candidate is chosen),
and Post or skip on a bank occurrence opens it too. A managed loan payment opens a read-only sheet in the
same frame: the banner, its legs as rows, a Total, and the footer Skip this occurrence, Cancel and
Post. The states without an editor are sheets in the editor's frame, in each host's desktop words: for
Review, reading, a failed read with Close and Retry, a row gone and a row read-only here with its link;
for Post, reading, a failed read with Close only (the desktop has no Retry there) and a series that
cannot be edited. Post's footer keeps Skip as its leading row; Skip and Post are one pending group. The
version-conflict dialogs of both hosts, and of the register and the reminders, are drawn as sheets.

Create reminder, from a row's sheet on either phone register, and every other opener of the series
editor, now open the reminder series editor as a phone sheet (`ReminderEditorSheet`), not the desktop
content in a sheet. A phone sheet and the desktop dialog are one component choosing by layout and share
one editor model, so what they send is equal (named change 6).

The occurrence host no longer swaps a sheet for the centred dialog after it loads (defect F4).

**D7 — what a phone sees elsewhere (the approved design, 2026-12-24).** The registers keep the back
chevron to the Overview and the hidden rail. The Overview and the Reminders page hide the rail too
(`useHideRail`) and replace it with a Menu button at the left of the title bar, which opens a "Go to"
sheet (design decision D3). A destination that has no phone drawing opens its desktop page. A phone
therefore reaches System, including the Layout row, from the sheet's System entry, and reaches every
register from the sheet's account list, not only from the Overview's rows.

### Design decisions D1–D5 (decided by the owner, 2026-12-24)

The names D1 to D5 below are this design round's; ADR-0132's decisions are always written with the
ADR number.

**D1 — A split is edited as line cards and a line sheet (option a).** Each line is a compact 64 px
card: a number badge, the category's full path (the account on a category register), the first memo
line and the tag count, the signed amount and a chevron. A tap opens a "Split line N" sheet over the
editor with the grab bar: Category (a picker row), Amount with its sign key, the second amount when one
shows, Memo, Tags, Move up, Move down, Remove split and Done. Move up and Move down replace drag and
Alt+Up/Down. Remove split is on every line; removing the second-to-last line collapses the split to one
posting and joins memo and tags, as on the desktop. A card with a problem has a red border, a red
number badge and its reason in place of the memo line, in the desktop's own hint words (C24). There is
no cap on the number of lines, as in the SPA and the API; there is no balance rule, so zero and unbalanced lines are
legal ([0025](0025-transaction-as-postings-list.md)).

**D2 — The Overview is the saved layout in one column (option a).** Main stack, then side stack, as the
desktop already draws when narrow. A phone-specific order was rejected (it would put a second layout
beside the one the person customised and shares with the desktop).

**D3 — A Menu button and a "Go to" sheet replace the rail (option a).** The sheet lists the rail's entries
in the rail's order, from one array so an entry is taken out by deleting its element: the ledger picker
(a row that opens a ledger list with the current ledger checked and Manage ledgers…), Sync all for an
owner or editor of a ledger with connections, the destinations (Overview, Budget, Structure, Reports
with the pinned reports beneath it, Securities, Reminders, Settings with its attention dot) with the
current one marked, the ledger's accounts grouped by type as 44 px rows (an account left out of net
worth is marked as the rail marks it), the System entry with its dot, Account security and Sign out.
The destinations come from the rail's own list, so the two cannot drift. The full list is the
owner's decision (2026-12-25, H2): the design named the ledger picker, the destinations, Account
security and Sign out, but the rail also holds the System gear, the account list, pinned reports and
Sync all, and without them a phone could not reach System, a register other than through an Overview
row, or the Layout row.

**D4 — The Upcoming calendar is a month grid with a day list (option a).** Seven columns, a glyph dot
per day with at most three glyphs and then a plus sign, today selected by default, and the selected
day's occurrences as full-width rows under the grid, each with payee, amount and the glyph's action. After
Prev or Next, today is selected when it is in the shown month, otherwise the 1st; a tap on a day outside
the month moves to its month and selects it. The glyphs are the desktop's: a due occurrence is a button
that opens the Post sheet, a posted one is read-only, a skipped one is struck through and restores.

**D5 — An empty bank Amount starts negative (option a).** In the one-posting Amount and in every split
line, money out is the starting sign and the sign key shows it before anything is typed; the figure is
red, which is the bank pairing. When the person flips the key, the editor keeps the chosen sign until a
figure is typed. A new split line takes line 1's sign. The caption of the second amount follows the sign
state, not the text, and a typed "-0" counts as blank. A minus typed in the field is ignored. The
desktop is unchanged: a figure typed there without a minus is positive.

### Calls (C1–C24)

Settled by Claude on 2026-12-24 and listed for override, unless a design decision above covers them.

- **C1.** One page draws every bank type and the category register, so Show other side moves between
  them without a layout flip.
- **C2.** The register has no balance or totals strip, as the desktop has none; the running Balance on
  each card is the figure.
- **C3.** A split parent has a 44 px `▸ N splits` toggle and its lines nest under it as rows without a
  badge, checkbox or balance. A tap on the toggle expands; a tap elsewhere on the parent opens its row
  sheet; a tap on a line opens that line's row sheet, which offers Show other side only. In selection
  mode a tap on a line does nothing, and split lines have no checkbox, as on the desktop.
- **C4.** The header Memo is a textarea that keeps line breaks, and Return presses Save, as Enter does on
  the desktop. A phone keyboard has no Shift+Enter. Amended by question E1 below: in a split line's own
  memo, Return types a line break, as the desktop's leg memo does.
- **C5.** No status field in the editor, as on the desktop; the card badge and bulk status carry it.
- **C6.** The status badge tap cycles on a bank card, as the desktop's badge and the investment card do.
- **C7.** No swipe actions; the desktop has none, and long-press and tap are the approved vocabulary.
- **C8.** Loan schedule is an entry in More and opens the desktop report; reports are a later phone design. *(Amended 2026-12-27, [ADR-0135](0135-phone-layout-for-the-remaining-pages.md): the reports are phone pages, so it opens the phone report.)*
- **C9.** Include sub-categories is a checkbox row in More with the desktop's label, plus the empty
  state's button, because the control row has no room for it.
- **C10.** A category register's crumb is `‹ Categories / <leaf>`; the full trail is More's title.
- **C11.** In the sheet placement, Bulk edit's Category and Tags open the category and tags sheets
  through picker rows, for bank and investment alike, and the sheet gains the grab bar (named change 1).
- **C12.** One bank editor sheet over one model (`useBankTxnEditor`) serves four hosts: the register,
  Review, Post and the series editor.
- **C13.** The pre-edit balance is a hint under Amount, labelled with the desktop's hover title, when
  an existing row is edited from a register; it is not shown while a second amount shows, as on the
  desktop, nor for a new transaction, nor in the Review, Post or series hosts. It shows on a split too.
- **C14.** Customise is desktop-only. The Overview ends with the line "Customise the Overview on the
  desktop layout." Its four confirm dialogs are not reached.
- **C15.** Overview rows are always the two-line form on a phone, because of width (defect F3).
- **C16.** One `ActionsSheet` (the row sheet's frame, a plain title and the desktop's menu items) replaces
  every popover menu on these phone pages.
- **C17.** The reminders List keeps the API's order, with no grouping, search or filter.
- **C18.** A tap on a series card opens its actions sheet (Edit, Skip next, Disable or Enable), so each
  card is one row high.
- **C19.** No preview list of upcoming dates in the series editor; only the one-line rule preview. A
  list would need an API change or a rule expander in the SPA ([0049](0049-reminders-spa.md) D4).
- **C20.** The series editor keeps the desktop's order: Account, Schedule, Transaction, each with a
  caption.
- **C21.** Import is desktop-only, and there is no new reconcile mode: reconciliation is the three-state
  status set by the card badge and by bulk status, on the phone as on the desktop.
- **C22.** This record. FU-122 and FU-123 close in the same change.
- **C23.** A footer reason that points at a split line scrolls to that line's card and opens its
  "Split line N" sheet, the desktop's "row numbers focus the field" for a touch screen.
- **C24.** A line card with a problem is marked on the card itself (D1).

### What the phone register and editor draw

- **The register card** stacks the payee (one line, the provenance icon leading it), the signed amount,
  the category chip with its full path or the other account with `· <other figure>` across currencies,
  the check number, the memo (two lines), the tags, and a foot line with the date, `tax <date>` and the
  running Balance. A debit is red with a minus and a credit prints with no sign, the bank pairing
  ([0023](0023-ui-ux-interaction-conventions.md) §H), not the investment pairing. Category names print
  their full path everywhere. Needs review draws the desktop's fill and bar and the words.
- **The controls** are Show, Sort (the column list, Category reading Account on a category register),
  Search, Filter (the Securities row left out, the amount fields without a symbol on a category
  register, and the checkbox word of the register's kind), a More sheet (Jump to date, Loan schedule,
  Sync account with its failure words under the entries, Include sub-categories), a row sheet whose items
  come from the desktop's row menu, and selection with a bulk strip. A viewer gets Select with the count
  and Σ only and no strip; no New pill, no Sync account and static badges.
- **The editor sheet** has the desktop's fields in the desktop's order at 48 px, the footer's reasons
  (three, then "and N more"), a summary (payee over the full category path, the account or "N splits",
  and a signed figure) and the primary labelled the desktop's way (Save, Accept or Fold into selected →).
  A cross-currency transfer has the second amount stacked under Amount.
- **The Overview** has the attention sentence in its narrow form (a day line, 44 px rows with `→`, a
  "Couldn't check X" row with a 44 px Retry for each source that failed), one column of widgets with the
  desktop's own failure state, and each widget's head kebab opening an `ActionsSheet`. Bills and To
  review rows are two-line, with 44 px action buttons and kebabs.
- **The Reminders page** has the auto-post card above the Upcoming | List control on both tabs, for an
  owner or editor, writing on change as the desktop does.

### Divergences from the desktop

Each has its reason beside it; a test holds the cues that are not divergences to the desktop's.

1. A card prints "Needs review" in words beside the fill (input method: no right-click or hover; the
   0132 D8 divergence, reused).
2. A bank card stacks the cells instead of using columns (width).
3. Every desktop button smaller than 44 px is drawn at 44 px: the status badge, the split toggle, the
   kebabs, the attention sentence's Retry, the empty state's Include sub-categories button, `Split this
   transaction →`, the month header's Prev, Today and Next, and the Bills and To review row buttons
   (touch size).
4. A split's lines nest under the parent card without the grid's columns; in the editor a split line is
   a compact card whose fields open in a sheet (width and touch size).
5. Amount has a sign key, and a typed minus is ignored; an empty bank Amount starts negative (input
   method: a numeric keypad has no minus).
6. The second amount is stacked under Amount, not in a grid slot (width).
7. The header Memo's Return presses Save and a line break cannot be typed there; stored line breaks are
   kept (input method). A split line's memo types a line break (question E1).
8. The row menu, the widget menus and the Bills and To review kebabs are sheets (sheet mechanics).
9. The merge candidate's "which row survives" note is a hint line, not a tooltip, and the pre-edit
   balance's hover title prints as its label (input method: no hover).
10. Overview rows are always the two-line form (width; defect F3).
11. The Upcoming month is a glyph-dot grid with a day list under it, since the desktop's chips do not fit
    (width).
12. The series list's inline buttons move into a sheet (width and touch size).
13. There is no Import or Customise; a sentence points to the desktop layout (width, and a desk task).
14. The phone navigation replaces the rail with a Menu button and a "Go to" sheet (width).
15. The series editor's schedule refusal shows as the footer's red refusal line, not an alert above the
    sections; the words and the timing are unchanged (width: the top of a long sheet is out of view when
    Save is pressed).
16. On phone strings "click" reads "tap": the Upcoming legend's "(tap to edit + post)" and the merge
    hint's "Tap again to cancel." (input method). Every other string keeps the desktop's words.
17. The Reminders page's underline tabs become a full-width touch segmented control (touch size).
18. Every partial-height phone sheet carries the grab bar, Bulk edit included; the full-height editor and
    Post sheets have none, as the shipped investment editor has none (sheet mechanics).

Not divergences, because they follow the desktop: the auto-post card sits above the view control on both
tabs; the bank editor shows no pre-edit balance while a second amount shows; the series editor's footer
figure is muted, never red, because a series amount is unposted; category names print the full path;
credits print with no sign; the register error, the reminders List and Upcoming errors and the failed
reads of Post and the series editor have no Retry, as on the desktop (the Retry buttons the phone does
draw are all the desktop's: the attention sentence, a widget's failure state and the Review host's failed
read); a needs-review row's sheet has no reason line, because the desktop has no string that says why.

### Defects fixed in the same change

- **F1. A memo keeps its line breaks.** A single-line text input strips line breaks from a stored
  value, so editing a multi-line memo saved it joined. The investment phone Memo and the desktop
  investment row editor's Memo are now auto-growing textareas (to 4 lines): on the desktop Enter saves
  and Shift+Enter adds a line break, as in the bank editor; on the phone Return presses Save. The desktop
  half is named change 2.
- **F2. The phone's Bulk edit drew the desktop popover pickers inside a sheet.** Category and Tags are
  picker rows with sheets (C11).
- **F3. The Overview's one-line entry row needs more width than the container width at which it
  begins.** Its fixed columns, the row padding and the gaps add up to more than the 320 px at which
  the one-line form started, so a narrow panel wrapped it unpredictably. Fix, the least change from the
  shipped desktop that holds the columns: Recent transactions begins its one-line form at the `@xl/panel`
  container step (576 px; it needs 512 px) and widens its category column at `@2xl/panel` (672 px, as
  shipped; the widened row needs 608 px); To review begins its one-line form at `@2xl/panel` (672 px),
  because Review… and the row menu raise what its row needs to at least 605 px. Each list has its own row
  constants (`home/rows.ts`), so the two no longer share one start. Below its step a row draws the existing
  two-line form. The Recent transactions columns need exactly the `@lg/panel` width (512 px), so `@lg`
  would leave the payee no width; `@xl` is the next step up. The test that pins the arithmetic is
  `home/rows.fit.test.ts`, which requires each row to need strictly less than the width at which it
  begins, and also checks the container scale against Tailwind's own theme. The change is named change 9.
- **F4. Post on a phone opened a sheet and swapped it for the centred dialog after loading.** The bank
  occurrence is now a sheet throughout (D6).
- **F5. The narrow quiet line began its second sentence in lower case.** The shared narrow form
  capitalises it ("Nothing needs you today. Consistency checked 2 hours ago."); the wide form and the
  Problems widget keep the lower-case phrase (named change 4).

### Named changes to shipped UI

All are in this change, and each is held by a test.

1. **C11/F2.** Investment and bank phone Bulk edit: Category and Tags become picker rows with sheets, and
   the Bulk edit sheet gains the grab bar.
2. **F1.** The investment phone Memo becomes a textarea, and so does the desktop investment memo.
   The desktop change, in one line:
   "desktop investment narrow-dialog Memo: fixed 40 px height becomes a 40 px floor that grows to 4 lines"
   (`@max-3xl/dialog:min-h-control-40px`). The desktop test `InvestmentTxnRowEdit.dialogLayout.test.tsx`
   was edited for this: Memo leaves the `h-control-40px` list and asserts the min-height floor instead,
   because a growing textarea cannot hold a fixed height (the bank editor's narrow-dialog Memo does the
   same). The desktop investment Memo also takes the app's focus ring
   (`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`, as the bank editor's
   memo); the old input drew the browser's outline. `InvestmentTxnRowEdit.memo.test.tsx` holds it.
3. **Divergence 16.** The investment phone's merge hint reads "Tap again to cancel." (`mergeChipTitle`
   and `mergeCandidateParts` take an input kind, `click` by default; the phone editors pass `tap`).
4. **F5.** The desktop's narrow quiet line is capitalised.
5. **D2, D6 and D7 of ADR-0132.** Bank, credit card, cash, asset, liability, loan and category registers,
   the Overview, Reminders, and the Review, Post and series hosts now follow the layout on a phone.
6. **Create reminder** from the investment phone's row sheet opens the new phone series sheet instead of
   the desktop content in a sheet.
7. **Desktop bug fix.** In one line:
   "bank register: a saved Duplicate no longer leaves its seed behind; the next New opens blank, and opening a row editor drops any Duplicate seed".
   The phone sheet has no
   pointer-down-outside guard, so it could not otherwise be kept from carrying a stale seed into an edit.
   `BankRegisterPage.duplicate.test.tsx` and `useBankEditorSession.test.tsx` fail without the fix.
8. **Desktop bug fix.** In one line:
   "rail: Sync all is no longer offered to a viewer (the server refuses it), and a refused sync now says so instead of failing silently".
   `POST /api/ledgers/{ledgerId}/sync-all` needs
   write access, the rail now reads the mutation's error and resets it on a ledger switch, and the rail
   and the phone Go to sheet share one hook (`useSyncAllConnections`). The sheet, like the rail, hides the
   button from a viewer and prints "Could not sync the connections." or the server's message.
9. **Desktop Overview.** The Recent transactions rows draw their one-line form only from a panel width of
   576 px, and the To review rows only from 672 px (both were 320 px), where each list's fixed columns
   fit (To review's include Review… and the row menu); narrower panels, such as a narrow desktop column,
   draw the two-line form. The Recent transactions category column still widens at 672 px. `home/rows.fit.test.ts`,
   `ReviewWidget.test.tsx` and `RecentTransactionsWidget.test.tsx` hold it.
10. **Desktop Overview, Bills & income.** The one-line row begins at a 576 px panel (it was 320 px), so a
    narrow desktop panel draws the two-line form instead of a wrapped one-line row. `home/rows.fit.test.ts`
    holds it.
11. **Desktop Overview, To review's two-line form** (below 672 px). The category cell takes a zero basis and
    the leftover width, so Review… and the row menu stay on the second line, and the rounded-at-import note
    runs the full width and ends under the amount. `home/rows.fit.test.ts` and `ReviewWidget.test.tsx` hold
    it.
12. **Reminder schedule preview.** In the desktop dialog and the phone sheet, the preview line keeps each
    ISO date on one line: when the line is too narrow it breaks before the date, not after a hyphen inside
    it. The text is unchanged.
13. **Investment phone register.** It keeps a spacer the height of the New transaction pill at the end of
    its list while the pill shows, so the last card and the Oldest transaction marker scroll clear of it.
14. **Investment phone register's title bar.** The ledger crumb is a 44 px-tall touch target (it was about
    23 px); its text, ellipsis and layout are unchanged.
15. **Bulk edit sheet.** In the sheet placement, the blank-clears note and the error line print at the
    phone's 13 px note size, for the investment phone as well as the bank phone.
16. **Investment phone register's title bar.** Over a failed read of the list it no longer offers Select,
    which needs loaded rows; New transaction stays, as on the desktop controls bar (a board slip: B1
    draws neither). `InvestmentRegisterPhone.test.tsx` holds it.

### Questions answered while building

Settled on 2026-12-24 and listed for override, except H2, which the owner decided on 2026-12-25.

- **R1.** The filter's checkbox word follows the register's counterparty kind: "Show inactive categories"
  on an account register, "Show closed accounts" on a category register.
- **R2.** The bulk strip takes a refusal per action (Accept, Delete, Unhide and Edit on a read-only row
  in the selection; Move on its own condition), not one shared flag. A shared flag would let Move
  through on a category register. The investment register passes its one sentence to every action and
  is unchanged.
- **R3.** The empty state's Include sub-categories button is 44 px on the phone and keeps its desktop
  size on the desktop.
- **R4.** Split lines have no checkbox; a tap on a line in selection mode does nothing.
- **R5.** A viewer's Select shows the count and Σ only, with no strip.
- **R6.** No server cap on lines (D1).
- **E1.** Return in a split line's memo types a line break, as the desktop's
  leg memo does; the header memo keeps Return pressing Save (C4). One handler holds it.
- **E2.** No cap on split lines.
- **E3.** The desktop investment memo's line-break loss is a bug
  and is fixed (F1, named change 2).
- **E4.** A bank merge card's amount comes from the seed's stored posting sum on an account register,
  because the server matches candidates on an equal source sum; a category register shows none, since
  the candidate has no amount and this change allows no API change.
- **E5.** The gaps in D5 are decided as written there, each with a test first.
- **E6.** The phone memo placeholder is "Optional" (no false Shift+Enter hint); a line sheet opened from
  a footer reason takes no autofocus; footer reasons are empty while a merge is armed, as the investment
  editor does; the sheet lives in `register/bank/phone/editor/`.
- **H1.** A widget head's actions sheet keeps the desktop's items in its
  words and order, including "Move to other column" (it still changes the phone's one-column order:
  main, then side), and drops only Customise layout… (C14).
- **H2. The owner's decision (2026-12-25).** The Go to sheet keeps every rail entry listed in D3,
  including the System gear, the account list, pinned reports and Sync all.
- **H3.** The desktop breakpoints of F3 are the `@xl/panel` step (576 px) for Recent transactions and the
  `@2xl/panel` step (672 px) for To review, chosen by the width each list's fixed columns need rather than
  by a render; the Recent transactions category widening stays at `@2xl/panel` (F3). `@lg/panel` (512 px)
  would leave the Recent transactions payee no width, so the check is strict.
- **H4.** The series editor keeps the desktop's notes (the estimate fallback, the cross-currency estimate
  line, the custom-schedule warning, the account picker's helper) at the 13 px note size.
- **H5.** The series editor's footer figure is the shared formatter, `formatSignedAmount` with no symbol,
  muted; a symbol drawn on one design board was a drawing slip.
- **H6.** Landscape phones always draw the narrow and compact forms (`HomeContext.phone`), whatever the
  width.
- **H7.** The shared phone pieces are imported in place from the investment phone folders; only the
  cross-page pieces (`ActionsSheet`, `GoToSheet`, `GoToMenu`) live in `routes/ledgers/phone/`.
- **H8.** The Upcoming grid's rules are D4's.
- **Sync all.** It is not a choice between two behaviours: the server refuses a viewer, so both
  surfaces hide it from one and say when a sync is refused (named change 8).
- **The Overview's widget settings** are drawn at touch size on the phone and move focus into the panel
  when opened, as the desktop does. A choice whose labels do not fit one touch-bar row at 360 px is a
  picker row with a sheet. The Cash ahead account setting uses a choice sheet because it needs a
  "Combined" row. The Transactions report tile's lines and the Watchlist, Imports & refreshes and Accounts
  rows are 44 px links; the Watchlist's "No categories chosen · Settings…" line is not offered to a
  viewer, where the desktop draws it disabled, because a text button on the phone cannot be disabled.
  The settings panel lives in its own file, so the desktop and phone widget panels do not import each
  other.
- **Last ledger.** The phone Overview, Reminders and bank register pages hide the rail, which is what
  records the last-viewed ledger on the desktop, so each records it itself (`useEffectiveLedger`); a
  reload of the tab comes back to that ledger. A Go to link does not leave a spare history entry.

## Consequences

- A phone device sees the phone layout for every register, the Overview and Reminders as soon as this
  ships, and any browser can choose otherwise in System, Appearance. A tablet and a desktop are
  unchanged. A person on a phone who needs Import, Customise, or a screen without a phone design
  switches the layout there; the empty register says so.
- The bank register, its editor, the Overview and the reminders each exist in two drawings. The logic is
  in hooks and pure modules (`useBankRegister`, `useBankTxnEditor`, the attention, bills, review,
  calendar, recurrence, occurrence and series models), so a rule changes once; a sentence both print is
  one constant. Counted whole-tree rules (pending buttons, Escape, outside press, role-gated writes,
  Overview reads, ledger role) read the phone files as they read the desktop ones.
- Contract suites mocked at `fetch` run each write on the desktop and on the phone with the request
  bodies held equal, over the boundary matrix (`Boundary.Positions` in the engineering standards, in
  the web twin `boundaryTestFixtures`) at zero-, two- and three-place currencies, plus inexact float sums
  and a long split. They cover the register's writes, the bank editor (one line, split, collapse,
  cross-currency transfer, inherited memo and tags, accept, merge-only, create, reminder template), the
  Overview's and the reminders' writes, Review, Post and the series editor.
- The desktop's own behaviour changes only where a named change says so (F1, F3, F5, the Duplicate seed,
  the rail's Sync all).
- Not run on a handset: the design is held by jsdom and contract tests. The checks ADR-0132 records for
  the investment screens (long-press, the keyboard inset, safe areas, the Back gesture, the native date
  picker, a fold or split-view resize with an editor open) apply to these screens too and have not been
  made; the open-work backlog holds them, with the screens this change adds.
- The screens still without a phone design were listed in the backlog (FU-124, FU-125 and FU-127); each needed
  its own approval and an amendment to 0132 before it read the layout. FU-122 and FU-123 are closed by this
  change. *(2026-12-27, [ADR-0135](0135-phone-layout-for-the-remaining-pages.md): FU-124, FU-125 and FU-127 are
  closed too; no screen is without a phone design.)*

## Alternatives considered

Each rejected option was drawn and shown to the owner.

- **Split lines all inline** (D1 b) and **a hybrid with Category and Amount inline** (D1 c). Rejected: the
  first costs about 400 px per line, so a long split is thousands of pixels of scrolling; the owner chose
  cards and a line sheet over the second, the recommended option.
- **A phone-specific Overview order** (D2 b). Rejected: a second layout beside the saved one.
- **A bottom tab bar** (D3 b) and **keeping the collapsed rail** (D3 c). Rejected: the tab bar competes
  with the floating New pill and the sheet footers; the rail's rows are below the touch size, take 56 px
  from every panel, and bring the desktop's Customise button back against C14.
- **An agenda list for Upcoming** (D4 b). Rejected: the month grid keeps the desktop's view and glyphs.
- **A bank Amount that starts positive on a phone** (D5 b). Rejected: a blank Amount starts negative, and
  the sign key shows the sign before anything is typed.
- **A phone Import or a new reconcile mode.** Rejected: the mapping step does not fit a phone, and a
  reconcile mode would be a phone-only operation (0132 D3).
