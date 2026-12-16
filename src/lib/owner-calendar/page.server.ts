// Esta página não carrega o roteador, telemetria, sessão interna ou shell do Admin.
export function portalPage() {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const html = `<!doctype html><html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Portal do proprietário · Stayo</title>
<script nonce="${nonce}">
(() => {
  let value = location.hash.slice(1);
  history.replaceState(null, "", "/portal/proprietario");
  Object.defineProperty(window, "takeOwnerLink", {configurable:true, value:() => {
    const key = value;
    value = "";
    delete window.takeOwnerLink;
    return key;
  }});
})();
</script>
<link rel="stylesheet" href="/owner-assets/portal.css">
<script type="module" src="/owner-assets/portal.js"></script>
</head><body><div id="owner"><p>Preparando o portal…</p></div>
<noscript>Ative o JavaScript para consultar seus imóveis.</noscript></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": `default-src 'none'; script-src 'self' 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`,
    },
  });
}
