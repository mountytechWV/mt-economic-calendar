// GET /api/congress                    House + Senate roll call votes, plus what may reach the floor this week
// GET /api/congress?bill=119-s-4784    one bill: title, summary, latest action (loaded when a row is opened)
//
// Sources (all official and public):
//   House results   Congress.gov API (beta house-vote endpoints), needs CONGRESS_API_KEY
//   Senate results  Senate.gov roll call list XML, no key
//   House schedule  docs.house.gov "Bills to be Considered on the House Floor" weekly XML, no key
//   Senate schedule Senate.gov floor schedule XML: only says when the Senate meets, not what it will vote on
//   Bill details    Congress.gov API, summaries written by the Congressional Research Service
//
// CONGRESS_API_KEY is a Vercel environment variable and never reaches the browser. Without it the
// Senate votes and House schedule still work. Vercel's CDN caches the list for 5 minutes.
// Only the brands with congress: true in api/_brands.js show the tab.

const UA = "MT-Economic-Calendar (+https://github.com/mountytechWV)";
const API = "https://api.congress.gov/v3/";
const HOUSE_MAX = 40, SENATE_MAX = 80;
const warm = { house: null, senate: null, floor: null, convene: null }; // last good copy per source
const rollCache = new Map();  // finished House votes don't change
const billCache = new Map();  // "119-s-4784" -> {t, bill}

