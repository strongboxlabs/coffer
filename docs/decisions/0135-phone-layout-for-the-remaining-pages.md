# 0135 — The phone layout reaches every remaining page

* Status: Accepted (amends [0132](0132-phone-layout-by-device.md) D2 and D7 and [0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md) D2: System, Appearance, sign-in, recovery-code sign-in, first-run setup, the invite page, Account security, Structure, Budget, the reports, per-ledger Settings, the securities pages, the ledger hub, the Moneydance import message and OAuth consent join the phone layout, so no route is drawn only as the desktop on a phone; the list of desktop-drawn routes in 0132 D2 is now empty)
* Date: 2026-12-27
* Related: [0132](0132-phone-layout-by-device.md) (the device rule, the hold, sheets, the Layout preference), [0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md) (shared phone pieces and their placement rule, `ActionsSheet`, the Go to sheet), [0060](0060-whole-db-backup-and-admin-role.md), [0099](0099-budget-as-guideposts-and-hand-rolled-charts.md), [0106](0106-folders-replace-tabs.md), [0111](0111-structure-is-one-page.md), [0117](0117-a-figure-opens-its-transactions.md), [0122](0122-the-security-page-is-three-tables-that-hold-all-their-rows.md) (the desktop behaviour a phone page keeps)

## Context

[0132](0132-phone-layout-by-device.md) and [0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md)
drew the phone layout for the registers, the Overview and the Reminders page, and left every other route as the
desktop drawing on a phone, each to join with its own approved design. This record covers the rest: the pages a
phone reaches that are a form, a table, a tree or a list of settings rather than a register.

The same rules hold as before: separate phone components over the same hooks and pure modules, the same API and
request bodies, no phone-only operation, the desktop's words (only "click" becomes "tap") and cues, sheets for
dialogs. This record changes no API and no schema.

The change is large, so it is built as extractions first and drawings second. Each desktop page that held its state
inline gives that state to a hook (for example `useAccountEditor`, `useBudgetMonth`, `useEditSecurity`,
`useBackups`) with the desktop's tests passing unedited, and the phone page draws over the same hook. A page the
desktop drew as one body is also exported as shell-free card bodies, so the public pages draw the same forms in a
phone frame and no passkey ceremony exists twice.

## Decision

### Design decisions D1–D6 (decided by the owner, 2026-12-26)

**D1 — System and Settings read as a section index, each section its own page.** The index lists the sections as
44 px rows with the desktop's attention dots and counts; a row opens the section, with a back chevron to the
index; a deep link opens a section directly. Rejected: one long page with jump links, and a sideways tab strip
(nine and eight tabs do not fit a 360 px width).

**D2 — A wide report table scrolls sideways under a held first column and header row.** The reach shadow shows
more to the right; the Total row and the sort headers are kept. Rejected: a card per row, and a summary card with
a row sheet (neither keeps columns aligned for comparison).

**D3 — Budget's category tree is drawn in place.** A 44 px toggle opens a parent's children under it, indented per
level; many parents can be open at once. Rejected: drilling down one level at a time.

**D4 — The phone Budget changes one target at a time.** The category sheet has the target field with Save target
and Clear target; the two month-wide fills stay on the desktop layout, each with a note. Rejected: read-only, and
everything.

**D5 — A tap on a Structure row opens its page; a 44 px kebab opens the actions.** This matches the desktop's name
link. Rejected: a tap that opens the actions sheet.

**D6 — Heavy tasks stay on the desktop layout, each with a note and a link.** The Moneydance import wizard, setup's
restore from a backup, Backups' Restore and Download, connecting a Drive, rotating the key, Upgrade's start,
settings and host commands, a bank feed's Connect and account mapping, account folder tools, the look-through
sleeves editor, Print for recovery codes and report export, and the Holdings performance plot ticks. Rejected:
drawing the minimal set only.

### Amendments to ADR-0132 and ADR-0134

**ADR-0132 D2 — the list of phone screens.** Every route that draws a page draws it by layout: the account list and
Structure (its three tabs and a tag's page), sign-in, recovery-code sign-in, first-run setup, the invite page,
Account security, Budget, the reports catalog and every report kind, per-ledger Settings, System, the securities
catalog and a security's page, the ledger hub, the Moneydance import message and the OAuth consent page, in
addition to the screens 0132 and 0134 list. The list of desktop-drawn routes that 0132 D2 and 0134 D2 name is
empty. Each route's component is a dispatcher (`useLayoutMode() === 'phone'` chooses the phone component, the
desktop component keeps its name and export), and a fail-closed test walks the route tree and requires every page
route to be a dispatcher. Its explicit exclusions are the four routes that draw no product page: the root layout, the
signed-in layout (an outlet that checks the session), the `/launch` forwarding step (it sends the reader on and draws
only a placeholder), and the development-only `/__styleguide` token catalogue, which has no phone drawing. The rule
that a screen joins the phone layout in its own amending change stands; this record is that change for all of them.

**ADR-0132 D7 — what a phone sees elsewhere.** The Layout row in System, Appearance is a phone page (it is the
first row of the System index), so a person who chose Phone on a handset changes it back on a page drawn for
a phone. 0134's sentence that a destination without a phone drawing opens its desktop page no longer has an
instance.

**ADR-0132 D1 and 0134 D2 stand otherwise**: the device rule, the preference, the hold and the sheets are unchanged.

### The calls

Calls the design and the build settled and the owner can override, each under its own heading. Code cites these
headings by name.

#### Shared phone pieces

Cross-page pieces live in the phone folder under `routes/ledgers/phone/` (the placement rule of
[0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md)): the section index and section page,
the desk-only note, the setting, switch and key-value rows, the copy and code blocks, the page footer dock, the
once-shown sheet, the public phone frame, the stat grid, the stacked tabs, the windowed list, the choice sheet with
search, and the table filter sheet with the checkbox list page it shares with the investment Filter sheet. A shared
piece with a default parameter keeps today's behaviour at its default, so the shipped phone and desktop suites stay
green unedited. The checkbox list page was extracted from the investment Filter sheet and both sheets render it (no
second implementation, and no assertion of the investment sheets' suites was edited).

#### The phone field scope

Inside `PhoneFieldScope` a text field is 48 px high with 16 px text; outside it, and inside a narrow dialog, `Input`
is unchanged. Only the phone's own scope switches the size.

#### The generalised title bar

`PhoneTitleBar` takes an optional ledger, a crumb trail with optional targets, a Back that is a link or a button,
and a trailing slot. With none of them given it draws the bar it drew before, byte for byte; with no ledger it draws
no crumb.

#### Sheet placement

A confirmation drawn as a phone sheet draws the grab bar, and refuses the browser's Back while its action is in
flight.

#### Once-shown sheets

A secret shown once (recovery codes, a master key, a backup passphrase, an invite link, a made token) opens full
height with one docked button in the desktop's word (Hide, Done or Continue): no Close, and Back, Escape and the
backdrop are refused for the sheet's whole life. It holds the layout while it is open. A sheet carries the
desktop's own controls and no more: Copy where the desktop has it, none where it has none (the backup passphrase
has no Copy). Closing the sheet hides the secret; the master key and the passphrase can be opened again, each open
behind a fresh passkey step-up.

#### Desk-only sentences

Where the desktop prints a command for a shell on the host, the phone prints one sentence in its place (D6),
settled by Claude: "The host commands for this are on the desktop layout." It stands in the Upgrade page's Needs
attention, did-not-start and Waiting-for-Coffer-to-restart cards, and the design gives no wording for it. The
owner can override the words by editing the one constant that holds it. Every other desk-only task (D6) is a
13 px sentence in the desktop's voice beside a 44 px link, "Change the layout in System, Appearance →", that
leaves any open sheets through the same hook the Go to sheet's links use, so Back does not land on a spare history
entry.

#### Layout holds

A page that keeps something a window change would drop holds the layout while it keeps it, from inside the shared
hook, so both layouts hold identically and no drawing remembers to. The held states are: the typed fields of
Sign in, recovery-code sign in, Setup and the invite page; an in-flight passkey ceremony on each of them and on
Account security; the restore flow; new recovery codes and a made token on screen; the New ledger sheet; and the
Moneydance import wizard while it holds a file, a name or a running import. A sheet holds through `Modal`. A window
change that arrives meanwhile is applied when the last hold is released ([0132](0132-phone-layout-by-device.md) D1),
so a tablet entering split view mid-form never swaps the page under typed text.

#### The first-run chooser

The first-run setup chooser prints its restore row ("Restore a backup on the desktop layout.") without a link. The
link's target is System, Appearance, a signed-in page, and a fresh install has no account to sign in with, so a link
there is a dead end. This edits the approved board by dropping the link; see the owner-visible entry.

