// EXTERNAL(Tauri): Tauri's CSP injection adds a nonce to style-src, which per the CSP spec
// disables 'unsafe-inline' and blocks runtime stylesheets like CodeMirror's style-mod unless
// asset CSP rewriting is disabled.
const styleNonce =
  document.querySelector<HTMLStyleElement>("style[nonce]")?.nonce ?? "";

export function cspStyleNonce(): string {
  return styleNonce;
}
