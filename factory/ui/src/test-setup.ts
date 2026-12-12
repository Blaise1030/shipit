// jsdom has no Web Animations API; ui-sdk's tab panels wait on `getAnimations()` when they close.
if (typeof Element !== "undefined" && !Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => [];
}

// jsdom has no matchMedia; the shadcn sidebar's useIsMobile asks it. Desktop width: no match.
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

// jsdom hides a `popover` element that isn't `:popover-open` (it has no Popover API), so ui-sdk's open dialogs and menus
// would count as inaccessible to Testing Library. The components mark an open one with `data-open`; show those.
if (typeof document !== "undefined") {
  const style = document.createElement("style");
  style.textContent = "[popover][data-open] { display: block; }";
  document.head.appendChild(style);
}

// jsdom has no scrollIntoView; ui-sdk's menus scroll the highlighted item into view.
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}
