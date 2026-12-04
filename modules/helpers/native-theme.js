/**
 * Native UI theme: the system's windows follow each user's light or dark color scheme. Foundry stamps
 * `themed theme-light` onto every ApplicationV1 window, so this swaps it for the scheme Foundry put on the body
 */

const SCHEMES = ["theme-light", "theme-dark"];

/** The system's own windows, ApplicationV1 and ApplicationV2 alike */
const SYSTEM_WINDOWS = ".window-app.starwarsffg, .window-app.starwarsffg-dialog, .application.starwarsffg";

/**
 * The scheme on the body, which is the user's choice or else the browser's preference. Neither means light
 */
function bodyScheme() {
  return document.body.classList.contains("theme-dark") ? "theme-dark" : "theme-light";
}

/**
 * Give one window the body's scheme
 * @param {HTMLElement} element the window's outer element
 */
function applyScheme(element) {
  if (!element?.matches?.(SYSTEM_WINDOWS)) return;
  const scheme = bodyScheme();
  if (element.classList.contains("themed") && element.classList.contains(scheme)) return;
  element.classList.remove(...SCHEMES);
  element.classList.add("themed", scheme);
}

/**
 * Keep the system's windows on the user's scheme. Every window is appended to the body, and the scheme lives in the
 * body's classes, so one observer catches both new windows and a change of scheme
 */
export function registerNativeTheme() {
  let scheme = bodyScheme();
  const observer = new MutationObserver((mutations) => {
    if (bodyScheme() !== scheme) {
      scheme = bodyScheme();
      document.querySelectorAll(SYSTEM_WINDOWS).forEach(applyScheme);
      return;
    }
    for (const mutation of mutations) mutation.addedNodes.forEach(applyScheme);
  });
  observer.observe(document.body, {attributes: true, attributeFilter: ["class"], childList: true});
}
