// GET /api/inspire  ->  today's passage and prayer (US Eastern date) for the Inspirational tab.
// Only brands with inspire: true answer. The ESV requires a non-commercial site, so leave it
// off any brand that sells, advertises or takes donations.
//
// The passage comes from Crossway's ESV API by reference, using the ESV_API_KEY environment
// variable. Only today's passage is ever cached. Without a key, or if Crossway can't be
// reached, the public domain World English Bible text in api/_inspire.js is used instead.
const { currentBrand } = require("./_brands");
const { DAYS, MOVABLE } = require("./_inspire");

const ESV = "https://api.esv.org/v3/passage/text/";
let warm = null; // today's ESV passage, kept while this function instance stays warm

// ---------- dates (everyone gets the same day: US Eastern) ----------
const etParts = now => Object.fromEntries(new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
}).formatToParts(now).map(p => [p.type, p.value]));

const md = (m, d) => `${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
function easter(y) { // Gregorian (Western) Easter
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1));
}
function movable(y, key) {
  const e = easter(y), f = new Date(e.getTime() - 2 * 864e5);
  const nov1 = new Date(Date.UTC(y, 10, 1)).getUTCDay();
  if (key === md(e.getUTCMonth() + 1, e.getUTCDate())) return "Easter";
  if (key === md(f.getUTCMonth() + 1, f.getUTCDate())) return "Good Friday";
  if (key === md(11, 1 + ((4 - nov1 + 7) % 7) + 21)) return "Thanksgiving";
  return null;
}
function pick(now) {
  const p = etParts(now), key = `${p.month}-${p.day}`;
  const row = MOVABLE[movable(+p.year, key)] || DAYS[key];
  // seconds left in the Eastern day; on the two clock-change days this can be an hour off, so callers cap it
  const left = 86400 - (+p.hour * 3600 + +p.minute * 60 + +p.second);
  return { date: `${p.year}-${key}`, left, ref: row[0], theme: row[1], prayer: row[2], web: row[3] };
}

// ---------- ESV ----------
async function esv(ref, key) {
  const q = new URLSearchParams({
    q: ref, "include-passage-references": "false", "include-verse-numbers": "false", "include-first-verse-numbers": "false",
    "include-footnotes": "false", "include-headings": "false", "include-short-copyright": "false",
    "indent-paragraphs": "0", "indent-poetry": "false",
  });
  const r = await fetch(`${ESV}?${q}`, { headers: { Authorization: `Token ${key}` }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`ESV API returned HTTP ${r.status}`);
  const d = await r.json();
  // spacing only; the words are never changed
  const text = String((d.passages && d.passages[0]) || "").split("\n").map(s => s.trim()).filter(Boolean).join("\n");
  if (!text) throw new Error("ESV API returned no passage");
  return text;
}

module.exports = async (req, res) => {
  if (!currentBrand().inspire) {
    res.setHeader("Cache-Control", "public, s-maxage=3600");
    return res.status(404).json({ error: "not available on this site" });
  }
  const t = pick(new Date()), key = String(process.env.ESV_API_KEY || "").trim();
  let text = t.web, version = "WEB";
  if (key) {
    try {
      if (!warm || warm.date !== t.date) warm = { date: t.date, text: await esv(t.ref, key) };
      text = warm.text; version = "ESV";
    } catch (err) { console.error("inspire:", err.message || err); }
  }
  // ESV: hold for up to an hour, never past midnight. Backup text: try the ESV again in 5 minutes.
  res.setHeader("Cache-Control", `public, max-age=0, s-maxage=${Math.max(1, Math.min(version === "ESV" ? 3600 : 300, t.left))}`);
  res.status(200).json({ date: t.date, ref: t.ref.replace(/^Jude 1:/, "Jude "), theme: t.theme, text, version, prayer: t.prayer });
};

module.exports.pick = pick; // for local testing