// ---------- helpers ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unent = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] === "#") {
    const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  }
  return ENT[e.toLowerCase()] ?? m;
});
const text = s => unent(String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const raw = (xml, name) => { const m = String(xml).match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i")); return m ? m[1] : ""; };
const tag = (xml, name) => text(raw(xml, name));

async function getText(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
// stray spaces, line breaks or quotes from pasting would make the key fail
const apiKey = () => (process.env.CONGRESS_API_KEY || "").trim().replace(/^["']+|["']+$/g, "").trim();
// fixed wording only, so nothing about the key itself can reach the page
const KEY_ERRORS = {
  API_KEY_UNVERIFIED: "API key not verified, check your email for the link", API_KEY_INVALID: "API key not recognized",
  API_KEY_MISSING: "API key missing", API_KEY_DISABLED: "API key disabled", API_KEY_UNAUTHORIZED: "API key not allowed", OVER_RATE_LIMIT: "hourly limit reached",
};
function whyFailed(status, body) {
  const code = (String(body).match(/API_KEY_[A-Z]+|OVER_RATE_LIMIT/) || [])[0];
  return KEY_ERRORS[code] || `Congress.gov error ${status}`;
}
const reasonOf = e => e && e.reason ? e.reason : e && /timeout|abort/i.test(e.name) ? "Congress.gov timed out" : "couldn't reach Congress.gov";
async function getApi(path) {
  const r = await fetch(`${API}${path}${path.includes("?") ? "&" : "?"}format=json`, {
    headers: { "User-Agent": UA, "X-Api-Key": apiKey() }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    const reason = whyFailed(r.status, await r.text().catch(() => ""));
    console.warn("Congress.gov:", r.status, reason);   // shows in Vercel's logs
    throw Object.assign(new Error(reason), { reason });
  }
  return r.json();
}
// run fn over list, a few at a time; failures come back as null
async function pool(list, size, fn) {
  const out = new Array(list.length).fill(null); let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => {
    while (i < list.length) { const n = i++; try { out[n] = await fn(list[n]); } catch (_) {} }
  }));
  return out;
}

// today's date in Washington, as {y, m, d, iso}
function washington(now = new Date()) {
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d, iso };
}
// 2026 -> 119th Congress, 2nd session. A new Congress starts every odd year.
const sessionOf = y => ({ congress: Math.floor((y - 1789) / 2) + 1, session: y % 2 ? 1 : 2, year: y });
// In January the new session has few or no votes yet, so keep last year's too.
const sessionsNow = w => w.m === 1 ? [sessionOf(w.y), sessionOf(w.y - 1)] : [sessionOf(w.y)];

// ---------- bills ----------
const TYPES = {
  hr: ["H.R.", "house-bill"], hres: ["H.Res.", "house-resolution"], hjres: ["H.J.Res.", "house-joint-resolution"], hconres: ["H.Con.Res.", "house-concurrent-resolution"],
  s: ["S.", "senate-bill"], sres: ["S.Res.", "senate-resolution"], sjres: ["S.J.Res.", "senate-joint-resolution"], sconres: ["S.Con.Res.", "senate-concurrent-resolution"],
};
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
function bill(congress, type, number) {
  type = String(type || "").toLowerCase(); number = parseInt(number, 10);
  if (!TYPES[type] || !number) return null;
  return { id: `${congress}-${type}-${number}`, label: `${TYPES[type][0]} ${number}`, url: `https://www.congress.gov/bill/${ordinal(congress)}-congress/${TYPES[type][1]}/${number}` };
}
// finds the first bill number in text: "S. 4784", "H.R. 8770", "S.J.Res. 60", "Senate Amendment to H.R. 8770"
function findBill(str, congress) {
  const m = String(str || "").match(/(?:^|[^A-Za-z.])(H\.?\s?R\.?|H\.?\s?Res\.?|H\.?\s?J\.?\s?Res\.?|H\.?\s?Con\.?\s?Res\.?|S\.?|S\.?\s?Res\.?|S\.?\s?J\.?\s?Res\.?|S\.?\s?Con\.?\s?Res\.?)\s?(\d{1,5})\b/i);
  return m ? bill(congress, m[1].replace(/[.\s]/g, ""), m[2]) : null;
}

async function billInfo(id, maxAge = 6 * 3600e3) {
  const hit = billCache.get(id);
  if (hit && Date.now() - hit.t < maxAge) return hit.bill;
  const [c, t, n] = id.split("-");
  const b = (await getApi(`bill/${c}/${t}/${n}`)).bill || {};
  const out = { title: text(b.title), policy: text(b.policyArea && b.policyArea.name),
    acted: (b.latestAction && b.latestAction.actionDate) || "", action: text(b.latestAction && b.latestAction.text) };
  if (billCache.size > 500) billCache.clear();
  billCache.set(id, { t: Date.now(), bill: out });
  return out;
}

// ---------- which votes matter to markets ----------
const MARKET = [
  /appropriations?\b|continuing resolution|government funding|shutdown|\bbudget\b|reconciliation/i,
  /debt (limit|ceiling)|public debt/i,
  /\btax(es|ation|payers?)?\b|internal revenue/i,
  /\btariffs?\b|\btrade (agreement|act|promotion|enforcement|deficit|representative)\b|\b(import|export) (duties|controls?)\b|international emergency economic powers/i,
  /\bcrypto|digital assets?\b|digital commodit|stablecoin|blockchain|central bank digital/i,
  /\bbank(s|ing)?\b|securities (act|and exchange|law|market)|capital markets|commodity (exchange|futures)|federal reserve|\bcredit (card|union)|\bmortgages?\b|\binvestors?\b/i,
  /national defense authorization|department of defense/i,
  /semiconductor|\bchips\b|artificial intelligence|critical minerals|rare earth/i,
  /\boil\b|natural gas|petroleum|\bLNG\b|\bpipelines?\b|nuclear (energy|power)|clean electricity|energy (production|permitting|credits?)/i,
  /\bsanctions?\b|war powers|hostilities/i,
  /drug pric|prescription drug|\bmedicare\b|\bmedicaid\b|affordable care/i,
  /minimum wage|social security|student loan/i,
];
const MARKET_POLICY = new Set(["Economics and Public Finance", "Finance and Financial Sector", "Taxation", "Foreign Trade and International Finance"]);
const MARKET_JOBS = /federal reserve|(secretary|department) of the treasury|securities and exchange|commodity futures|trade representative|council of economic/i;
const moves = (str, policy) => MARKET.some(r => r.test(str)) || MARKET_POLICY.has(policy);

// ---------- what the vote was on, in plain English ----------
// returns [kind, short label, explanation]. First match wins. ok = the motion carried.
function explain(question, chamber, ok, isNom) {
  const q = question || "";
  const has = r => r.test(q);
  if (isNom) return has(/cloture/i)
    ? ["nom", "End debate on nominee", ok ? "Procedural. Debate is limited, and the vote to confirm comes next." : "Procedural. Debate was not cut off, so there is no confirmation vote yet."]
    : has(/nomination|confirm/i)
      ? ["nom", "Confirmation", ok ? "The Senate confirmed the nominee." : "The Senate did not confirm the nominee."]
      : ["nom", "Nomination step", "A procedural step on a nomination."];
  if (has(/cloture/i)) return ["proc", has(/proceed/i) ? "Vote to open debate" : "Vote to end debate",
    ok ? "Procedural, not final passage. It got the 60 votes normally needed to move forward."
       : "Procedural, not final passage. It fell short of the 60 votes normally needed. The bill is stalled, not dead, and leaders can try again."];
  if (has(/veto/i)) return ["final", "Veto override", ok ? `The ${chamber} voted to override the veto. Both chambers need two-thirds.` : "The override fell short of the two-thirds needed, so the veto stands."];
  if (has(/recommit/i)) return ["proc", "Motion to send back", ok ? "The bill was sent back to committee." : "An attempt to send the bill back to committee. It failed, so the bill kept moving."];
  if (has(/previous question/i)) return ["proc", "End debate", "Procedural. Decides whether to stop debate and move to the next vote."];
  if (has(/amendment(?!.*\b(concur|agree to the senate|agree to the house)\b)/i) && !has(/\bconcur\b|as amended|suspend/i)) return ["amend", "Amendment", ok ? "The change to the bill was adopted. This was not a vote on the bill itself." : "The proposed change was rejected. This was not a vote on the bill itself."];
  if (has(/suspend the rules/i)) return ["final", "Fast-track passage", ok ? "Passed under a fast-track process that needs two-thirds support." : "Fell short of the two-thirds that fast-track needs. It can come back for a regular majority vote."];
  if (has(/\bconcur\b/i)) return ["final", "Agree to other chamber's changes", ok ? `The ${chamber} accepted the other chamber's version.` : `The ${chamber} did not accept the other chamber's version.`];
  if (has(/conference report/i)) return ["final", "Final compromise bill", ok ? `The ${chamber} approved the compromise version.` : `The ${chamber} rejected the compromise version.`];
  if (has(/discharge/i)) return ["proc", "Pull from committee", ok ? "The measure was pulled out of committee so it can get a floor vote." : "The measure stays in committee."];
  if (has(/proceed/i)) return ["proc", "Vote to take it up", ok ? "Procedural. The measure can now be debated." : "Procedural. The measure was not taken up."];
  if (has(/\btable\b/i)) return ["proc", "Motion to set aside", ok ? "The proposal was set aside, which usually ends it." : "The attempt to set the proposal aside failed, so it stays alive."];
  if (has(/passage|on the bill/i)) return ["final", "Final passage", ok ? `Passed the ${chamber}.` : `Did not pass the ${chamber}.`];
  if (has(/resolution/i)) return ["final", "Resolution", ok ? `The ${chamber} adopted the resolution.` : `The ${chamber} did not adopt the resolution.`];
  return ["proc", "Procedural vote", "A procedural floor vote, not a vote on final passage."];
}
const carried = r => !/reject|fail|\bnot\b|veto sustained/i.test(r || "");

// votes on the other chamber's version: the official summary often still describes the original bill
const AMENDED = /\bconcur\b|\b(senate|house) amendments?\b/i;
function finish(v) {
  const isNom = v.nominee === true;
  // the Senate sometimes lists only "On the Motion"; the title says which motion
  const q = /^On the Motion$/i.test(v.question || "") && v.detail ? v.detail.split(";")[0] : v.question;
  const [kind, step, why] = explain(q, v.chamber, v.ok, isNom);
  const words = `${v.title} ${v.detail || ""}`;
  // A House "rule" only sets up debate on another bill, so it isn't shown as a market mover itself.
  const setup = /^H\.Res\./.test(v.bill ? v.bill.label : "") && /providing for (the )?(further )?consideration/i.test(words);
  const market = isNom ? kind === "nom" && step === "Confirmation" && MARKET_JOBS.test(words)
    : !setup && kind !== "amend" && !(v.chamber === "House" && kind === "proc") && moves(words, v.policy);
  const { detail, policy, nominee, ...keep } = v;
  return { ...keep, kind: setup ? "proc" : kind, step: setup ? "Sets up debate" : step, why: setup ? "Sets the terms for debating other bills. It does not pass them." : why, market,
    ...(AMENDED.test(q || "") ? { changed: true } : {}) };
}

// ---------- Senate results ----------
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// "Motion to Proceed to S.Con.Res. 40; A concurrent resolution setting forth..." -> "Setting forth..."
// (used until Congress.gov supplies the bill's short name)
function plainTitle(t) {
  const m = String(t || "").match(/;\s*(?:An?|The)\s+(?:original\s+)?(?:bill|(?:joint |concurrent )?resolution)\s+(?:to\s+)?(.{8,})$/i);
  return m ? m[1][0].toUpperCase() + m[1].slice(1) : "";
}
function parseSenate(xml, ses) {
  const congress = +tag(xml, "congress") || ses.congress, session = +tag(xml, "session") || ses.session;
  let year = +tag(xml, "congress_year") || ses.year, last = -1;
  const list = [...xml.matchAll(/<vote>([\s\S]*?)<\/vote>/gi)].map(m => m[1])
    .map(x => ({ x, no: parseInt(tag(x, "vote_number"), 10) })).filter(v => v.no).sort((a, b) => a.no - b.no);
  const out = [];
  for (const { x, no } of list) {
    // dates are "20-Dec" with no year; a session can run past New Year's
    const dm = tag(x, "vote_date").match(/^(\d{1,2})-([A-Za-z]{3})/);
    const mon = dm ? MON.indexOf(dm[2].toLowerCase()) : -1;
    if (mon >= 0) { if (last - mon > 6) year++; last = mon; }
    const date = mon >= 0 ? `${year}-${String(mon + 1).padStart(2, "0")}-${dm[1].padStart(2, "0")}` : null;
    const bloc = raw(x, "en_bloc"), rest = x.replace(/<en_bloc>[\s\S]*?<\/en_bloc>/i, "");
    const src = bloc ? raw(bloc, "matter") : rest;
    const issue = tag(src, "issue"), measure = tag(src, "measure"), result = tag(rest, "result") || tag(src, "result");
    const question = text(raw(src, "question").replace(/<measure>[\s\S]*?<\/measure>/i, ""));
    const title = tag(rest, "title");
    const nominee = /^PN/i.test(issue) || /nomination/i.test(question);
    const b = nominee ? null : findBill(issue, congress) || findBill(measure, congress) || findBill(title, congress);
    const n5 = String(no).padStart(5, "0");
    out.push({
      id: `s${congress}-${session}-${no}`, chamber: "Senate", date, ts: null, no, bill: b, nominee, title: bloc && nominee ? "Group of nominations" : (b && plainTitle(title)) || title || question, detail: title,
      question, result, ok: carried(result),
      yeas: parseInt(tag(rest, "yeas"), 10) || 0, nays: parseInt(tag(rest, "nays"), 10) || 0,
      roll: `https://www.senate.gov/legislative/LIS/roll_call_votes/vote${congress}${session}/vote_${congress}_${session}_${n5}.htm`,
    });
  }
  return out;
}
async function loadSenate(w) {
  const got = await Promise.allSettled(sessionsNow(w).map(async s =>
    parseSenate(await getText(`https://www.senate.gov/legislative/LIS/roll_call_lists/vote_menu_${s.congress}_${s.session}.xml`), s)));
  const list = got.flatMap(g => g.status === "fulfilled" ? g.value : []);
  if (!list.length) throw new Error("Senate vote list unavailable");
  list.sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.no - a.no);
  return list.slice(0, SENATE_MAX);
}

// ---------- House results ----------
async function loadHouse(w) {
  const got = await Promise.allSettled(sessionsNow(w).map(async s => {
    // the list's order isn't documented, so read every page and sort here
    const path = `house-vote/${s.congress}/${s.session}?limit=250`;
    const first = await getApi(path);
    let rows = first.houseRollCallVotes || [];
    const count = Math.min((first.pagination && first.pagination.count) || rows.length, 2000);
    const more = []; for (let o = 250; o < count; o += 250) more.push(o);
    for (const d of await Promise.all(more.map(o => getApi(`${path}&offset=${o}`)))) rows = rows.concat(d.houseRollCallVotes || []);
    return rows;
  }));
  const rows = got.flatMap(g => g.status === "fulfilled" ? g.value : []);
  if (!rows.length) throw got.find(g => g.status === "rejected")?.reason || new Error("No House votes returned");
  rows.sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate) || b.rollCallNumber - a.rollCallNumber);
  const top = rows.slice(0, HOUSE_MAX);
  const full = await pool(top, 8, async r => {
    const key = `${r.congress}/${r.sessionNumber}/${r.rollCallNumber}`, stamp = r.updateDate || "";
    const hit = rollCache.get(key);
    if (hit && hit.stamp === stamp) return hit.d;
    const d = (await getApi(`house-vote/${key}`)).houseRollCallVote;
    if (d) { if (rollCache.size > 500) rollCache.clear(); rollCache.set(key, { stamp, d }); }
    return d;
  });
  return top.map((r, i) => {
    const d = full[i] || {}, p = d.votePartyTotal || [];
    const sum = k => p.reduce((n, x) => n + (+x[k] || 0), 0);
    const b = bill(r.congress, r.legislationType, r.legislationNumber);
    const year = String(r.startDate).slice(0, 4);
    return {
      id: `h${r.congress}-${r.sessionNumber}-${r.rollCallNumber}`, chamber: "House", date: String(r.startDate).slice(0, 10), ts: Date.parse(r.startDate) || null, no: r.rollCallNumber,
      bill: b, title: b ? b.label : text(d.voteQuestion) || "House vote", question: text(d.voteQuestion) || (r.amendmentNumber ? "On Agreeing to the Amendment" : ""), result: text(r.result), ok: carried(r.result),
      yeas: p.length ? sum("yeaTotal") : null, nays: p.length ? sum("nayTotal") : null,
      roll: `https://clerk.house.gov/Votes/${year}${r.rollCallNumber}`,
    };
  });
}

