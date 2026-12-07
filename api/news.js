// GET /api/news?src=fj     FinancialJuice squawk headlines (latest 100)
// GET /api/news?src=cnbc   CNBC Top News + Market Insider + Economy, merged (30 newest each)
// Relays public RSS as JSON and sorts each headline into a level so the News panel can
// show "Major only", "Important" or "All". Vercel's CDN caches each source for 30 seconds,
// so each source gets about two requests a minute no matter how many people have it open.
// Only the brands with news: "fj" in api/_brands.js show these feeds.

const UA = "MT-Economic-Calendar (+https://github.com/mountytechWV)";
const CNBC = id => `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=${id}`;
const SOURCES = {
  fj:   { feeds: ["https://www.financialjuice.com/feed.ashx?xy=rss"], host: /^https:\/\/(www\.)?financialjuice\.com\//i, home: "https://www.financialjuice.com/home", prefix: /^FinancialJuice:\s*/i },
  cnbc: { feeds: [CNBC(100003114), CNBC(20409666), CNBC(20910258)],   host: /^https:\/\/(www\.)?cnbc\.com\//i,           home: "https://www.cnbc.com/markets/",      prefix: null },
};
const warm = {}; // last good copy per source, kept while this function instance stays warm

// ---------- levels ----------
// 3 = major, 2 = important, 1 = normal, 0 = noise. First matching rule wins, top down.
// Headlines are matched without the "FinancialJuice: " prefix.
const NOISE = [
  /\bFJ ?Elite\b/i,                       // paid-tier teasers ("Goldman Sachs on Fed - FJElite")
  /\bimbalance\b/i,                       // MOO / MOC imbalance tables
  /interest rate probabilities/i,         // rate-probability tables
  /\boption expir/i,                      // FX option expiry lists
  /\bcorrelation|vol(atility)? table/i,
];
// "Speaker: quote" headlines (most of the feed). FOMC statement lines are not quotes.
const isQuote = h => /^[^:]{2,50}:\s/.test(h) && !/^(BREAKING|FLASH|FOMC( statement)?)\b/i.test(h);
const US_TOP_DATA = /\b(CPI|PPI|PCE|Non-?Farm|Payrolls|NFP|Unemployment Rate|GDP|Retail Sales|ISM|JOLTS|Jobless Claims|Initial Claims|Average Hourly Earnings|Core Inflation)\b/i;
const MAJOR = [
  h => /^US\b/.test(h) && /\bActual\b/i.test(h) && US_TOP_DATA.test(h),            // US top-tier data prints
  // Fed decisions and statements, but not a speaker's quote ("Fed's Waller: cuts warranted" is Important)
  h => !isQuote(h) && !/\b(odds|bets?|betting|expect\w*|could|may|might|probabilit\w*|pric(e|es|ing))\b/i.test(h) &&
       /\b(FOMC|Fed(eral Reserve)?)\b.*\b(rate decision|statement|minutes|(cuts|raises|hikes|holds|leaves|keeps) (interest )?rates|cuts by|hikes by|raises by)\b|\b(FOMC|Fed) (cuts|hikes|raises|holds)\b/i.test(h),
  h => /\bbreaking\b|\bflash\b|circuit breaker|trading halt|market[- ]wide halt/i.test(h),
  h => /\btariffs?\b|\bsanctions?\b|executive order|government shutdown|debt ceiling|\bdefault(s|ed)?\b/i.test(h),
  h => /\b(missile|airstrikes?|invasion|invades|declares war|nuclear|ceasefire|martial law|assassinat\w*|coup)\b/i.test(h),
  h => /\bresign(s|ed|ation)?\b/i.test(h) && /\b(President|Prime Minister|PM|Chair|Secretary|CEO)\b/.test(h),
];
const IMPORTANT = [
  h => /^US\b/.test(h) && /\bActual\b/i.test(h),                                    // any other US data print
  h => /\bFed('s)?\b|\bFOMC\b/i.test(h),                                              // Fed speakers and Fed news
  h => /\bTrump\b|White House|Treasury Sec|\bBessent\b|\bVance\b/i.test(h),
  h => /\b(ECB|BoE|BOJ|BoJ|BoC|SNB|RBA|RBNZ|PBoC)\b.*\b(rate decision|decision|hikes?|cuts?|holds?)\b/i.test(h),
  h => /\bOPEC\b|\bcrude\b|\boil prices?\b/i.test(h),
  h => /\$(SPY|QQQ|IWM|DIA|NVDA|AAPL|MSFT|AMZN|GOOGL?|META|TSLA|AVGO)\b/.test(h),
];
// Treasury auction results ("US 6-Month Bill High Yield Actual 4.39%") are routine
const AUCTION = /\b(Awarded|Bid-to-Cover|High Yield|Auction)\b/i;
function levelOf(h) {
  if (NOISE.some(r => r.test(h))) return 0;
  if (MAJOR.some(f => f(h))) return 3;
  if (AUCTION.test(h)) return 1;
  if (IMPORTANT.some(f => f(h))) return 2;
  return 1;
}

// ---------- tiny RSS reader (the feed is simple: title, link, guid, pubDate) ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = s => String(s || "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
    if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isNaN(n) ? m : String.fromCodePoint(n); }
    return ENT[e.toLowerCase()] ?? m;
  })
  .replace(/<[^>]+>/g, "")
  .replace(/\s+/g, " ")
  .trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i")); return m ? decode(m[1]) : ""; };

function parse(xml, src = SOURCES.fj) {
  const items = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const body = m[1];
    let title = tag(body, "title");
    if (src.prefix) title = title.replace(src.prefix, "");
    if (!title) continue;
    const ts = Date.parse(tag(body, "pubDate"));
    const link = tag(body, "link");
    items.push({
      id: link || tag(body, "guid") || title,
      title,
      url: src.host.test(link) ? link : src.home,
      ts: isNaN(ts) ? null : ts,
      level: levelOf(title),
    });
  }
  return items;
}

async function load(src) {
  const results = await Promise.allSettled(src.feeds.map(async url => {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`feed returned HTTP ${r.status}`);
    return parse(await r.text(), src);
  }));
  const seen = new Set(), items = [];
  for (const r of results) if (r.status === "fulfilled") for (const i of r.value) if (!seen.has(i.id)) { seen.add(i.id); items.push(i); }
  if (!items.length) throw new Error(results.find(r => r.status === "rejected")?.reason?.message || "feed had no headlines");
  return items.sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 100);
}

module.exports = async (req, res) => {
  const key = SOURCES[String((req.query && req.query.src) || "fj").toLowerCase()] ? String(req.query.src || "fj").toLowerCase() : "fj";
  const w = warm[key];
  try {
    if (!w || Date.now() - w.t > 25e3) warm[key] = { t: Date.now(), items: await load(SOURCES[key]) };
    res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
    res.status(200).json({ src: key, items: warm[key].items, fetched_at: warm[key].t, status: "live", error: null });
  } catch (err) {
    if (w) {
      res.setHeader("Cache-Control", "public, s-maxage=15");
      return res.status(200).json({ src: key, items: w.items, fetched_at: w.t, status: "stale", error: String(err.message || err) });
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ src: key, items: [], fetched_at: null, status: "offline", error: String(err.message || err) });
  }
};

module.exports.levelOf = levelOf; // for local testing
module.exports.parse = parse;
module.exports.SOURCES = SOURCES;