#### The invite names the account it joins

The invite page's signed-in branch prints "Signed in as <username>" above its existing explanation, on both layouts
(the username, not the display name). Accepting attaches the ledger to the account on the screen, and the consent
page already names its account the same way.

#### Account security as one page

Account security is one page in the desktop's order, Passkeys, Recovery codes, Sessions, Connected apps, not an
index, because it has four short sections and each is a card list. Every ceremony and every once-shown secret is a
sheet over the page. The layout holds while a sheet is open, a passkey is being added, or new recovery codes or a
made token are on screen. The "last passkey" reason is the desktop's own constant printed under a disabled Remove
item.

#### The account editor sheet

The account editor on a phone is one full-height sheet over `useAccountEditor`, the hook the desktop dialog draws,
so a save sends the dialog's body and a stale version is answered by the same conflict question drawn as a sheet.
Sections keep the desktop's order (Identity, Details and, for a loan, Loan terms); the currency is the searchable
choice sheet with the most used codes first; the opening balance keeps the desktop's seed ("0", positive sign) with
a sign key; the loan estimate is a 13 px note; a currency change that makes a two-amount pair ends on the desktop's
end state with one full-width Done. `?edit=<id>` still opens the editor on load, and closing it clears the
parameter with `replace` so Back leaves the page.

#### Reasons from the start

A phone editor prints an unmet reason from the first paint, in the stacked footer above a disabled primary, where
the desktop's dialog leaves the button enabled and prints the refusal after the press (the account editor's "Name
is required.", New category's "Pick a parent category, or choose Top level."). The words are the desktop's, earlier,
so a press never exists only to be refused. Editors print server refusal sentences only after a save; the
security and price editors print no pre-save reason line.

#### The phone Structure page

Structure on a phone is a frame (title bar with Menu and "Structure", the View only chip for a viewer, the stacked
tabs with the desktop's counts, one scrolling region) around each tab's own list. The frame is the layout route's
dispatcher and each tab and the tag page have a dispatcher of their own, so a window change swaps only the drawing.
A row is a two-line card, 64 px, in the desktop's group order and words (Banking, Credit cards, Investments, Assets,
Liabilities, Loans), always open and with no group totals; an account card shows "institution · currency", which
the desktop hides below its `md` width, and its balance in the account's own currency (never red), with no figure
until the Overview read lands. A tap opens the row's page and a 44 px kebab opens an `ActionsSheet` (D5); a system
row and a viewer get no kebab. The lists are windowed. "New account", "New category" and "New tag" are floating
pills for an owner or editor and are absent for a viewer; the empty Accounts tab draws the panel's own New account
button and no pill, so one action has one target. The search draws the magnifier the desktop draws.

#### The stacked tabs

The Structure tabs and a security's tabs switch with `replace`, so Back leaves the page instead of walking tabs
(the desktop's tab links push history). A tap on a tab changes the route's tab, the scroll position resets to the
top of each tab because the scroll container outlives the change, and a tab whose count has not answered is its
label alone.

#### Stacked tab counts

Stacked tabs draw a label over its count, never wrapping the label and never squeezing a tab below its text. The
control is held by class assertions; a 360 px width is a measurement taken in the preview, not a CI test, because
jsdom does not lay text out. The count keeps the desktop's own count face (muted token, no opacity) and the control
is 56 px tall.

#### The phone Tags tab

Tags are flat cards (a 12 px round colour dot, the name, "N transactions"), with a kebab to Open transactions, Edit
tag…, Merge… (disabled under two tags) and Delete, and a 48 px "Remove N unused" that acts with no confirm, as the
desktop does. New tag and Edit tag are partial sheets, Merge is a full-height sheet whose target is a searchable
choice sheet with the source tag left out, and Delete is a confirm sheet with the desktop's three body forms. The
sheets draw over the desktop dialogs' own form hooks, so a tag is written one way whichever layout draws the form:
the colour is sent only when it changed, a name that did not change is not sent, and a name is cut at the desktop's
limit. A tag's page has the crumb "Tags / name", a debounced search, a Filter sheet (account as a single choice,
From, To), line cards in the desktop's column facts, "Showing N so far" and Load more.

#### The tag colour

The swatches are 44 px circles in two rows of six. "No colour" is offered on New tag only: the edit endpoint sets a
colour and cannot clear one, so Edit tag offers the swatches alone, as the desktop's Edit does. The chosen swatch
wears the ring, and a press is refused while the sheet's save is in flight.

#### The security edit sheet

Edit security on a phone is one full-height sheet over `useEditSecurity`, so a save sends the PATCH and then the PUT
of sleeves that the dialog sends, each at the version the one before answered, and a stale version is asked in a
sheet. The form's fields draw under the phone field scope with the native Asset class select kept; the
classification (Vehicle, Region, Size and Style or Duration and Credit, Tax character) is picker rows over the same
values in the desktop's order. For a multi-asset security the look-through sleeves are shown read-only with their
total and rows and the note "Edit the sleeves on the desktop layout."; the phone save sends the stored sleeves
unchanged. Moving the Asset class to multi-asset on a security that is not multi-asset refuses Save, with the reason
line and the same note, because the sleeves cannot be set here. The footer is Cancel and Save, with no "Back to
catalog" button; the page under the sheet carries the back chevron and the crumb. Save waits for the sleeves read
(see the defect of that name).

#### The security price and edit sheets

Add price and Edit price are one full-height sheet over `usePriceEditor`: Date, Price, Currency, High, Low and
Volume, versioned against the security, with Delete price above the buttons behind its own confirm sheet. Both
editor sheets print only the sentences the server refuses with (including a failure that carries no code), not a
reason line before the press, and a refusal a field already shows is not printed twice.

#### Token, code and URL fields

A field for a token, a code or a URL turns off automatic capitalisation and autocorrection, on both layouts, so a
phone keyboard does not rewrite what is pasted or typed. A benchmark symbol field on the phone alone asks for capital
letters.

#### The lapse redirect

