// Shared by the home and invite pages.
// Asks our server whether Flexin is on the App Store yet. Until it is, buttons say so instead of opening a dead page.
window.flexinStore = fetch("/api/app-store").then(function (r) { return r.json(); }).catch(function () { return { live: false, url: null }; });

window.flexinCopy = function (text) {
  function old() {
    var ta = document.createElement("textarea"), ok = false;
    ta.value = text; ta.readOnly = true; ta.style.cssText = "position:fixed;top:0;opacity:0;font-size:16px";
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    try { ok = document.execCommand("copy"); } catch (e) {}
    ta.remove(); return ok;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { return true; }, old);
  return Promise.resolve(old());
};
