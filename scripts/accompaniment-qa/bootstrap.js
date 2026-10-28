import RefreshRuntime from "/@react-refresh";
// /@fs HTML is deliberately served as a plain isolated page, so install the
// standard development preamble before dynamically importing product TSX.
RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
window.__vite_plugin_react_preamble_installed__ = true;
import("./entry.tsx");
