# 0132 — The phone layout is chosen by device, one screen at a time

* Status: Accepted (amends [0021](0021-ui-layout-and-principles.md) D.3, [0106](0106-folders-replace-tabs.md) D7, [0109](0109-overview-is-an-attention-first-home.md) and [0007](0007-react-spa-over-nextjs.md): the SPA is no longer one drawing at every width; a phone device draws separate phone components for the investment register and its editor; D2, D6 and D7 amended 2026-12-24 by [0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md): bank and category registers, the Overview, reminders and the Review, Post and series hosts join the phone layout; D2 and D7 amended again 2026-12-27 by [0135](0135-phone-layout-for-the-remaining-pages.md): every remaining page joins, and the list of desktop-drawn routes is empty)
* Date: 2026-12-23
* Related: [0028](0028-investment-register-surface.md) (the investment register), [0029](0029-investment-transaction-editor.md) (the editor), [0023](0023-ui-ux-interaction-conventions.md) (Escape, the pending contract), [0057](0057-user-preferences-store.md) (per-ledger preferences, which this is not)

## Context

The SPA draws every screen once, at every width. The investment register is a dense grid and its
editor a row of inline fields; on a phone neither can be read or hit. Narrowing the desktop drawing
cannot give the register a thumb-reachable layout. It needs a different drawing: a card per
transaction, sheets in place of dialogs, touch-size targets (44 px or more), and a footer that rides
the on-screen keyboard.

[0007](0007-react-spa-over-nextjs.md) expected a phone browser to work without separate code paths.
[0021](0021-ui-layout-and-principles.md) D.3 sketched viewport breakpoints that were never built, and
[0109](0109-overview-is-an-attention-first-home.md) records that phone width assumes the reader's
collapsed rail. A second drawing must not change what any desktop user sees, must not put an
unfinished screen in front of a phone, and must not become a second implementation of the
operations: the same writes, the same rules, the same words.

## Decision

### D1 — A phone device gets the phone layout; a per-browser preference overrides it (decided by the owner, 2026-12-23)

- **The device rule** is a coarse pointer and a short side of at most 599 CSS px
  (`PHONE_MAX_SHORT_SIDE_PX` in `lib/layoutMode.ts`, one media query). 600 dp is the common
  compact-width size class below which a handset is told apart from a tablet; it is a platform
  convention, not a number tuned to a device. The short side is the smaller of width and height, so
  a phone held sideways is still a phone, and a narrow desktop window (a fine pointer) and a tablet
  filling its screen are not. Where the browser has no `matchMedia`, the device is not a phone.
- **The rule reads the browser window, not the screen, and the layout follows it live.** A tablet
  in split view or slide over (a coarse pointer, a window under 600 px) counts as a phone, as does
  a foldable while folded; opening the fold or leaving split view makes it a tablet again. Each
  change swaps the page.
- **The layout holds still while an editor or a sheet is open** (`holdLayout` in
  `lib/layoutMode.ts`): the transaction editor, desktop or phone, and every phone sheet take a
  hold while they are mounted. A window change that arrives meanwhile is applied when the last
  hold is released, so a draft is never dropped by it. The stored preference is not held: a
  person who picks a layout in System, Appearance gets it at once.
- **The preference** has three values, Automatic, Desktop and Phone, and is stored per browser in
  `localStorage` under `coffer.layout`, like the theme, the density and the rail's shape
  ([0106](0106-folders-replace-tabs.md) D7): it belongs to the screen it was chosen on, and a server
  value would arrive after the first paint. Automatic is stored as nothing; an absent, hand-edited or
  stale value reads as Automatic; a write the browser refuses still applies for the session.
- **The layout drawn** is Phone or Desktop when chosen, and on Automatic the phone layout on a phone
  device and the desktop layout everywhere else.