// ---------- what's coming up ----------
function parseFloor(xml) {
  const root = (xml.match(/<floorschedule\b[^>]*>/i) || [""])[0];
  const attr = n => (root.match(new RegExp(`\\b${n}="([^"]*)"`, "i")) || [])[1] || "";
  const congress = +attr("congress-num"), week = attr("week-date").slice(0, 10), items = [], seen = new Set();
  for (const m of xml.matchAll(/<floor-item(\s[^>]*)?>([\s\S]*?)<\/floor-item>/gi)) {
    if (/\bremove-date="[^"]+"/i.test(m[1] || "")) continue;
    const body = m[2].replace(/<floor-subitems>[\s\S]*?<\/floor-subitems>/gi, "");
    const num = tag(body, "legis-num"), title = tag(body, "floor-text").replace(/^[\s"“]+|[\s"”]+$/g, "");
    const b = findBill(num, congress), id = "u" + (b ? b.id : num + title);
    if (!title || seen.has(id)) continue; seen.add(id);
    const setup = /providing for (the )?(further )?consideration/i.test(title);
    items.push({ id, chamber: "House", bill: b, title, market: !setup && moves(title) });
  }
  return { week, items };
}
// The House passes many bills by voice, which leaves no roll call. The bill's own history shows it.
// Returns null unless the record says it passed; a recorded vote is left to the roll call feed.
const RECORDED = /roll no|yeas and nays:|recorded vote:/i;
function voicePass(actions, week) {
  const recent = actions.filter(a => String(a.actionDate) >= week).map(a => ({ date: a.actionDate, text: text(a.text) }));
  const pass = recent.filter(a => /^passed\/agreed to in house/i.test(a.text)
    || (/suspend the rules/i.test(a.text) && /agreed to (by voice vote|without objection)/i.test(a.text)));
  if (pass.some(a => RECORDED.test(a.text))) return null;
  const hit = pass[0];
  return hit ? { date: hit.date, how: /voice vote/i.test(pass.map(a => a.text).join(" ")) ? "voice vote" : "no recorded vote", fast: pass.some(a => /suspend the rules/i.test(a.text)), changed: pass.some(a => AMENDED.test(a.text)) } : null;
}
async function checkUpcoming(items, week) {
  const infos = await pool(items, 8, i => i.bill ? billInfo(i.bill.id, 10 * 60e3) : null);
  const passed = await pool(items, 8, async i => {
    const info = infos[items.indexOf(i)];
    if (!info || info.acted < week) return null;   // nothing has happened to it this week
    const [c, t, num] = i.bill.id.split("-");
    return voicePass((await getApi(`bill/${c}/${t}/${num}/actions?limit=100`)).actions || [], week);
  });
  const up = [], votes = [];
  items.forEach((i, n) => {
    const info = infos[n], p = passed[n], setup = /providing for (the )?(further )?consideration/i.test(i.title);
    const market = i.market || (!setup && !!info && moves(info.title, info.policy));
    if (!p) return up.push({ ...i, market });
    votes.push({ id: "v" + i.bill.id, chamber: "House", date: p.date, ts: null, no: 0, bill: i.bill, title: (info && info.title) || i.title, question: "", result: "Passed", ok: true,
      yeas: null, nays: null, how: p.how, ...(p.changed ? { changed: true } : {}), roll: null, kind: "final", step: p.fast ? "Fast-track passage" : "Passage", why: "Passed the House without a roll call, so there is no count of who voted which way.", market });
  });
  return { up, votes };
}
async function loadFloor(w) {
  // the page links to the current week's file; if that fails, use this week's Monday
  let path = null;
  try { path = ((await getText("https://docs.house.gov/floor/Default.aspx")).match(/billsthisweek\/(\d{8})\/\1\.xml/i) || [])[0]; } catch (_) {}
  if (!path) {
    const d = new Date(Date.UTC(w.y, w.m - 1, w.d)); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const s = d.toISOString().slice(0, 10).replace(/-/g, ""); path = `billsthisweek/${s}/${s}.xml`;
  }
  return parseFloor(await getText(`https://docs.house.gov/${path}`));
}
function parseConvene(xml, now = Date.now()) {
  const days = [...xml.matchAll(/<SessionDay\b[^>]*>([\s\S]*?)<\/SessionDay>/gi)].map(m => m[1]);
  let best = null;
  for (const d of days) {
    const next = Date.parse(tag(d, "NextConveneDate"));
    if (next > now && (!best || next > best.next)) best = { next, proforma: /^(y|true)/i.test(tag(d, "IsNextConveneProforma")) };
  }
  return best || { next: null, proforma: false };
}
const loadConvene = async () => getText("https://www.senate.gov/legislative/schedule/floor_schedule.xml");

