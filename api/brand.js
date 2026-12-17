// GET /api/brand  ->  a tiny script, loaded in <head>, that applies this site's
// brand (colors, theme, names, icons) before the page draws.
const { currentBrand } = require("./_brands");

module.exports = (req, res) => {
  const b = currentBrand();
  const js = `(function(){
  var B = window.BRAND = ${JSON.stringify(b)};
  var d = document.documentElement, st = d.style;
  if (!B.sharedThemes){
    // this site has its own colors: drop the MountyTech themes that index.html loads by default
    d.removeAttribute("data-mt");
    var t = document.getElementById("mtThemes"); if (t) t.remove();
    delete window.MTTheme;
    d.setAttribute("data-theme", B.theme);
    st.setProperty("--amber", B.accent);
    st.setProperty("--amber-hover", B.accentHover);
    st.setProperty("--on-accent", B.onAccent);
    st.setProperty("--accent-rgb", B.accentRgb);
    if (B.chrome){
      d.setAttribute("data-chrome", "accent");
      st.setProperty("--ch-header", B.chrome.header);
      st.setProperty("--ch-ticker", B.chrome.ticker);
      st.setProperty("--ch-kpi", B.chrome.kpi);
      st.setProperty("--ch-side", B.chrome.side);
    }
    if (B.vars) Object.keys(B.vars).forEach(function(k){ st.setProperty(k, B.vars[k]); });
  }
  document.title = B.name;
  function link(rel, href){ var l = document.querySelector('link[rel="' + rel + '"]'); if (!l){ l = document.createElement("link"); l.rel = rel; document.head.appendChild(l); } l.href = href; }
  function meta(name, val){ var m = document.querySelector('meta[name="' + name + '"]'); if (!m){ m = document.createElement("meta"); m.name = name; document.head.appendChild(m); } m.content = val; }
  link("icon", B.icons.favicon); link("apple-touch-icon", B.icons.apple || B.icons.i192);
  if (!B.sharedThemes) meta("theme-color", B.background);
  meta("apple-mobile-web-app-title", B.short);
  if (B.theme === "light" && !B.chrome) meta("apple-mobile-web-app-status-bar-style", "default");
})();`;
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
  res.status(200).send(js);
};