- **The switch lives only in System, Appearance** (the install-wide System page, reached from the
  gear; not a ledger's Settings): a Layout row with a segmented control. It applies at once and is
  not staged with the theme, colour and density, which wait for Save: it repaints nothing on that
  page. There is no "use desktop layout" item inside the phone screens.

### D2 — Rolled out per route, only where a design is approved (decided by the owner, 2026-12-23)

Three places draw the phone layout, and only for an investment account or row (the Layout row in
System, Appearance only reads and writes the preference):

- the register of an investment account (`RegisterRouter.tsx` draws the phone register);
- Review… on an investment row of the Overview's To review list;
- Post or skip on a due reminder's investment occurrence.

Every other route is the desktop drawing on a phone, whatever the preference: a bank, credit, cash
or loan register, the Overview, reminders, the account list, sign-in, the budget and the reports.
Choosing Phone does not change them. A screen joins the phone layout in the change that adds its own
approved design and amends this record. The phone layout is on by device from the release that
carries this record; Automatic on a phone device is therefore the one place an existing install
changes without anyone choosing it.

*(Amended 2026-12-24, [ADR-0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md):
the list is longer. The phone layout is also drawn for a bank, credit card, cash, asset, liability or
loan register and a category register, for the Overview and for the Reminders page, and Review… and
Post or skip follow the layout for every row and series kind, not the investment ones only. A bank,
credit, cash or loan register, the Overview and reminders are therefore no longer in the list of
desktop-drawn routes above; the account list, sign-in, the budget, the reports and the rest still are.
The rule that a screen joins the phone layout in its own amending change stands.)*

*(Amended 2026-12-27, [ADR-0135](0135-phone-layout-for-the-remaining-pages.md): the rest join. The account list,
Structure, sign-in, recovery-code sign-in, first-run setup, the invite page, Account security, Budget, the reports,
per-ledger Settings, System, the securities pages, the ledger hub, the Moneydance import message and OAuth consent
draw phone components too, so the list of desktop-drawn routes above is empty. Only the dev-only style guide and the
routes that draw no page are outside the rule, and a test holds that every page route chooses by layout.)*

### D3 — Separate components over shared logic; no phone-only operations (decided by the owner, 2026-12-23)

The phone components (`routes/ledgers/register/investment/phone/`) draw over the same hooks and pure
modules as the desktop ones: the register's state and actions, the editor's model
(`useInvestmentTxnEditor`), the Shares / Price / Amount link, the pickers' ranking and eligibility
rules, the lot preview and the summary line. They call the same API with the same request bodies,
which a contract suite runs against both editors. Where the desktop held a rule inline, it was
extracted so both call it; nothing is copied. A word the desktop uses for a thing is the phone's
word for it. The phone has UI state of its own (a selection mode, an open sheet) and no operation of
its own.

### D4 — Phone dialogs and pickers are sheets, and Back closes the top one (decided by the owner, 2026-12-23)

- **Sheets.** `Modal` takes a placement: `sheet` anchors the panel to the bottom with 8 px top
  corners over the app-wide backdrop, `fullHeight` makes it as tall as the window (the editor, raw
  data), and the action footer has a stacked mode with 48 px buttons (`Button`'s `touch` size; the
  segmented control's `touch` size is 44 px). A picker or Filter sheet is as high as its list and
  stops short of the top of the screen, so the page's or the editor's header stays in view. The
  desktop dialogs keep their centred placement.
- **Back closes the top sheet and nothing else.** Each open sheet owns one history entry that carries
  state only: the address, the search and the hash stay as they are, so a reload shows the page and
  never a sheet, and no route needs a key for one. The browser's Back, an Android gesture included,
  pops the newest entry and the sheet that owned it closes; the page under it, and any sheet under
  that, stay. A sheet closed any other way (its Close, a backdrop press, Escape, the work finishing)
  gives its own entry back, so the history does not grow. A sheet that cannot close now (a save in
  flight) refuses the Back and keeps its entry. The history is only ever brought in line with the
  stack of open sheets, so a double effect or two sheets closing in one render settle on the same
  history. A Forward onto an entry whose sheet is gone steps back off it. A reload on a sheet's entry
  leaves a stale one, which the root layout gives back at start.
- **How.** TanStack Router accepts a state-only entry of its own (`history.push(href, state)`), but
  a sheet is not always inside a router, and the router already watches `pushState` and `popstate`.
  The sheets therefore call `window.history.pushState` with a marker in the state (`sheetHistory.ts`)
  and keep the router's own index in step, so its Back and Forward arithmetic stays right.
- **No unsaved-changes guard.** Closing the editor by Back, its Close or Escape drops the draft, as
  Escape does on the desktop. Nothing prompts. The editor is as tall as the window, so there is no
  backdrop to press.

### D5 — The editor on a phone (decided by the owner, 2026-12-23, except where marked)

- **Why Save is off is one list.** `useInvestmentTxnEditor` exposes one `reasons` list. It also
  carries the share-places-limit sentence and the tag-limit sentence, which already blocked Save but
  were not in the list the desktop printed. **A named desktop change:** the disabled Save's hover
  title on the desktop now prints this list, so it names those two reasons too. The phone footer
  prints at most three, then "and N more".
- **The footer's summary prints share magnitudes**, with no minus sign: the action says which way
  the shares went.
- **Return presses Save as Enter does.** In Memo and Check # a Return presses Save. In Payee, with
  the suggestion list on screen, it takes the highlighted suggestion instead (the first, until an
  arrow key moves it) and presses nothing; with no list it presses Save. It presses the real Save
  button, never calls the save from the key handler, so a save in flight holds the button as the
  pending contract requires.
- **Date is the browser's own date input**, through the shared field.
- **An Amount with no sign key is accepted as typed (settled by Claude, 2026-12-23, listed for
  override).** Shares, and an Amount whose sign is the person's to choose (a dividend, a cash
  transfer, a misc entry), carry a sign key at the edge of the field, and a minus typed in the
  field is ignored. An Amount that follows from the trade has no key: it cannot be typed negative
  on a numeric keypad, though the desktop accepts a minus there.
- **Viewport.** `index.html`'s viewport meta carries `viewport-fit=cover`, so a page extends under the
  notch and the home bar and the phone footers pad by the safe-area insets. A footer is kept above the
  on-screen keyboard from `window.visualViewport`: iOS Safari leaves the layout viewport as it was
  when the keyboard opens, and a browser that resizes it itself leaves the inset at zero, so nothing
  is applied twice.

### D6 — Review and Post open the phone editor sheet; their pages stay desktop (decided by the owner, 2026-12-23)

When the layout is phone, Review… on an investment row and Post or skip on an investment occurrence
open the phone editor sheet over the same editor hook the dialogs draw, so what they send is
unchanged. The states without an editor are sheets in the editor's frame: for Review, reading, a
failed read with Retry, a row gone and a row read-only here with its link; for Post, reading, a
failed read and a series that cannot be edited. Post's footer carries Skip as its leading row. A
bank row and every desktop path keep their dialogs.

Create reminder, from a row's sheet on the phone register, opens the reminder editor in the sheet
placement (full height, with the desktop's content unchanged). The reminder editor has no phone
drawing of its own (the open-work backlog).

*(Amended 2026-12-24, [ADR-0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md):
"A bank row and every desktop path keep their dialogs" no longer holds on a phone. Review… on a bank
row and Post or skip on a bank or managed-loan occurrence open the phone sheet too, a bank row in the
bank editor sheet and a managed loan payment in a read-only sheet. The reminder series editor now has its
own phone sheet, and Create reminder opens it, from either phone register and from every other place the
editor opens; the paragraph above, which describes the desktop content in a full-height sheet, is
superseded. The desktop dialogs are unchanged.)*

### D7 — What a phone sees elsewhere

The desktop drawing, as before. The phone register leaves the rail out while it is open and links back
to the ledger's Overview; a phone user reaches an investment account from the Overview or the rail
there, and reaches System, including the Layout row, the same way. The Layout row is therefore
drawn as a desktop page on a phone.

*(Amended 2026-12-24, [ADR-0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md):
the Overview is now a phone page and hides the rail, as the Reminders page does. In place of the rail
both have a Menu button that opens a "Go to" sheet listing the rail's entries in the rail's order, the
account list and the System gear among them, so a phone reaches every register and System from the
sheet. A destination without a phone drawing opens its desktop page, so the Layout row is still a
desktop page on a phone.)*

*(Amended 2026-12-27, [ADR-0135](0135-phone-layout-for-the-remaining-pages.md): System, including the Layout row in
Appearance, is a phone page now, and no destination of the Go to sheet is without a phone drawing.)*

### D8 — The phone draws the desktop's visual cues (decided by the owner, 2026-12-23)

A phone screen uses the desktop's glyphs, badges, status marks, chip colours, icons, wording, number
formats and emphasis for the same thing, from the desktop's own component or helper (`StatusBadge`,
`ReadOnlyBadge`, `ActionChip`, `FilterPill`, `registerRowStateClass`, `sentinelMarker`, the
register menu and filter-row cues in `registerCues` (picked row, count, ✓, chip, Clear all), the merge
candidate's `mergeCandidateSpans`, the conflict table), not a copy. It departs only where the phone needs it: a touch target's size, the
width available, the input method (native pickers, the keypad) or a sheet's mechanics. Arrangement
and sizing follow the approved phone design. A divergence is kept only with that reason written next
to it; a test holds each cue to the desktop's.

A caption keeps the desktop's capitals and tracking at the phone's larger size: legibility at touch
distance is a reason for the size, not for the case. Every row that opens a picker sheet ends in the
same down chevron (the editor's pickers, the Fee category row and the Filter's Category, Tags and
Securities rows: one `PickerChevron`), and the sheets' search fields carry no magnifier, as the
desktop's typeaheads carry none. The Filter's list pages act as the desktop's list does: Select all
and Clear are the desktop's matching pair of accent text buttons (`LinkButton`, at the touch size),
acting on the rows shown, with the shown count beside them, and Clear all empties the whole filter,
the search included.

The divergences kept, each with its reason beside it in the code:

- A card draws the desktop's warning fill and left bar for a row that needs review, and also prints
  "Needs review" in words. The desktop names this state only in its Needs review status view and its
  right-click Accept; the phone has no right-click and no hover, so the words are its only way to
  name the fill (input method).
- The Fee pair's "Fee category" and "Fee amount" lines name the two halves of the pair, which the
  desktop names only in the controls' own labels (width: the two parts stack, so each is named
  above its control). They are drawn as the desktop's hint line, in sentence case and subtle, at the
  phone's 13px, not as a capitalised field caption.
- A Filter list page keeps Done (sheet mechanics).
- The date rail's thumb is drawn at the touch size with no month ticks (touch target).

## Consequences

- A phone device sees the phone layout for investment accounts as soon as this ships, and any browser
  can choose otherwise. A tablet, a desktop and every other route are unchanged. *(2026-12-24,
  [ADR-0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md): the same holds for the
  registers, the Overview and Reminders it adds.)*
- The investment register and its editor exist in two drawings. The logic is in the hooks and pure
  modules, so a rule changes once; a wording or a sentence that both print is one constant. Counted
  whole-tree rules (pending buttons, Escape, outside press, role-gated writes, Overview reads) read
  the phone files as they read the desktop ones.
- The preference does not follow a person between browsers. That is the point (D1), and the cost: a
  second device is set separately.
- The desktop's disabled-Save hover title is longer when the share-places limit or the tag limit is
  what blocks Save (D5).
- **Proved on a handset after 0.161.0.** Long-press selection, the keyboard inset, the safe-area
  insets, the Back gesture, the native date picker, a fold or split-view resize with the editor open,
  and Review and Post from the Overview and the reminders were seen working on iOS Safari and Android
  Chrome; the jsdom and history tests remain the regression guard.
- The screens without a phone design were listed in the backlog
  (FU-122 to FU-125, and FU-127); each needed its own approval before it read the layout.
  *(2026-12-24, [ADR-0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md):
  FU-122 and FU-123 are closed; FU-124, FU-125 and FU-127 remain. 2026-12-27,
  [ADR-0135](0135-phone-layout-for-the-remaining-pages.md): FU-124, FU-125 and FU-127 are closed too, so no screen
  is without a phone design.)*

## Alternatives considered

- **Breakpoints on the one drawing.** Rejected: the register's grid and the editor's inline row do not
  narrow into a usable phone screen, and a width rule would flip a narrow desktop window.
- **A width-only device rule.** Rejected: a narrow window with a fine pointer is a desktop user who
  resized, and has no way into a layout they did not ask for.
- **A phone layout for every route at once.** Rejected: each screen needs its own design, and an
  unfinished one must not reach a phone.
- **A "use desktop layout" item in the phone's More sheet.** Rejected: one switch, in System,
  Appearance.
- **A route or search key per sheet** (`?edit=`). Rejected: a reload would reopen the sheet, and the
  key would join the router's conditional-key contract for a UI state.
- **No history entries, so Back leaves the register.** Rejected: a gesture meant to close a sheet
  would drop the person off the page and the draft with it.
- **An unsaved-changes prompt on Back.** Rejected: the desktop's Escape has none.
- **A server-stored preference.** Rejected for the reasons rail width is not stored there (D1).

## Amendment, 2026-12-24 — more screens join the phone layout (ADR-0134)

[ADR-0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md) amends D2, D6 and D7, in
place above: the bank-type and category registers, the Overview and the Reminders page draw phone
components, Review…, Post or skip and the reminder series editor open phone sheets for every row and
series kind, and the Overview and Reminders pages replace the rail with a Menu button and a "Go to"
sheet. Its design decisions, calls, divergences and named changes to shipped UI are recorded there. D1,
D3, D4 and D8 apply to the new screens unchanged, and D5's editor rules apply to the bank editor with
the calls C4, the design decision D5 and the question E1 recorded there.

## Amendment, 2026-12-27 — every remaining page joins the phone layout (ADR-0135)

[ADR-0135](0135-phone-layout-for-the-remaining-pages.md) amends D2 and D7, in place above: the account list, Structure,
sign-in and the other public pages, Account security, Budget, the reports, Settings, System (including the Layout
row), the securities pages, the ledger hub, the Moneydance import message and OAuth consent draw phone components, and
the list of desktop-drawn routes is empty. Its design decisions, calls, divergences, defects and named changes to
shipped UI are recorded there. D1, D3, D4 and D8 apply to the new screens unchanged.