// ---------- put it together ----------
async function keep(name, load) {
  try { warm[name] = await load(); return { data: warm[name], ok: true }; }
  catch (e) { return { data: warm[name], ok: false, why: reasonOf(e) }; }
}
async function build() {
  const w = washington(), key = !!apiKey();
  const [house, senate, floor, convene] = await Promise.all([
    key ? keep("house", () => loadHouse(w)) : { data: null, ok: false },
    keep("senate", () => loadSenate(w)), keep("floor", () => loadFloor(w)), keep("convene", loadConvene),
  ]);
  if (!house.data && !senate.data && !floor.data) throw new Error("Congress sources unavailable");
  let votes = [...(house.data || []), ...(senate.data || [])];
  if (key) {   // friendly titles: "National Defense Authorization Act..." instead of "S. 4784"
    const ids = [...new Set(votes.filter(v => v.bill).map(v => v.bill.id))];
    const infos = await pool(ids, 8, billInfo), by = new Map(ids.map((id, i) => [id, infos[i]]));
    votes = votes.map(v => { const i = v.bill && by.get(v.bill.id); return i && i.title ? { ...v, title: i.title, policy: i.policy } : v; });
  }
  const newest = (a, b) => String(b.date).localeCompare(String(a.date)) || (b.ts || 0) - (a.ts || 0) || b.no - a.no;
  votes = votes.map(finish).sort(newest);

  // the House list is per week; drop it once that week is over, and drop bills that already had their final vote
  let up = [], week = floor.data ? floor.data.week : null;
  if (week) {
    const end = new Date(Date.parse(week + "T00:00:00Z") + 6 * 864e5).toISOString().slice(0, 10);
    const done = new Set(votes.filter(v => v.chamber === "House" && v.kind === "final" && v.bill && v.date >= week).map(v => v.bill.id));
    if (end >= w.iso) up = floor.data.items.filter(i => !i.bill || !done.has(i.bill.id)); else week = null;
    if (key && up.length) {
      const c = await checkUpcoming(up, week);
      up = c.up;
      votes = votes.concat(c.votes).sort(newest);
    }
  }
  const missing = [];
  if (!house.ok) missing.push(key ? `House results (${house.why})` : "House results (not set up yet)");
  if (!senate.ok) missing.push("Senate results");
  if (!floor.ok) missing.push("House schedule");
  return { votes, upcoming: up, week, floor_ok: !!floor.data, senate_next: convene.data ? parseConvene(convene.data) : null, missing, fetched_at: Date.now(), status: missing.length ? "partial" : "live", error: null };
}

