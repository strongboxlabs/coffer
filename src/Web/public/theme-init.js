// Pre-paint theme application. Deliberately duplicated from src/lib/theme.ts: this has to
// run before the first paint, and a module import cannot — without it every load flashes
// the light theme before React mounts. theme.test.ts fails if the two ever disagree.
//
// A file of its own, loaded by a plain blocking <script src> in <head>, rather than an
// inline script (FU-091): the Content-Security-Policy allows scripts from this origin only,
// and an inline one would be refused, flashing the light theme on every load.
(function () {
  var fallback = 'light';
  var accentFallback = 'teal';
  var densityFallback = 'regular';
  try {
    var t = localStorage.getItem('coffer.theme');
    var ok = t === 'light' || t === 'light-hc' || t === 'dark' || t === 'dark-hc';
    document.documentElement.setAttribute('data-theme', ok ? t : fallback);
    var a = localStorage.getItem('coffer.accent');
    var aok = a === 'teal' || a === 'indigo' || a === 'rust';
    document.documentElement.setAttribute('data-accent', aok ? a : accentFallback);
    var d = localStorage.getItem('coffer.density');
    var dok = d === 'compressed' || d === 'regular' || d === 'relaxed';
    document.documentElement.setAttribute('data-density', dok ? d : densityFallback);
  } catch (e) {
    // Blocked storage (private window, embedded webview) throws on read.
    document.documentElement.setAttribute('data-theme', fallback);
    document.documentElement.setAttribute('data-accent', accentFallback);
    document.documentElement.setAttribute('data-density', densityFallback);
  }

  // The colour of the browser's own chrome (the installed app's status bar): the app's
  // --color-surface for the theme and accent just stamped, a copy of THEME_COLORS in
  // src/lib/theme.ts. The CSS is not loaded yet, so the values have to be here;
  // theme.test.ts holds both tables to the generated CSS. The meta is above this script
  // in index.html and carries the light default, so a page without it is left alone.
  try {
    var colors = {
      'light': { teal: '#ffffff', indigo: '#ffffff', rust: '#ffffff' },
      'light-hc': { teal: '#ffffff', indigo: '#ffffff', rust: '#ffffff' },
      'dark': { teal: '#1e293b', indigo: '#35212f', rust: '#272b16' },
      'dark-hc': { teal: '#0f172a', indigo: '#23101e', rust: '#161a04' }
    };
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      var root = document.documentElement;
      meta.setAttribute(
        'content',
        colors[root.getAttribute('data-theme')][root.getAttribute('data-accent')]
      );
    }
  } catch (e) {
    // The meta keeps its static light default.
  }

  // The sidebar's remembered width (FU-051), a copy of readStoredWidth + clampWidth in
  // src/lib/sidebarRail.ts; sidebarRail.test.ts holds the two together. Nothing stored
  // sets nothing, and the rail keeps its 224px token.
  try {
    var w = parseInt(localStorage.getItem('coffer.sidebar.width'), 10);
    if (isFinite(w)) {
      var maxW = Math.max(200, Math.min(480, Math.floor(window.innerWidth * 0.4)));
      w = Math.min(maxW, Math.max(200, Math.round(w)));
      document.documentElement.style.setProperty('--coffer-sidebar-width', w + 'px');
    }
  } catch (e) {
    // As above: the rail just opens at its default width.
  }
})();
