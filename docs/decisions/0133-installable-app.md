# 0133 — Coffer is an installable web app that opens on the last investment register

* Status: Accepted (extends [0132](0132-phone-layout-by-device.md): the app can be installed and opened straight onto the investment register that the phone layout draws)
* Date: 2026-12-24
* Related: [0132](0132-phone-layout-by-device.md) (the phone layout and its viewport), [0090](0090-ledger-management-entry.md) (the rail's last-viewed ledger, which is a different memory), [0106](0106-folders-replace-tabs.md) D7 (per-browser rail preferences), [0110](0110-upgrade-from-the-app.md) (the upgrade panel's reload sentence)

## Context

Coffer is reached from a browser tab. On a phone that means a bookmark, an address bar and a page
that scrolls under the browser's own chrome; reaching an investment register means opening a
browser, finding the address and clicking through to the account. A web app manifest lets the
browser put Coffer on the home screen or in the app list, open it without the address bar, and
draw its own icon and splash screen.

An installed app changes four things the tab did not:

- it needs a start page, because "the address you last typed" is gone;
- the browser's chrome (the status bar) is no longer the person's own browser colour but a strip
  the app is expected to colour;
- there is no reload button and no address bar, so a sentence that tells the reader to reload the
  page names something that is not on the screen;
- the install is offered only where the browser considers the page installable, which excludes some
  of the ways Coffer is reached ([README: Reaching it](../../README.md#reaching-it)).

Coffer is online-only: every screen reads the API, and a signed-out or offline launch has nothing to
show. Nothing here is a new write path or a new API endpoint.

## Decision

### D1 — A manifest at `/manifest.webmanifest`, served as a static file (decided by the owner, 2026-12-24)

`src/Web/public/manifest.webmanifest`, copied to the web root by the build and served anonymously
with the rest of `wwwroot`. Its members, with the reason for each:

- **`id` `/` and `scope` `/`.** The id is fixed, so the install's identity does not move when the
  start page does (a start page that changed would otherwise read as a different app). Coffer's
  address space is one app, so the scope is the whole origin and no in-app link leaves it.
- **`start_url` `/launch`** (D4).
- **`display` `standalone`**, with **no `orientation`**. The phone layout holds in either
  orientation (0132 D1 counts the short side, so a phone held sideways is still a phone), and the
  desktop layout is wide by nature; a lock would take away a rotation for no gain.
- **`name` and `short_name` `Coffer`**, the same on every install and every device. The manifest is
  a static file: it cannot carry an install's own name, and a name that differed between a person's
  installs would make the launcher a place to look up which is which.
- **`background_color` `#f8fafc`**, the splash screen's fill: a light splash on every theme. The
  manifest is a static file and cannot follow the theme chosen later in a browser, so one colour is
  chosen; the light one is Coffer's default theme.
- **`theme_color` `#ffffff`**, the static fallback. The page's own `<meta name="theme-color">` takes
  over once it loads (D3).
- **Icons**: PNG at 192 and 512, each as `any` and as `maskable`, no `monochrome`. A single-colour
  Android icon is not provided; Android draws the `maskable` one.
- **No service worker.** Chrome no longer requires one for the install to be offered, and Coffer has
  nothing to serve offline (see Context). A worker would be a second cache in front of an app whose
  upgrade replaces the whole image, with an upgrade story of its own.

The Content-Security-Policy is unchanged: a same-origin manifest is covered by `default-src 'self'`,
so `manifest-src` is deliberately not set, and a comment next to the policy says so. An API test
holds that `/manifest.webmanifest` and every icon it names are served without signing in, with the
right content type and under the security headers.

### D2 — The icon is the "Ruled chart" (decided by the owner, 2026-12-24)

A rising line over two ruled lines, light strokes on Coffer's teal. The ruled lines read as a
ledger and the line as the portfolio the investment register exists for. A bare chart glyph was
rejected: the chart glyph is already the Securities icon in the rail, and the app's icon should not
be the name of one of its pages.

- `icons/icon-192.png` and `icon-512.png` are the rounded-square drawing; `icon-maskable-192.png` and
  `icon-maskable-512.png` are the same drawing full-bleed and opaque with the strokes centred and inset, because the launcher cuts its
  own shape from it.
- `icons/favicon.svg` (32 px drawing), `favicon-32.png` and `favicon-16.png` are the tab icons. The
  16 px size is drawn on its own grid rather than scaled down from the large one.
- `icons/apple-touch-icon.png` is 180 x 180, opaque and full-bleed. An iPhone adds its own corners
  and fills any transparency with black. It is included so a home-screen shortcut made from iOS
  Safari does not get a screenshot of the page; how the install behaves on an iPhone has not been
  checked (the open-work backlog).

### D3 — The status bar follows the app (decided by the owner, 2026-12-24)

`<meta name="theme-color">` holds the app's own `--color-surface` for the theme and accent in force,
so the bar reads as the top of the page in every theme, and a dark theme does not sit under a
bright strip. Coffer's theme and accent are per browser (`public/theme-init.js` before paint,
`lib/theme.ts` on a change), so the colour is set at runtime: `theme-init.js` sets it before first
paint and `theme.ts` sets it again whenever the theme or the accent is applied.

The CSS cannot be read before it loads, so the colour is a table (`THEME_COLORS`, four themes by
three accents, which comes to seven distinct values), held in both files. `theme.test.ts` fails if
either differs from the generated CSS's `--color-surface` for any theme and accent, the same
duplication guard that holds `theme-init.js` to `theme.ts` for the attribute names. A page without
the meta is left alone. The HTML carries exactly one such meta, `#ffffff`, the light default.

### D4 — A launch opens the last investment register (decided by the owner, 2026-12-24)

The manifest's `start_url` is `/launch`, a client route under the authed layout.

- **The memory.** `localStorage` key `coffer.launchRegister`, JSON `{ledgerId, accountId}`
  (`lib/launchRegister.ts`). It is per browser, like the theme and the rail's width (0106 D7): the
  installed app and a tab are separate contexts, and a server value would arrive after the launch
  has had to choose. It is separate from the rail's last-viewed ledger (0090), which belongs to one
  tab and records a ledger, not a register; this one has to survive a closed app. It is written
  whenever an open investment register is shown, in either layout and on any device, so a visit in a
  browser tab updates it too. A bank register writes nothing, and neither does a closed investment
  register: the register page opens one on purpose, but the launch will not, so remembering it
  would replace a register the launch could have opened with one it always refuses.
- **The decision.** `/launch` reads the memory once and goes to that account's register only if
  the ledger is still in the visible ledger list and the account is in that ledger, is an
  investment account, is one the rail lists (not a system or category row) and is open. That is the
  rail's own rule, so a launch never lands somewhere the person could not have clicked to; the rail
  hides a closed account unless Show inactive is on, and so does the launch.
- **The fallback is `/`**, the ledger list, for no memory, a memory that cannot be used, or a read
  that failed. A memory that cannot be used is left in place, because it may be valid next time.
- **The move replaces the launch entry**, so Back leaves Coffer rather than landing on a launch that
  moves forward again. While it decides the page shows the app's loading line and nothing that
  could be mistaken for a destination.
- **Signed out.** A launch with no session goes through the ordinary sign-in and returns to
  `/launch`, which then decides. Signing out clears the memory (`clearLaunchRegister()` as the first
  step of the sign-out handler's `onSettled`, so it runs when the call fails as well), so the next
  person to sign in on this browser is not sent to the last person's account.
- **Desktop.** The route has nothing layout-specific, and a desktop install opens the same way.

### D5 — Where the install is offered; desktop install allowed (settled by Claude, 2026-12-24, listed for override)

The browser offers the install only on a secure origin, so the HTTPS-domain shape of the README
gets "Install app" in Chrome on Android, and `http://localhost` is installable on the machine it
runs on. A LAN address over plain `http` is not a secure origin and is not offered it.
Nothing is done to hide or add to the browser's own desktop install of Chrome or Edge: the manifest
is valid there, `/launch` works there, and a person who installs it gets a window with no tabs.

### D6 — The reload sentences name Coffer (settled by Claude, 2026-12-24, listed for override)

An installed app has no reload button, so a sentence that told the reader to reload "this page" now
says "Reload Coffer" or "reload Coffer", where the instruction is to the reader and nothing else
changes: the same condition, the same meaning, and the Reload button where one already exists. The
Upgrade panel's "any other Coffer tab" reads "each other Coffer tab or window". The sentences are in
`UpgradePanel`, `SetupPage`, `RestoreBackupCard`, `transactionVersion`, `SecurityDetailPage` and
the landing page's load failure, and one in the API: the folders' lost-race refusal says "reload
Coffer and try again", because the web shows the API's detail as it is. The API's other "Reload it"
and "Reload them" refusals (the version conflicts) mean reload the item and are unchanged. A sentence that offers "Reload theirs" as a choice between two
layouts (the Overview's layout conflict) is not an instruction to reload the page and is unchanged.

## Consequences

- A phone, or a desktop, can install Coffer and open on the register the person uses. A new browser,
  a signed-out browser and a closed account open the ledger list, as before.
- The status bar changes colour with the theme and accent. A new theme or accent has to extend the
  table; `theme.test.ts` fails until it does.
- The launch memory is another per-browser value that does not follow a person between devices, and
  that a signed-in person's sign-out on a shared browser clears. A browser that refuses storage
  always launches on the ledger list.
- The splash screen is light on a dark theme, and the status bar of a launch is the stored theme's
  colour only once the page has loaded: until then it is the manifest's static `#ffffff`.
- **Not proved on a handset or an iPhone.** The manifest, the icons, the serving and the launch
  decision are tested in jsdom and against the API; the install prompt, the launcher icon, the
  splash, the bar's colour, passkey and outside sign-ins inside the installed app, downloads and
  printing, and the Back gesture have not been run on a device
  (the open-work backlog).
- An installed app and a browser tab are separate contexts. A passkey and a session are the
  browser's, and an outside sign-in (Google Drive connect) leaves the app for the browser and has to
  return to it; the install makes none of that new, but it is where it would show.

## Alternatives considered

- **A white or teal status bar on every theme.** Rejected: a white bar sits as a bright strip over a
  dark theme, and a teal one is a third colour that is neither the page's nor the icon's.
- **Starting on the ledger list, on the Overview, or on the rail folded to the last account.**
  Rejected for someone who works in an investment register: each is one or more taps away from it.
  The ledger list (`/`) is still where the first launch, a launch after sign-out and a launch whose
  remembered account is closed or gone land.
- **Starting at `/` and redirecting from there.** Rejected: `/` is also the page a person reaches by
  its own address, and a launch-only behaviour belongs under its own route.
- **Remembering the last register in the rail's per-tab last-viewed ledger (0090).** Rejected: that
  memory is one tab's, holds a ledger, and is not meant to survive a closed app.
- **Storing the memory on the server.** Rejected for the reason in D4: it would arrive after the
  launch has to decide, and the register last used is a fact about one screen.
- **A service worker.** Rejected (D1).
- **A single-colour (`monochrome`) Android icon.** Not provided: it would be a second drawing to
  design and check, and the maskable icon serves the launcher.
- **Hiding the desktop install.** Rejected: nothing in the app depends on it, and the manifest
  cannot be offered to one device class only.