// CRS summaries are HTML; send plain paragraphs
function paragraphs(html) {
  return String(html || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<li\b[^>]*>/gi, "\n• ").replace(/<\/(p|li|ul|ol|div|h\d)>|<br\s*\/?>/gi, "\n")
    .split("\n").map(text).filter(p => p && p !== "•").slice(0, 40);
}
async function detail(id) {
  const [c, t, n] = id.split("-");
  const [b, s] = await Promise.all([getApi(`bill/${c}/${t}/${n}`), getApi(`bill/${c}/${t}/${n}/summaries`).catch(() => null)]);
  const B = b.bill || {}, list = (s && s.summaries) || [];
  const latest = list.slice().sort((x, y) => String(y.actionDate).localeCompare(String(x.actionDate)) || String(y.updateDate).localeCompare(String(x.updateDate)))[0];
  const sp = (B.sponsors || [])[0];
  let summary = latest ? paragraphs(latest.text) : [];
  const title = text(B.title);
  if (summary.length > 1 && summary[0].length < 200 && !/[.:;]$/.test(summary[0])) summary = summary.slice(1);   // first line just repeats the name
  // some summaries open with a note about draft text; keep it, but after the summary itself
  if (summary.length > 1 && /^the following (analysis|summary) is based on/i.test(summary[0])) {
    const note = summary.shift();
    if (summary.length > 1 && summary[0].length < 200 && !/[.:;]$/.test(summary[0])) summary.shift();
    summary.push("Note: " + note);
  }
  return {
    id, title, summary, summary_of: latest ? text(latest.actionDesc) : "", summary_ok: s !== null,
    action: text(B.latestAction && B.latestAction.text), action_date: (B.latestAction && B.latestAction.actionDate) || "",
    sponsor: sp ? text(sp.fullName) : "",
  };
}

