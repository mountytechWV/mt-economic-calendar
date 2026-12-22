// Brand definitions. Each Vercel project picks one with the BRAND environment
// variable (BRAND=le). No BRAND set = "mt". Files starting with "_" in /api are
// not public routes.
//
//   name        app name (browser tab, home-screen app)
//   short       home-screen label (keep it under ~12 characters)
//   mark        letters in the square logo block (used when there's no logo image)
//   logo        optional square logo image under /public, e.g. "/brands/le/logo.png"
//   logoOnAccent  true = the logo is a see-through glyph that sits on the accent-colored block
//   title       header wordmark: [plain word, accent word]
//   sub         small line under the wordmark
//   sharedThemes  true = use the MountyTech theme standard (Denarii Forged / Harbor Light, with a picker in
//               Settings) instead of theme, accent, accentHover, onAccent, vars and chrome
//   theme       "dark" or "light"
//   accent      main brand color; accentHover is a slightly darker/lighter shade
//   onAccent    text color on top of the accent (white for dark accents, black for light ones)
//   vars        optional overrides for any theme color (CSS variables)
//   chrome      optional colored frame {header, ticker, kpi, side} around a light calendar
//   news        News panel: "fj" = tabs for live FinancialJuice and CNBC headlines plus TradingView Top Stories;
//               anything else or missing = TradingView Top Stories only
//   congress    true = add a Congress tab (House and Senate votes) to the News panel; needs the CONGRESS_API_KEY
//               environment variable in that site's Vercel project. Works with or without news: "fj"
//   inspire     true = add an Inspirational tab (daily passage and prayer) beside Markets. Uses the ESV when the
//               ESV_API_KEY environment variable is set, otherwise the World English Bible. Non-commercial sites only
//   community   optional header button {label, url}
//   credit      shown in Settings -> About (developer adds a second line)
//   icons       favicon, i192, i512; optional apple (iPhone, square corners) and maskable (Android, extra margin)
//   defaults    starting settings for new visitors (any key from the app's settings)

const BRANDS = {
  mt: {
    name: "MT Economic Calendar",
    short: "MT Econ",
    mark: "MT",
    logo: "/brands/mt/mark-v2.png",  // copper calendar + clock
    title: ["Econ", "Terminal"],
    sub: "US Macro Calendar",
    sharedThemes: true,              // colors come from public/mt-themes.css; visitors pick in Settings
    background: "#0B0B0C",
    // New artwork gets new file names (-v2), because browsers and phones hold on to old icons.
    icons: {
      favicon: "/brands/mt/favicon-v2.png", apple: "/brands/mt/apple-touch-icon-v2.png",
      i192: "/brands/mt/icon-192-v2.png", i512: "/brands/mt/icon-512-v2.png", maskable: "/brands/mt/maskable-512-v2.png",
    },
    news: "fj",
    congress: true,
    community: null,
    credit: "Built by MountyTech",
    creditUrl: "https://mountytechwv.github.io/apps/",
    defaults: {},
  },

  le: {
    name: "LE Economic Calendar",
    short: "LE Calendar",
    mark: "LE",
    logo: "",                     // drop Elly's square logo at public/brands/le/logo.png and set "/brands/le/logo.png"
    title: ["Econ", "Calendar"],
    sub: "LE Trading Academy",
    theme: "light",
    accent: "#673AB7",            // Elly's purple (letradingacademy.com)
    accentHover: "#5E35B1",
    onAccent: "#FFFFFF",
    background: "#673AB7",
    // colored frame: header, ticker strip, KPI tiles and sidebar (the calendar stays white)
    chrome: { header: "#673AB7", ticker: "#4527A0", kpi: "#5E35B1", side: "#512DA8" },   // deep purple 500/800/600/700
    icons: { favicon: "/brands/le/icon-192.png", i192: "/brands/le/icon-192.png", i512: "/brands/le/icon-512.png" },
    congress: true,               // Top stories + Congress tabs; no FinancialJuice or CNBC on this site
    community: { label: "Join the free Discord", url: "https://discord.gg/letradingacademy" },
    credit: "Brought to you by LE Trading Academy",
    creditUrl: "https://letradingacademy.com/",
    developer: "Developed by MountyTech",
    developerUrl: "https://mountytechwv.github.io/apps/",
    defaults: { widgetDark: false },
  },

  kt: {
    name: "Kingdom Traders Econ Calendar",
    short: "KT Calendar",
    mark: "KT",
    logo: "/brands/kt/mark.png",  // crown + candlestick chart from the Kingdom Traders emblem
    title: ["Kingdom", "Traders"],
    sub: "Economic Calendar",
    theme: "dark",
    accent: "#E0B25C",            // Kingdom Gold
    accentHover: "#F7DA94",       // Bright
    onAccent: "#00051B",          // Deep Navy
    background: "#3A1F6E",
    inspire: true,                // Markets | Inspirational tabs
    // purple frame around a deep-navy calendar
    chrome: { header: "#3A1F6E", ticker: "#2B1A5B", kpi: "#4A2A84", side: "#2B1A5B" },
    vars: {
      // Deep Navy calendar
      "--bg": "#00051B", "--bg2": "#030A26", "--panel": "#06102E", "--panel2": "#0A1638",
      "--line": "#141F45", "--line2": "#1F2C5A", "--line3": "#33407A",
      "--text": "#E8E6F2", "--dim": "#9A9CC0", "--mute": "#5D6290", "--strong": "#FFFFFF",
      "--top1": "#3A1F6E", "--top2": "#3A1F6E", "--bar-bg": "#030A26", "--thead": "#030A26",
      "--rowline": "#111B3E", "--rowhover": "#081233", "--day1": "#1A1450", "--day2": "#06102E",
      "--openbg": "rgba(74,42,132,.28)", "--detbg": "rgba(74,42,132,.22)", "--cyan": "#B79CFF",
      "--chart-bar": "#3B2A78", "--chart-neg": "#5A2A40",
      // frame accents: gold pops, navy fields
      "--ch-pop": "#E0B25C", "--ch-on-pop": "#00051B", "--ch-hi": "#F7DA94",
      "--ch-field": "rgba(0,5,27,.55)", "--ch-field-text": "#F2EFFA", "--ch-field-hi": "#F7DA94",
    },
    icons: { favicon: "/brands/kt/icon-192.png", i192: "/brands/kt/icon-192.png", i512: "/brands/kt/icon-512.png" },
    news: "fj",
    congress: true,
    community: null,
    credit: "Kingdom Traders",
    creditUrl: "",
    developer: "Developed by MountyTech",
    developerUrl: "https://mountytechwv.github.io/apps/",
    defaults: {},
  },
};

function hexToRgb(hex) {
  const h = String(hex).replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map(c => c + c).join("") : h, 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}

function currentBrand() {
  const id = String(process.env.BRAND || "mt").toLowerCase().trim();
  const b = BRANDS[id] || BRANDS.mt;
  return { id: BRANDS[id] ? id : "mt", ...b, ...(b.accent ? { accentRgb: hexToRgb(b.accent) } : {}) };
}

module.exports = { BRANDS, currentBrand };