When a session lapses, the sign-in page keeps the page's search string (a budget month, a report's controls), not
only its path, and follows it after sign-in. The address is validated before it is followed: same origin, one
leading slash, no scheme, no `//` and no `/\`. Anything else lands on the ledger list (`/`). The hash is not carried.
A path with no search string keeps today's exact value, so the launch page's own redirect is unchanged.

#### The section routes

`/settings` keeps an explicit `tab=general` and `/system` an explicit `tab=about`: on a phone an explicit tab is a
section's page and an absent one is the index. An unknown tab is coerced to the default section. The desktop's tab
clicks still write no key for the default tab, so a desktop address does not change. A generic link to `/settings`
or `/system` with no tab lands on the phone index; a signed-in person who is not an administrator sees System's
index with the two sections that are open to them rather than a redirect.

A section page opened from the index marks `history.state` as coming from the index. Its back chevron steps back
when the marker is set and otherwise replaces to the index, so two index entries never stack in the history. Writes
to `history.state` elsewhere preserve the state they find. The System index lists Appearance first, because the
Layout row is what a phone needs first; the desktop keeps About first.

#### Appearance on a phone

Appearance is the first screen of System. Its three option groups (Theme, Colour, Density) are cards with a 44 px
radio row, a 13 px hint and the desktop's 208 px preview under the row. Save and Cancel dock to the bottom of the page
while a draft differs; with nothing to save the page ends with "Up to date." The Layout control is a touch
segmented control that applies at once, as on the desktop, and so drops any unsaved theme, colour or density draft
(three radio choices, no hoisting of the draft above the page). The Layout sentence names no screens.

#### Public pages on a phone

Sign-in, recovery-code sign-in, setup and the invite page render the desktop's card bodies inside the public phone
frame (the brand, the top safe-area padding, a card that starts at the top, 16 px side margins, the phone field
scope), not phone copies: the forms are already one column and a copy would be a second passkey ceremony. The primary
button stays in the flow with no docked footer (the forms are short enough to sit above the keyboard at 360 by 800).
The recovery-code links are 44 px text buttons with the desktop's words, and the passkey wording is the desktop's
("Tap or insert your authenticator…", "Tap your authenticator…"). Recovery codes and the welcome panel render in one
column at 44 px rows, with Copy and Download stacked at 48 px and no Print.

#### System sections on a phone

Each section draws over the hook extracted from the desktop panel. Encryption shows the key's status and Show key in a
once-shown sheet (Rotate is desk-only); Backups draws the passphrase status with its Set and Change sheets, Create
backup, the backup cards with a kebab (Pin, Delete) and the Drive card, and never Download or Restore; Upgrade is
read and progress only (versions, Check now, release notes in a tall sheet, the three-step text, the polled progress),
so a restart started elsewhere can be watched; MCP is the status line with Enable and Disable, the address, the
AI-writes button and the connected apps with each confirm as a sheet; Users is a card per user with an actions sheet
(Sign out, Make admin or Remove admin behind a passkey step-up, Disable or Enable), Invite a user and the pending
invites; Notifications is the shared target card list with Add target as a full-height sheet. Every write body equals
the desktop's at `fetch`.

#### The hub

Manage ledgers on a phone (`/`) is the desktop page's data and words in the phone's shape: the Menu button (the Go
to sheet, whose ledger picker reads "Manage ledgers" when no ledger is open) and the title, then the subtitle with
"Tap" for "Click", then Import from Moneydance, Demo ledger and New ledger stacked as 48 px buttons with their icons.
The list is a count heading over 56 px rows (the building icon, the name, the attention count with the ledger as its
context, the role in caps); a Demo ledger whose examples were not all added says so under its row, exactly when the
desktop does; the Demo build rows follow the ledgers (Preparing with its bar; Failed or Interrupted with a 48 px Try
again, `DemoBuildRow` taking a size that defaults to the desktop's). An empty hub draws the two desktop cards
stacked, and a failed read draws the desktop's panel. New ledger is a full-height sheet over `useCreateLedger`, the
hook the desktop dialog uses, so a create sends the body the dialog sends; the sheet holds the layout while it is open.
The Demo build, the ledger reads and the attention counts are the desktop page's hooks, not copies. The Go to
sheet's "Manage ledgers…" closes the sheet on the hub, and an owner or editor sees "Manage folders on the desktop
layout." with its link under the account sections when any section draws.

#### The import message

`/imports/moneydance` on a phone is a message page: the heading "Import from Moneydance", the sentence that importing
needs the export file from the computer that runs the app, and a link to System, Appearance for the desktop layout.
Nothing on it uploads or starts an import. The wizard it stands in for keeps a chosen file, a typed name and a running
import in its own state, so it holds the layout while it has any of them (`useLayoutHold` in `ImportLedgerPage`, one
call shared by both layouts of the dispatcher): a tablet that enters split view mid-wizard reads as a phone, and
swapping the wizard for the message would drop the file and the name and hide the result of an import that still
completes on the server. With nothing chosen, a window change swaps the drawing at once. The design called the
import "App A"; that is its synthetic alias, and the page prints the product's own heading.

#### The consent page

`/oauth/consent` is an authed route, so it draws inside the signed-in shell, which is `h-dvh overflow-hidden`. On the
desktop drawing the page puts its card in a scroller of its own (`overflow-y-auto`, the shell's one scrolling child),
so a window shorter than the card, or a card taller than the window, no longer cuts the card with Allow out of reach.
On a phone the rail is hidden (`useHideRail`), the public phone frame draws the same `ConsentCard` and the main pane
is the scroller. The card is one body for both layouts over `useConsentRequest`: Deny and Allow stay the form POST
and full navigation the desktop sends, with the same fields. The redirect host and the client id wrap in mono and are
never cut, because the end of a host says whose it is. The phone stacks each definition label over its value, prints
the 11 px lines at 13 px, and draws Deny then Allow side by side at 48 px through the stacked `ActionFooter`. The
desktop sets label and value on one line and, where the card is narrower than 20 rem (a container query on the list),
drops the value under its label so it never shrinks to a column of single characters.

#### The Loan schedule table and the chart selection

The phone's Loan schedule table keeps the desktop's own fold (the first six and the last three rows, the middle folded)
and takes no fold setting of its own, so the two layouts show the same rows. The Returns and Holdings performance
charts select a period by a tap or a click: the touch selection layer accepts any pointer type on release (a touch
scroll ends in a cancel, not a release, so a scroll never selects), and the layer exists only where a chart is given
`onSelect`, so the desktop drawing is unchanged. The build's plan had the table take a `fold` prop; the desktop
already folds, so the plan's premise was wrong and the prop was dropped. Nothing visible changes.

#### Report controls and saved reports

A phone report is a frame (back chevron, crumb "Reports / name", a 44 px actions button, the Edited chip with
Revert, the description, a settings line that reads the controls' words in order, the "Settings" and "Filter (n)"
buttons with removable chips) around a kind's body. The Settings and Filter sheets stage a draft; Done applies it
with one `replace` after the sheet's history entries are given back, and Back or Cancel discards it. This differs
from the desktop, which applies each control at once by replacing the URL, because a replace would replace the open
sheet's own history entry. Each control is a picker row that opens a choice sheet; an option the desktop disables is a
disabled row with the desktop's reason printed under it. The report option lists are the desktop's own constants
(`reportControlOptions` and `investmentControlOptions`), never redeclared. The actions sheet keeps the desktop's
order: Revert when Edited, Save for the owner of the loaded report, Save as…, Edit details… for the owner, then the
Export items. Saved-report writes (Save, Save as, Edit details, Delete, pin) are drawn on the phone over the same
hooks and send the desktop's bodies, and the name-taken refusal prints under the field. A phone never marks a
report Edited by itself: a chart draws the spec as saved. The saved-report cards follow the desktop's cues (name,
description, spec subtitle, the Shared caption).

#### Report tables and drills

A wide table draws in a sideways scroller with the first column held, a reach fade and a position bar (D2); a table
that fits draws without a scroller. Its header row is held only against that scroller, which does not scroll down on a
phone, so it leaves with the rows everywhere except the windowed Returns table (see "Honest limits"). Rows, sort headers, fold toggles and figure cells
are 44 px. The report tables take a `touch` pass-through whose default draws today's markup. Figures stay drill
buttons in 44 px cells; a chart tap selects a segment and prints the selection line with "Show transactions →", and
a second tap on the selection also drills. The desktop's five "Click for …" hint constants read "Tap for …" through
one helper. A drill is a tall partial sheet of line cards with Load more, the count and Export CSV in its footer
and, for the transactions drills, "Open as Transactions report". Investment drills (lots, holdings, sales, income
lines) have no "Open as Transactions report", as on the desktop. Print is never offered. A figure that combines
currencies is withheld exactly where the desktop withholds it; no figure on the phone adds currencies.

#### Holdings performance on a phone

Holdings performance draws the desktop's default set, only the combined line and the benchmark, because the phone has
no plot ticks (D6) and the desktop plots nothing else until a holding is ticked. A 13 px note says "Choose holdings
to plot on the desktop layout." The table has no tick column, keeps the server's order, and prints the desktop's
words for a holding that cannot be plotted; the column explanations print as a 13 px definition list under the
footnotes, in the desktop's title words, because a phone has no hover.

#### Returns table windowed on the phone

The Returns table on a phone draws one row per period end since inception, windowed: each series is flattened into
one list of rows (the series heading row, then its points, in today's order) drawn through react-virtuoso's table
variant with the report frame's own scroller as the scroll parent. The first column stays held and
the table still scrolls sideways under the same scroller (D2). The header row is held by a copy drawn at the top of the
page's scroller (see "Defects fixed in the same change"). Figures and their formatting come from the same code
as the desktop; the desktop branch of the table is byte-identical. The design line ("a row per period end since
inception, windowed") is met, so this is not a divergence. The test setup's stand-in for the library draws every
row, as it does for the other windowed lists, and one test uses a bounded rendering to hold that a long weekly
series draws fewer rows than it holds while its first and last periods are reachable. A table drawn without a report
frame draws every row as before. In the windowed drawing a series heading row heads its own row (`scope="row"`),
because one table body now holds every series, and each period end in a table of several series names its series for
a screen reader, because the heading row can be scrolled out of the window. The desktop drawing is held by a markup
hash test. jsdom cannot lay out a list, so the real library is proved only to be handed every row and to draw fewer;
how it feels with hundreds of period ends is a handset check.

#### Settings sections

The Settings index is nine 44 px rows in the desktop's order and words, not filtered by role, with the attention
count on Notifications. General, Members, Snapshots, Quotes and Benchmarks, Exchange rates, Bank feeds,
Notifications, Activity and Import layouts each draw over the hook extracted from the desktop panel. A section's
crumb is "Settings / name". A viewer reads each section and sees no write control. Notable calls:

- The arrival-check strip on General keeps a phone reader on General (`tab=general`) after the check; the desktop's
  strip target is unchanged.
- Maintenance runs Check consistency and every Repair as one pending group, with the desktop's projection cards and
  the "Show N mismatches" sheet; Danger zone is behind a typed-name confirm sheet at 48 px.
- Bank feeds is run and watch on the phone and set up on the desktop (D6): Sync all, Sync automatically, connection
  cards, Sync now, Rename and Disconnect for an owner (Sync now only for an editor), the list for a viewer. The
  read-only feed-account row prints the sync-from words and "Not mapped" for every role (the desktop shows the
  sync-from date only inside its editor and "Not mapped" only to a non-owner). The subtitle is the desktop's first
  sentence; its owner-only second sentence is dropped because no connect field exists here.
- Notifications reuses the System page's target card and Add target sheet with a ledger variant (a Name field, no
  upgrade-notices box), keeps the desktop's viewer sentence, and never shows a stored URL.
- Quotes writes the whole provider list as one body, as the desktop does, never one provider at a time.
- Snapshots offers Restore to an owner only and when the snapshot is restorable; the restore sheet blocks dismissal
  while it runs.
- Exchange rates draws one card per pair that opens the pair's rates in a sheet (50 a page with Load more) and an
  Add rate sheet; the rate body is held equal to the desktop's over the boundary matrix.

#### Budget on a phone

The Budget page is a title bar with Menu, the month control (44 px, `replace`, the current month drops the
parameter), the figures first and the chart under them (the desktop stacks the chart first below 1024 px), then the
category tree drawn in place (D3) as cards: name and Spent, the bar, then "Target … · Difference". A category's
sheet (a tall partial sheet) holds Spent, Target, Difference, the bar, the target field and Save target and Clear
target stacked full width in the body, and the category's transactions with the "Open the register" link (D4).
Calls: the sheet closes after a successful write and stays open on a refusal; Clear target is drawn only when a
target is stored; an empty field turns Save off with no hint; a viewer gets no "Clear it…" words; the version is
frozen when the sheet opens; a blocked row prints the desktop's sentence naming the blocker (the code's own
answer), not the open row, and draws no field. The notice that follows a fill or a write clears when the month steps, on both layouts (see the
defect of that name).

#### Securities on a phone

The securities catalog is cards linking to the page, a Sort button over the shared sort sheet (default Amount,
descending, as the desktop), "Show inactive securities" on by default, and a floating Add security pill for an
editor. A security's page has the crumb "Securities / ticker", Edit for an editor, a stat grid, and the stacked
tabs on `?tab=` (Holdings, Transactions, Prices) with the desktop's counts. Holdings are cards per brokerage with a
"N lots ›" row that opens the lots sheet and a Total card with no sum the desktop does not draw. The Transactions
and Prices tabs are windowed with no bound (no number is tuned to a dataset), print "Loading more…" at the end of a
paging list, and carry Sort and Filter controls over the desktop's own table model, so both layouts filter and sort
by one model.

#### The Prices tab filter and sort

The phone Prices tab gains the same Sort and Filter controls as the phone Transactions tab on the same page, offering
exactly the desktop Prices tab's filters (the date range and the Source list) and its sort keys (every column),
mapped through the shared table model's `filterPrices`, `priceSortValue` and `rowsSummary`, with the desktop's default
sort (newest first). The page holds the filter and sort, so they survive a switch of tab as the desktop's do. The
empty-filter sentence, Clear all and the filter sheet's Back follow the Transactions tab. A viewer sees the same
controls (they read). Prices are not money columns, so nothing is rounded and values are asserted unrounded. The
owner chose this when the design left the Prices tab without them; see the owner decisions below. No desktop change.

#### Calls settled by Claude

The following were settled while building and are listed for the owner to override. None changes a chosen board
or a sentence of the design except where an owner-visible entry says so.

- Cross-page pieces live in `routes/ledgers/phone/`; `PhoneTitleBar` stays where it was and is generalised in place;
  `PhoneFieldScope` moved to the shared folder with the old file re-exporting it, so no importer was edited.
- Structure has a layout dispatcher plus one dispatcher per leaf and the tag page.
- Setup and the invite page: the hooks are extracted and the card bodies are shell-free exports that both layouts
  render. No phone copy of any form or ceremony exists.
- Edit security with a failed sleeves read keeps Save refused and prints the read error; no PUT is ever sent with an
  empty sleeves list.
- `useWindowedList` is a new in-memory windower over react-virtuoso for lists the page holds whole; the register's
  server-cursor window is untouched.
- A desk-only link inside a sheet leaves through the hook that gives back the sheet's history entry.
- The option lists of the reports live in two modules, one per owner of the views that used them.
- `ConfirmDialog` in the sheet placement refuses Back while its confirm is in flight (a named change).
- Each once-shown sheet refuses Back and Escape for its whole life; regenerated recovery codes put the
  acknowledgement in the body and dock Continue.
- `RestoreFlow` holds the layout while mounted.
- The two-slot stacked `ActionFooter` has `min-w-0` so a long pending label cannot widen one half.
- Users: Revoke invite and Sign out act at once, as the desktop's do, and the sole-administrator locks are reason
  lines. The notifications target card and Add target sheet are shared by System and Settings.
- Upgrade's host-command panels keep their state words and replace every command row with the desk-only note; no
  typed phrase and no settings card is drawn. Release notes wrap, as the desktop's do.
- Structure: the tag page's Account filter is a single choice, as the desktop's control is; the folder note is part
  of the Go to sheet's account sections, not a new entry kind; the opening balance seeds as the desktop does; the
  list hooks are part of the extraction.
- Reports: figures stay 44 px drill cells; "Tap for …" hints come from one helper; Transactions is one line card per
  transaction; Expand all and Collapse all are hoisted by a table prop with the default drawing unchanged.
- Settings: the crumb reads "Settings / name"; the pair-sheet count text reuses the hub's list; Members keeps its
  username line; the bank feed kebab is owner-only for Rename and Disconnect.
- Securities: the native Asset class select is kept; a paging list end prints "Loading more…"; no Sort on Holdings
  cards; `Input` honours the field-size context and only fields under the phone scope change.
- The hub subtitle reads "Tap into one to see its accounts."; the import page prints the product's own heading.
- The sheet's typed-confirmation field is 48 px (the design) where the shipped dialog's was 44 px; phone check rows use
  the large checkbox box.
- The unchosen boards are recorded in this record only (see Alternatives considered).

#### Calls settled in the review of the built pages

Where a drawn board and the built page disagreed, these were settled while reviewing the build, and are listed for
the owner to override. Each is a call, not a defect; a board that differs from the desktop's own cue is held to the
desktop's (ADR-0132 D8), and each says which.

- Panels, bordered lists and cards stay square-cornered on a phone, as ADR-0021 Rule 2 draws the desktop `Panel` and as
  the first phone release draws them. The boards' rounded corner is a drawing slip, not a change.
- The touch `Button` keeps its 16 px label and 24 px side padding wherever a board draws a smaller face (Go to the
  month, Save target, Clear target, the account page's action labels); only Add (Quotes) and Disconnect take 16 px
  side padding, where the field beside them needs the room.
- Every section intro on the System phone page is the phone note's 13 px, the size Backups already drew; a warning or
  a once-shown sheet's explanation keeps the desktop's 14 px (the AI-writes warning, the invite-link sentence, the
  new-token sentence), and the desktop panels are unchanged. The AI-writes warning stays semibold throughout, as the
  desktop paragraph is.
- A stacked two-slot footer whose commit label is long (Add a passkey's pending "Tap your authenticator…") draws both
  labels on one line, at 12 px on a 360 px phone, 13 px from a 348 px row and 14 px from a 372 px row, with a 6 px
  side padding (`fitLabels` on `ActionFooter`). Every other footer keeps the touch `Button` face.
- The Account security page starts 8 px under the title bar, as its page is drawn, where the System page keeps 16 px.
  Its status lines (recovery codes remaining, the once-shown token sentence) are the desktop's 14 px.
- A value shown and not editable on a phone (an account's Type, a category's Kind and Parent) is a grey-filled field
  with the value at full strength, not a dimmed input that reads as empty (`READ_ONLY_VALUE_CLASS`).
- The account editor's Clear (Opened on, First payment, First payment date, and the Interest category, Escrow account,
  Dividend category, Fee category and Pays from pickers) sits at the right end of its field's caption line, in one
  place for dates and pickers (`ClearableCaption`). The boards draw no Clear; the desktop clears these values from its
  own controls, so the phone keeps the action.
- A phone's row kebab is the desktop's glyph (14 px, three dots, muted) in a 44 px target; the boards' bolder, larger
  dots are not drawn.
- Saved report cards keep the desktop's accent border; the Transactions report's amount is the desktop's signed
  formatter (a minus on a negative, nothing on a positive); a report's list error keeps the desktop's pink ground; the
  Consent card's Client ID value stays muted, as the desktop draws it; and while a passkey is being added the phone's
  Cancel and close are held, as the desktop's add row has neither (ADR-0132 D4).
- A settings card's title is 16 px on a phone; where the desktop panel is semibold (Bank feeds) the phone keeps that
  weight.
- The Budget category sheet's Transactions caption is the editors' 10 px capital caption.
- The Quotes Add button beside the benchmark symbol field reserves the width of its "Checking…" label (ADR-0023 §L)
  with 16 px side padding, and the field's placeholder is drawn at 14 px so the desktop's words fit.
- Rows that are not tap targets (the Returns table's rows, the Loan schedule's payment rows, the key's rows) keep the
  drawn height; only a tap target takes 44 px.
- The Returns and Holdings performance charts, their selection box and their key are one bordered card on a phone; the
  key's rows are 36 px and the combined line's row is bold. The Returns selection prints the period end as a full
  date, as the desktop's tooltip does. A Holdings performance row has a swatch only for a plotted line, and none is
  plotted (ADR-0135 D6).
- A drill sheet opened from an investment report is a partial sheet as high as its cards, up to the tall sheet's cap,
  its body scrolling inside it (`partial` on `PhoneSheet`). A card's lines are 15 px, its date is a bold figure, and
  a Total card's figures are semibold.
- The Gains table's first column is held between its minimum and maximum widths on a phone.
- A report's conversion note is the third line of its header, after the description and before the settings line,
  underlined at rest (`conversionNote` on `ReportFramePhone`); Asset allocation, which drew none, now draws the one
  its desktop header draws. Investment income's key under the chart is ruled rows with the Total as the first row
  (`legendRuled` on `ReportChart`); Income and expenses keeps the plain key.
- A phone's Net worth selection reads as words in the sans face and figures in the mono face, in two lines; the
  Balances "Tap a balance…" hint follows the table and precedes the notes; the report tables on a phone start their
  names at the table edge plus the touch padding, a parent's toggle taking the edge.
- A tag merge sheet's summary paragraph keeps the desktop's relaxed line height at the phone's note size; the note's
  tighter leading no longer replaces it.
- The Budget category sheet's Spent and Difference rows are read, not pressed, so they are 44 px tall as drawn; the
  target field and its two buttons stay 48 px. The target block closes on the same hairline as the read-only Target
  row, and the Transactions caption sits 4 px above and 4 px below.
- The Reports catalog's phone card sets its blurb on a 24 px line directly under the 44 px name row (no gap); saved
  cards keep an 18 px line.
- A phone report frame with neither a Settings nor a Filter button (the Loan schedule) draws no controls row and
  closes 6 px under its settings line; every other frame closes 12 px under its controls row.
- The held first cell of a phone report table is drawn on the table's own ground, not on a tint, in every report table
  that holds a first column (Returns, Capital gains, Portfolio, Asset allocation, Net worth, Holdings performance and
  the Loan schedule); the constant is shared (`TOUCH_FIRST_CELL`) and a test holds it for each table.
- A report table drawn for the phone keeps the desktop table's type: the 10 px uppercase header caption, 12 px
  figures and the touch padding on the held first column. The boards draw the caption at 12 px, the figures at 13 px
  and a wider first-column padding; that is a drawing slip, not a change, as a board that differs from the desktop's
  own cue is held to the desktop's (ADR-0132 D8).

### Divergences from the desktop

The divergences of [0132](0132-phone-layout-by-device.md) D8 and [0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md)
stand. These are added; each is held by a test where it is a cue, and every cue not listed is held to the
desktop's. Each carries its reason, the only reasons ADR-0132 D8 allows: touch size, width, input method, or a
sheet's mechanics.

1. Settings and System draw a section index and one section per page, with a back chevron to the index, instead of
   a tab strip (width: nine and eight tabs do not fit 360 px; D1).
2. System's index lists Appearance first, and `/system` with no tab shows the index, not About (the Layout row is
   what a phone needs first). The desktop keeps About first.
3. An Appearance option's 208 px preview sits under its radio row, not beside it (width).
4. Appearance's Save and Cancel dock to the bottom of the page while a draft differs; when nothing differs the page
   ends with the desktop's "Up to date." line (length).
5. Every desktop control under 44 px is drawn at 44 px (rows, toggles, segmented controls, kebabs, text buttons) or
   48 px (fields, buttons): the Layout control, the Structure toolbar's buttons and checkbox, the Budget month
   stepper, report selects, Remove and Revoke buttons, the Computed | Fixed radios, recovery-code rows (touch size).
6. Public pages use 48 px fields with 16 px text, start at the top under the safe area instead of being centred, and
   pad the top inset (input method: iOS zooms into a field under 16 px, and a centred form puts Sign in under the
   keyboard).
7. 11 px hints, links and warnings print at 13 px; the 11 px links ("Can't use your passkey? Use a recovery code",
   "← Back to passkey sign-in") are 44 px text buttons (touch size).
8. Hover titles print as visible text: the remove-last-passkey reason, "Account type can't be changed", the category
   Kind reason, Budget's hover sentence, a category's full path, the target's meaning, a
   transaction memo, the Snapshots cap, the sole-owner and sole-admin locks, "Set a backup passphrase first.", the
   benchmark cap, an unavailable report option's reason, an unbacked price source and the Holdings performance
   column explanations; "no rate" opens the shipped `NoRateSheet` (input method: no hover; ADR-0134 divergence 9).
9. Kebab and context menus are `ActionsSheet`s (sheet mechanics; ADR-0134 divergence 8 extended).
10. The Structure tabs and a security's tabs are a full-width touch segmented control that switches with `replace`,
    so Back leaves the page, 56 px with the counts under the labels (touch size; the desktop's tab links push
    history; see divergence 38).
11. Structure rows are two-line cards, and an account card shows "institution · currency", which the desktop hides
    below `md` (width).
12. Native selects are picker rows with choice sheets; the long lists (currency, tag merge target) get a search field
    and, for currencies, the desktop's most-used group first (input method). The security's Asset class stays a
    native select.
13. Budget's hero prints the figures first and the chart under them; the desktop stacks the chart first below
    1024 px (arrangement follows the phone design: the shipped phone Overview's This month does the same).
14. Budget's table is a card per category: name and Spent, the bar, then "Target … · Difference" (width: five
    columns do not fit 360 px).
15. A category's transactions open in a sheet instead of a panel under the row (width; sheet mechanics).
16. Under D4, a target is set with explicit "Save target" and "Clear target" buttons instead of Enter or blur
    committing and Escape abandoning; an empty field does not clear (Clear target does); a negative figure shows
    the API's sentence as a hint; a stored target with no rate opens empty with a hint naming its currency instead
    of the placeholder "Enter clears" (input method: a phone keyboard has no Escape and its Return is not a reliable
    commit). The design said the desktop's refusal for a negative or non-number figure; the desktop has none, so see
    the owner-visible entries.
17. Report controls are a settings line and a Settings sheet whose changes apply on Done (sheet mechanics; see
    "Report controls and saved reports").
18. Report header actions and the Export menu are one `⋯` actions sheet (width).
19. A tap on a chart selects and prints a selection line with "Show transactions →"; the desktop drills on click and
    explains on hover (input method).
20. Drill panels and report side panels are sheets (width: a 480 px panel).
21. Summary strips are a two-column stat grid (width: five to seven cells in one row).
22. Wide tables follow D2: a sideways scroller with the first column and the header row fixed (width).
23. Ranked lists (Income and Expenses with Period None, Asset allocation's bars) draw the name and figures on one
    line and the bar under them at full width (width: fixed columns leave about 20 px of bar).
24. Print is not offered (recovery codes, report Export), under D6 (a handset has no reliable print path; printing
    in the installed app is unproved).
25. Save as and Edit details are sheets, not an inline form and a centred dialog (width; keyboard).
26. Tables the desktop draws for lists (securities catalog, a security's three tabs, a tag's page, backups, users,
    members, exchange rates, activity) are cards (width).
27. Manage ledgers' three header actions stack as full-width buttons (width).
28. The D6 desk-only tasks are replaced by a desk-only note with a link to the Layout row (a desk task: a file from
    a computer, the host's shell, or a long set-up).
29. Holdings performance has no plot ticks; the chart plots the desktop's default set (D6: the ticks are
    browser-only state tied to hover between chart and table).
30. Tag colour swatches are 44 px, in two rows of six (touch size).
31. The currency choice sheet (account editor, New ledger, ledger Settings) prints the headings "Most used" and
    "All currencies" over its two groups; the desktop's picker is one flat list, most used first, with no headings
    (input method: a sheet is scrolled where a native list is spun). The order and codes are the desktop's.
32. Consent's definition rows (Sends results to, Client ID, Signed in as) stack label over value; the desktop sets
    them side by side (width: a host and a client id wrap in mono and need the whole line).
33. Edit security has no "← Back to catalog" button in its footer; the footer is Cancel and Save, as every phone
    editor's (sheet mechanics).
34. Bank feeds' subtitle prints the desktop's first sentence only and drops the owner-only second sentence, because
    under D6 there is no connect field on the phone to paste into; the desk-only note "Connect banks and map
    accounts on the desktop layout." stands in under "Connect a new institution".
35. Phone editors print an unmet reason from the start (see "Reasons from the start"; sheet mechanics).
36. A revealed secret (master key, backup passphrase, invite link, token) is a once-shown sheet, and closing the
    sheet hides it; the desktop prints an inline box with Hide beside the Show button. The box's content is the
    desktop's (sheet mechanics).
37. The empty Accounts tab draws the panel's New account button and no floating pill; the desktop draws its
    toolbar's New account and the panel's button together (touch layout: two targets for one action).
38. The tab counts of a security's page and of Structure print under the label in a 56 px control; the desktop sets
    the count beside the label (width: with the counts inline the three tabs need more than the 326 px a 360 px
    phone leaves inside the control's border, so the last tab's text is cut; stacked they fit with room to spare).

Not divergences, because they follow the desktop: the MCP panel's status line with Enable and Disable buttons; the
Quotes providers' "On" or "Off" word and checkbox; a pending invite's Revoke and a notification target's Remove
acting at once with no confirm; a notification target card never showing its stored URL; a sign-in's Rename beside
its Revoke; Sign out never locked for the sole administrator; the revealed backup passphrase with Hide and no Copy;
Move's "Top level (no parent)" row and "New parent" picker; Restore offered to an owner only; no group totals on the
Accounts tab; no "Not in net worth" marker on the Accounts tab; Budget's page error, the transactions error and
Post-like failures have no Retry; the plain "Loading…" on Budget; Save as offered to every reader; Remove unused
tags with no confirm; Reactivate with no confirm; no passkey rename; the passkey ceremony words; each surface's own
negative-figure colour; Merge as a primary button; "This device" as accent text.

Divergences the build added, each with its reason:

- Bank feeds' read-only feed-account row prints the sync-from words and "Not mapped" for every role. The desktop
  shows the sync-from words only inside its editor and "Not mapped" only to a non-owner; the design draws both on
  the row, and the phone has no mapping editor to hold them (D6).
- Upgrade's panels that hold host commands replace each command with the desk-only sentence (D6).

### Defects fixed in the same change

Defects found while surveying the design and while building. Each is fixed on both layouts and each has a test that
was red before the fix; the list says where the test is. They are not choices, so none is an owner-visible entry.

- **Budget's notice outlived its month.** The status line after a fill or a target write was cleared only by the
  next target write, so a fill result for one month sat above another. It now clears on every month step, in
  `useBudgetMonth`, through one `showMonth` that "This month", "Go to {Month}" and the stepper share
  (`BudgetPage.notice.test.tsx`).
- **A session lapse dropped the search string.** The redirect to sign-in carried the path only, so a report's whole
  spec or a Budget month was lost on return. It now carries the path and the search, validated as in "The lapse
  redirect" (`router.lapse.test.tsx`). The design said the address was "still checked" by an existing function; that
  function only accepts the authorize path, and the sign-in page navigated to `next` unchecked, so a new check was
  written, which narrows the redirect and weakens nothing.
- **The consent page cut its card, with Allow out of reach.** The signed-in shell is `h-dvh overflow-hidden` and the page
  had no scroller of its own, so a window shorter than the card cut it. Allow could not be reached by scrolling, on a
  handset upright or on its side and for a full-access or a read-only request: upright, the card sat beside the open
  rail and ran off the right edge; on its side, the card was centred in an overflow-hidden box and the buttons lay
  below the fold. The desktop page now draws the card in a scroller of its own
  and the phone page scrolls in the main pane. On the phone drawing, rendered at 390 by 844 and at 844 by 390, Allow is
  inside the viewport upright, and on its side it comes into view after the pane is scrolled to its end. The red-first
  tests are `ConsentPage.layout.test.tsx` ("draws the card inside a scroller of its own") for the desktop page and
  `ConsentPhone.test.tsx` ("the page scrolls") for the phone. Both layouts are fixed.
- **The consent page cut the redirect host and the client id.** Both were drawn on one line with an ellipsis, so the
  end of a long host, the part that says whose it is, was never shown. Both now wrap anywhere in mono and are never cut,
  on both layouts; an 80-character host is printed whole (`ConsentPage.layout.test.tsx` and `ConsentPhone.test.tsx`,
  "wraps an 80-character host and client id whole"). In a desktop card narrower than 20 rem the first form of this fix
  left the value only what the label left over, down to nothing; the rows now drop the value under its label there
  ("drops a value under its label where the card is narrow"), and the wide card is drawn as before.
- **Edit security saved a multi-asset security's sleeves before they had loaded.** The editor takes a multi-asset
  security's look-through sleeves from a read of their own, and its save replaces the stored sleeves with the
  editor's. Pressed before that read landed, Save sent an empty list over them. Save now waits until the read has
  landed (and stays refused, with the read's failure printed, when it fails), so no request with an empty sleeves
  list is sent from a read that has not happened. A later background read that fails does not take Save back from
  sleeves already taken.
- **The Go to sheet's "Manage ledgers…" did nothing on the hub.** It was a plain link to `/`, and the sheet closes
  only when the path changes, so on the hub the sheet stayed open. It now takes the current-page rule the sheet's
  other entries use and closes the sheet (`GoToSheet.test.tsx` at `/`).
- **A confirmation sheet drew no grab bar.** `ConfirmDialog` in the sheet placement lacked the grab bar that
  [0134](0134-phone-layout-for-bank-registers-the-overview-and-reminders.md) divergence 18 requires of a sheet, so the
  shipped phone confirms had none. It draws one now, for those too (`ConfirmDialog.test.tsx`).
- **Token and code fields let a phone keyboard rewrite them.** The bank-feed setup token, the notification URL, the
  upgrade repository token and the invite username set no capitalisation or autocorrect attribute, and `Input` sets
  none. Each now sets both off, on both layouts (`FeedConnectionsPanel.fieldAttributes.test.tsx`,
  `InvitePage.fieldAttributes.test.tsx` and one test per field).
- **The Layout sentence went stale.** It listed the three screens that had a phone drawing; it now names none
  (`AppearancePanel.test.tsx`, the one deliberate desktop-test edit).
- **The Loan schedule's loan-terms link for a viewer.** The report offered every reader a "loan terms" link that
  opened the account editor, whose save the API refuses to a viewer. A viewer now reads "loan terms" as plain
  words and no editor opens; an owner or editor keeps the link.
- **The Drive return wiped the page's history state.** Coming back from Google to System, Backups, the Google
  Drive card took the `drive` parameter off the address by replacing the history entry with a null state. That
  discarded the router's own state and the marker a sheet or a back link reads, so the page no longer knew how it
  had been reached. The card now replaces the entry with the state it already holds, and only the address changes.
- **A save refused with no code of its own was not told in the security and price editors.** Edit security printed
  only four coded refusals beside their fields, and the price dialog printed a sentence only for a refusal that
  carried a code, so a failure without one (a server error, a security that is gone, the second request of a save
  failing after the first committed) left a dialog that appeared to do nothing. Each editor now prints the
  server's sentence for such a failure, and a refusal a field already shows is not printed twice.
- **The key's lifetime in the mutation cache.** Showing the master key, and a rotation's new key, are the results of
  mutations, and a mutation's result stays in the query client's mutation cache for its garbage time (five
  minutes) once nothing observes it. Hide cleared the panel's own copy but not that one, and the panel's comment
  said the key lived nowhere else. Both mutations are now collected as soon as nothing observes them, and Hide
  also resets the rotation's, so neither key is kept after Hide or after the panel is left. Both layouts draw the
  same hook, so both are fixed.
- **The passphrase's lifetime in the mutation cache.** The revealed backup passphrase is the result of a mutation
  too, held for the same five minutes after nothing observed it, while the Backups hook's comment said it lived in
  no cache and was dropped with the page. The reveal mutation is now collected as soon as nothing observes it, and
  Hide resets it, so the passphrase is not kept after Hide or after the page is left. Both layouts draw the same
  hook, so both are fixed.
- **The invite link's lifetime in the mutation cache.** The one-time invite link's token is the result of the
  create-invite mutation, in System, Users and in a ledger's Settings, Members alike, and the sheet and the dialog
  both say it will not be shown again. Done cleared the page's own copy but not the mutation's, which stayed in the
  query client's mutation cache for its garbage time (five minutes) after Done and after the page was left. Each
  mutation is now collected as soon as nothing observes it, and Done also resets it, so the token is kept nowhere
  once the link is dismissed or the page is left. Both layouts draw the same hooks, so both are fixed
  (`UsersPanel.inviteLifetime.test.tsx`, `MembersPanel.inviteLifetime.test.tsx`).
- **A notification target's URL outlived its add in the client's mutation cache.** The add mutation takes the
  values it sends, so the write-only webhook or ping URL (a credential, stored encrypted and never shown again)
  sat in the mutation's variables, which the client keeps while anything observes the mutation and for five
  minutes after. The add now drops its call once it has gone through, the phone's sheet drops it when it is closed
  after a refused add, and the mutation is collected as soon as nothing observes it. Both layouts draw the same
  hook, so both are fixed. A ledger's notification form (the ledger settings' add, which sends its values as
  mutation variables the same way) is held to the same rule on both layouts, with its own test.
- **The regenerated recovery codes' and the issued token's lifetime in the mutation cache.** The new recovery codes
  and the token an account makes for a connected app are each the result of a mutation, shown once and said not to
  be shown again. Continue and Done cleared the page's own copy but not the mutation's, which stayed in the query
  client's mutation cache for its garbage time (five minutes) after the dialog closed and after the page was left.
  Both mutations are now collected as soon as nothing observes them, and Continue and Done also reset them, so
  neither value is kept once it is dismissed or the page is left. Both layouts draw the same hooks, so both are
  fixed. The two parts are cited separately as **the regenerated recovery codes' lifetime in the mutation cache**
  (the codes, `useRecoveryCodes`) and **the issued token's lifetime in the mutation cache** (the token,
  `useConnectedApps`).
- **The Securities catalog said there were no securities when its read had failed.** The catalog printed its red failure
  sentence and, under it, the empty-catalog wording ("No securities yet." and, for an editor, the hint to add one), as if
  the read had succeeded with nothing in it. A read that fails with nothing loaded now prints the failure sentence and no
  empty wording; a failed refresh of a catalog already on the screen keeps its rows beside the sentence. Both layouts
  draw the same rule, so both are fixed.
- **Add security on a phone drew "Public quote symbol" and "Auto-update prices" as bare 16 px checkboxes.** The two
  checkbox rows of the security form were the one place in the phone's investment editor left at the desktop's size,
  below the 44 px target of ADR-0132, while Edit security on a phone already drew the same rows at 44 px. Add
  security now draws them as Edit security does (the form's touch rows: a 44 px row with a large box and the hint at
  13 px). The desktop dialog is unchanged, and both write the same request.
- **The daily schedule's on/off switch was a bare 16 px checkbox on a phone.** The schedule control's touch form
  sized its time field and notes for touch but kept the desktop's on/off switch: a small box in a label with no
  minimum height, about 16 to 20 px tall, below the 44 px target of ADR-0132. It drew that way on the phone's
  Snapshots, Quotes and Backups sections and on the bank feeds' "Sync automatically" row. The touch form's switch is
  now a 44 px row with the large box and the phone's 16 px text, and the notes under it line up with its text. The
  desktop form is unchanged, and both write the same request.
- **Settings, Activity said nothing ran in the period when its read had failed.** The page printed its red failure
  sentence and, under it, "No activity in this period." with the hint to try a wider period, as if the read had
  succeeded with nothing in it. A read that fails with nothing loaded now prints the failure sentence and no empty
  wording; a failed refresh of a list already on the screen keeps its rows beside the sentence. Both layouts draw the
  same rule, so both are fixed.
- **The windowed Returns table's header row scrolled away with the first rows.** The header cells are `sticky`, and a
  sticky cell sticks to its nearest scroll container, which in a phone report table is the sideways scroller: it
  scrolls across and never down, so the page's own scroller carried the header off after one screen of a long table
  and the column names were lost. The header row is now also drawn as a held copy at the top of the page's scroller
  while the table's own header row is above that top and the table's end is below it. The copy is hidden from
  assistive technology and takes no touch, takes its columns' widths from the table's own header cells, and follows
  the table's sideways scroll with its first cell held at the left. It is phone-only (the desktop table scrolls in a
  box of its own, where the header does hold). The visibility rule and the copy's markup are held by
  `ReturnsPhone.windowed.test.tsx` (3 of 5 cases red with the copy disabled; the visibility rule, the table's end,
  the sideways follow and the column widths were each mutation-proved). That the copy sits at the page's top and
  lines up with the table's columns is a browser measurement taken in the preview, not a CI test. The other report
  tables have the same markup and are not changed: see "Honest limits".
- **The backup passphrase warning ran two words together.** The warning read "a server you've lost" and then, after the
  emphasised word, no space before "can't tell you anything": JSX drops the space that sits at a line break after a
  closing tag. Both the desktop dialog and the phone sheet drew it; both now write the space out
  (`BackupsPanel.test.tsx` "reads the dialog's warning with a space after the emphasised word",
  `BackupsPhone.test.tsx` "Change opens the editor sheet in the desktop's words").
- **A Demo build's failure line squeezed its warning triangle.** The triangle was a shrinkable flex item beside a
  message that wraps, so a long message made it narrower than its box, on the desktop hub and the phone hub alike. It
  is now `flex-none` (`DemoBuildRow.test.tsx` "holds the warning triangle at its size when the failure wraps", both
  layouts).
- **The schedule's on/off box drew the browser's own blue.** `ScheduleControl` set `text-accent` on its native
  checkbox, a text colour a native checkbox ignores, so the box kept the browser's default colour on the desktop and on
  the phone alike. It now sets `accent-accent`, the property that tints a native checkbox and the one the shared
  checkbox uses, in both the desktop form and the touch form (`ScheduleControl.accent.test.tsx`).
- **A schedule's on/off checkbox keeps its box size when its label wraps.** The box was a shrinkable flex item, so a
  label that wrapped onto two lines squeezed it to a fraction of its size, on the desktop and the phone alike. The box
  no longer shrinks, in both forms (`ScheduleControl.touch.test.tsx`, one case for the touch form and one for the
  desktop form).

### Named changes to shipped UI

Changes to screens that existed before this record, each listed so it is not a surprise:

1. [0132](0132-phone-layout-by-device.md) D2 and D7: every remaining route reads the layout (this record).
2. The Layout sentence, on both layouts: "Applies at once, to this browser only. Automatic gives a phone the phone
   layout, and every other device the desktop layout."
3. The phone Overview's "Customise the Overview on the desktop layout." gains the link "Change the layout in System,
   Appearance →".
4. The Go to sheet: "Manage ledgers…" closes the sheet on the hub; an owner or editor sees "Manage folders on the
   desktop layout." with the link under the account sections.
5. `ConfirmDialog` in the sheet placement draws the grab bar, and refuses the browser's Back while its action is in
   flight (an addition to the design).
6. `Input` honours the field-size context (the desktop's size is unchanged; 48 px with 16 px text under the phone
   field scope). The sheet's typed-confirmation field is 48 px.
7. The invite page's signed-in branch prints "Signed in as <username>", on both layouts.
8. The consent page scrolls where the signed-in shell does not, and wraps the redirect host and the client id, on
   both layouts; the phone's Deny and Allow are the stacked footer's two 48 px halves.
9. The lapse redirect keeps the search string.
10. Budget's notice clears on a month step, on both layouts.
11. Edit security's Save waits on the sleeves read, on both layouts.
12. Token, code and URL fields set `autoCapitalize="off"` and `autoCorrect="off"`, on both layouts. The invite
    username field gets the same flags.
13. `PhoneTitleBar` takes an optional ledger; with none it draws no crumb.
14. A loan register's More, Loan schedule, opens the phone report; the phone Overview's "Import from Moneydance"
    checklist link opens the phone message page.
15. The empty register's hint "Import a statement on the desktop layout, or wait for the next sync." is unchanged
    (stated so it is not touched).
16. The Settings route keeps an explicit `tab=general` and the System route an explicit `tab=about`; the two phone-only
    Overview widgets and the phone Notifications viewer link write `tab: 'general'` where they meant General without
    a check; the desktop's tab clicks still write no key for the default tab, so desktop addresses do not change.

Additions this change made beyond the design's list, each recorded above: `ConfirmDialog` refuses Back while its
action is in flight; the sheet's typed field is 48 px; the two-slot `ActionFooter` has `min-w-0`; `RestoreFlow` holds
the layout; the invite username field's attributes; the arrival-check strip's phone target; the Drive return's
history-state fix; the Prices tab's Sort and Filter controls (the owner's decision).

### Owner-visible entries

Entries where what is built differs from a chosen board or a sentence of the approved design. Each can be flipped
by one named line.

- **Rotating the master key draws nothing for a rotation started elsewhere.** The design drew the polling status
  and the re-sealed list read-only for a rotation started on another device. No read path exists for that: the
  in-progress state is local to the browser that started the rotation, and the status read answers the key id, the
  fingerprint and the path. This change adds no API, so the phone draws nothing for it. The owner chose this (the
  other option was an API change in its own PR). To override: add a read endpoint, then draw it.
- **The phone-only Overview widgets and the phone Notifications viewer link to the General section by an explicit
  tab; their desktop twins keep an address with no tab.** The design wrote `tab: 'general'` for the phone widgets
  and for their desktop twins. The twins' tests pin an address with no tab and a desktop reader lands on General
  either way, so only the phone-only components changed. To override: change the three desktop links to
  `tab: 'general'` and edit the tests that pin the bare address.
- **A negative budget target shows the API's own sentence as its hint; a non-number shows none.** The design said
  the desktop's refusal; the desktop has none for either (it keeps the old value silently). The sentence for a
  negative is the API's ("A target cannot be negative. Zero is allowed, and means spending nothing here."); an
  unparseable entry is treated as empty, so Save is off and no hint prints. To override: write a sentence for
  non-numbers, which needs wording from the owner.
- **The hint for a target in a currency with no rate says "for this month", the desktop's words.** The design drew
  "has no rate today"; "today" is wrong for a past month. To override: use "today" as drawn.
- **Editing a tag offers no "No colour" control, as the desktop does not.** The design offered it on both. The
  edit endpoint sets a colour and cannot clear one (a request with no colour leaves it unchanged), so the control
  would do nothing. Create keeps it. To override: change the endpoint to accept a clear, then add the control.
- **Holdings performance plots the desktop's default** (the combined line and the benchmark when nothing is ticked)
  and says that holdings are chosen on the desktop layout; there are no tick controls on the phone. The design and its
  board drew four holdings plotted; the desktop's default is none ticked. To override: draw a chosen set on the phone,
  which also needs a way to choose it.
- **The first-run setup chooser prints its desktop-layout restore sentence without a link**, because the link's target
  needs a signed-in account and a fresh install has none. To override: restore the link (one line).
- **The Structure search and the tag page's search draw the magnifier, as the desktop does.** The design said the
  desktop has none; it does. A known difference from the board. To override: remove the icon.
- **The stacked tab control's 360 px width is proved in the preview, not in CI.** The design asked for one test
  holding both controls at 360 px; jsdom cannot measure width, so a CI test would be a stub that proves nothing
  about real width, and the project keeps measurements out of the functional suite. The class assertions are in CI.
  To override: add the stub test.
- **The phone Prices tab has the desktop's Sort and Filter** (the owner's decision, 2026-12-27). The design left the
  Prices tab with neither. The owner chose to add them (option a) after the build raised it. This is the owner's
  decision, not a divergence. To override: remove the two controls.

### Honest limits

What this change does not do, or does not prove, stated so it is not read as done:

- **No rotation-in-progress readout** on a phone (see above). A rotation started elsewhere is not drawn.
- **The setup chooser has no restore link** on a phone; a person on a fresh install who needs to restore does it
  on a device that draws the desktop layout.
- **The Structure magnifier** differs from the approved board (see above).
- **The Holdings performance default** differs from the board and the phone cannot pick holdings.
- **Report tables other than Returns do not hold their header row on a phone.** Their header cells are sticky inside
  the sideways scroller, which has no height of its own and never scrolls down, so on the phone the header scrolls
  away with the rows; their first column is held. D2 asks for both. Measured in the preview for the Returns table
  before its fix; the others share the markup and are reasoned from it, not measured. A report table is short
  unless its range is long, so the cost is the column names out of sight on a tall table. To override: draw the held
  copy the Returns table draws for each of them.
- **`useWindowedList`.** Windowing is real in the app and is proved in one place with the real library (the windower
  hands the library the rows and the library draws a bounded set); every other test runs on the test setup's
  stand-in, which draws every row, so scrolling, measuring a card that wraps and the fling margin are not proved
  by CI. The Returns table has its own bounded test. Real scrolling is a handset and preview check.
- **`ConfirmDialog` refuses Back while its action is in flight.** For a step-up action that means the browser's
  Back cannot cancel the authenticator's prompt; the person cancels in the system's own sheet. Held by tests with a
  pending request; the prompt on a handset is a device check.
- **Widths.** jsdom cannot lay text out, so every width claim (the stacked tabs at 360 px, a long label in the
  two-slot footer, Budget's Spent at five digits and a decimal point never cut) is class assertions in CI and a
  measurement in the preview.
- **Not run on a handset.** The passkey sheet over each ceremony, the keyboard over the public pages, Copy and
  Download in the installed app, the once-shown screens through a rotation and a fold, the consent POST from the
  installed app, sideways report tables and chart selection by touch, and Back through the section pages are held by
  jsdom and contract tests only; the open-work backlog lists them.
- **No phone Print and no Restore, Download or Drive connect**, by D6; each has its note and link.

### Notes in other records

One-line notes were added to [0060](0060-whole-db-backup-and-admin-role.md) (Backups' Restore and Download stay on the
desktop layout), [0099](0099-budget-as-guideposts-and-hand-rolled-charts.md) (the phone sets one target at a time),
[0106](0106-folders-replace-tabs.md) (folder tools stay on the desktop layout; the Go to sheet says so),
[0117](0117-a-figure-opens-its-transactions.md) (report Print is not offered on a phone; the CSV exports are) and
[0111](0111-structure-is-one-page.md) (Structure is a phone frame over the same hooks).

## Consequences

- A phone device sees the phone layout on every page as soon as this ships, and any browser can choose otherwise in
  System, Appearance, which is itself a phone page. A tablet and a desktop are unchanged. The device rule, the
  preference and the hold are unchanged.
- Every page exists in two drawings over one set of hooks, so a rule changes once. The hooks were extracted with the
  desktop's own suites passing unedited (the one edit is the Layout sentence's assertion). Counted whole-tree rules
  (pending buttons, Escape, outside press, role-gated writes, Overview reads, ledger role, row actions, action
  footers) read the phone files as they read the desktop ones; their entries moved with the writes.
- Contract suites mocked at `fetch` run each write on the desktop drawing and on the phone drawing and hold the
  request bodies equal, over the boundary matrix (`Boundary.Positions`, in the web twin `boundaryTestFixtures`) at
  zero-, two- and three-place currencies plus inexact float sums and large quantities wherever a money figure or a
  quantity is written. Where no money is written (sign-in, tags, snapshots) the suite holds body equality alone.
- A secret shown once is kept in no client cache after it is dismissed or the page is left.
- The router's route tree is guarded: a page route that is not a dispatcher fails a test.
- The desktop's behaviour changes only where a named change or a defect above says so.
- Not run on a handset: see "Honest limits". The checks are added to
  the open-work backlog, which now holds this change's screens with those of 0134.
- the open-work backlog, FU-125 and FU-127 are closed by this change and deleted from the backlog,
  and the screens without a phone design are none.

## Alternatives considered

The unchosen option of each of D1–D6 is listed under its decision above. Boards of options that were drawn and not
chosen are not built and are recorded here only: System as one long page with jump rows, and System with a sideways
strip of chips (D1); Structure with a tap that opens the actions sheet and no kebab (D5); Budget drilling down one
level at a time, Budget read-only, and Budget with everything including the fills (D3, D4); a report table as one
card per row, and as summary cards with a row sheet (D2); the heavy tasks drawn on the phone: folder tools and Bank
feeds set-up, rotating the key, starting an upgrade, connecting the backup drive, the sleeves editor, and Holdings
performance plot ticks (D6).

Rejected calls: a read-only Budget and a Budget with the fills; Print on a phone (no reliable print path); a phone
copy of each public form (a second passkey ceremony); a sideways-scrolling strip for the Structure and security tabs
(the last tab is cut at 360 px and the control stops being the one segmented control the Reminders page uses); a
14 px tab label (moves the failure, does not remove it); counts shown only below a width (two drawings and a count
that comes and goes with the window); a hand-rolled windower for the Returns table (a table cannot hold the list
windower's divs).