module.exports = async (req, res) => {
  const id = req.query && req.query.bill !== undefined ? String(req.query.bill).toLowerCase() : null;
  if (id !== null) {
    const m = id.match(/^(1[0-9]{2})-(hr|hres|hjres|hconres|s|sres|sjres|sconres)-([1-9]\d{0,4})$/);
    res.setHeader("Cache-Control", "no-store");
    if (!m) return res.status(400).json({ ok: false, error: "Not a bill number" });
    if (!apiKey()) return res.status(503).json({ ok: false, error: "Bill summaries are not set up yet" });
    try {
      const d = await detail(id);
      if (d.summary_ok) res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
      return res.status(200).json({ ok: true, ...d });
    } catch (e) { return res.status(502).json({ ok: false, error: reasonOf(e) }); }
  }
  try {
    const d = await build();
    res.setHeader("Cache-Control", d.status === "live" ? "public, s-maxage=300, stale-while-revalidate=600" : "public, s-maxage=60");
    res.status(200).json(d);
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ votes: [], upcoming: [], missing: [], fetched_at: null, status: "offline", error: String(err.message || err) });
  }
};

Object.assign(module.exports, { findBill, parseSenate, parseFloor, parseConvene, explain, sessionOf, paragraphs, finish, plainTitle, whyFailed, voicePass }); // for local testing
