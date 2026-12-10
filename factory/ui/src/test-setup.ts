// jsdom has no Web Animations API; ui-sdk's tab panels wait on `getAnimations()` when they close.
if (typeof Element !== "undefined" && !Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => [];
}
