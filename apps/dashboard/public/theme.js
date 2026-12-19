// Applies the saved light or dark theme before the app's first paint, so a dark page never flashes white. Same key
// and rule as src/lib/theme.ts: the saved choice, else the system setting. A file of its own because the CSP allows
// no inline script.
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("rdvia.theme");
  } catch (e) {
    // Storage blocked: follow the system.
  }
  // Anything but "light" or "dark" is ignored, as in theme.ts.
  var dark = saved === "dark" || (saved !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  if (dark) document.documentElement.classList.add("dark");
})();
