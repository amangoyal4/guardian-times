// pool.js — the FREE, no-API story pool for the Claude-written edition.
//
// Runs the exact same free pipeline as the old Gemini build — fetch the RSS feeds,
// route each story to a section, drop the deterministic noise/crime/mute/stale
// filters — but STOPS before any Gemini call. It dumps a generous, ranked pool per
// section to data/pool.json, which the morning cloud routine reads: Claude then
// curates the editor's cut and writes the edition by hand (see tools/MORNING_WRITER.md).
//
// No API key of any kind is used or needed here. Output is deterministic given the feeds.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { fetchAll } from './fetcher.js';
import { routeAll } from './router.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.join(__dirname, '..', 'archive', 'seen.json');
const OUT_FILE = path.join(__dirname, '..', 'data', 'pool.json');

// How many candidates to hand Claude per section — generous, so the editor's cut has
// real choice (the old build capped the AI at PER_SECTION; here we give more).
const PER_SECTION_POOL = { macro: 16, sector: 16, india: 24, global: 14, compliance: 10 };
const POOL = 50; // hard ceiling per section before trimming to the above

function loadSeen() {
  try { return new Set(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))); }
  catch { return new Set(); }
}

// ---- deterministic filters (kept in sync with src/index.js) ----
const NOISE = new RegExp([
  'variable rate (repo|reverse repo)', '\\bvrr\\b', '\\bvrrr\\b',
  '(t-bill|treasury bill|g-sec|g\\u2013sec|gsec|sdl|state development loan|dated securities?) auction',
  'auction (of|result|cut-?off|notification)', 'full auction result', 'omo (purchase|sale)',
  "ahead of market", 'things (to know|that will decide)', 'stocks? to watch',
  'quick wrap', 'market wrap', 'trading guide', 'stocks? to buy', '\\d+ stocks?',
  'market talk', 'roundup', "here'?s what", 'what to watch',
  'pre-?market', 'trade setup', 'stocks? in news', 'watch\\s?list',
  'stock (recommendations?|picks?)', 'recommends? (a |the )?(one|two|three|four|five|six|\\d+) stocks?',
  'week ahead', 'buy or sell', 'hot stocks?', 'technical (view|picks?)',
  '(top|best) \\d+ (stocks?|picks?)', 'golden rules?',
  'gift\\s*nifty',
  'signals?\\s+(a\\s+)?(flat|cautious|gap-?up|gap-?down|positive|negative|subdued|muted|tepid|weak|strong|higher|lower|range-?bound)',
  '(flat|gap-?up|gap-?down|cautious|tepid|muted|subdued|range-?bound)\\s+(open|opening|start)',
  '(sensex|nifty|markets?|d-?street|dalal street)[^.]{0,25}(gap-?up|gap-?down)',
  '\\bform\\s?144\\b', '\\bform\\s?4\\b', '\\bform\\s?8-?k\\b', '\\b13[fdg]\\b',
  'schedule 13[dg]', 'sec filing',
].join('|'), 'i');

const IRRELEVANT = new RegExp([
  '\\bgta\\s?6?\\b', 'grand theft auto', 'video\\s?game', '\\bgamers?\\b', '\\bgaming\\b',
  'beta scam', 'phishing', 'romance scam', 'crypto scam', 'giveaway scam', 'whatsapp scam',
  'companies house', 'dissolved compan', 'dormant compan',
  'film production', 'production firm', 'shell compan',
  'brexit', 'ebbw vale', "unfulfilled promise", 'cost of living crisis',
  'box office', 'celebrity', 'royal family', 'football', 'cricket score', 'horoscope', 'astrolog',
].join('|'), 'i');

const CRIME = new RegExp([
  '\\barrested\\b(?!\\s+(the|a|an|its|his|her|their)\\b)', '\\barrests\\b',
  'mass shooting', 'shooting incident', '\\bshot dead\\b',
  '\\brape\\b', '\\brapist\\b', '\\bsex(ual)? (assault|abuse|misconduct|offence)',
  '\\btrafficking\\b', '\\bmolest', '\\bmurder', '\\bhomicide\\b', '\\bmanslaughter\\b',
  '\\bkidnap', '\\bextradit', '\\bjailed\\b', '\\bsentenced to\\b', '\\bconvicted\\b',
  '\\bpaedophil', '\\bpedophil', '\\bstabb', '\\bassaulted\\b',
].join('|'), 'i');

// TEMPORARY mute (FCNR / NRI-deposit / RBI overseas-&-forex-deposit theme) — remove ~2026-03-09.
const TEMP_MUTE = /\bfcnr\b|fcnr\s*\(b\)|foreign\s+currency\s+non-?resident|\bnri\b\s+deposit|overseas\s+deposits?|(?:foreign\s+currency|forex|fx)[- ]?(?:exposed\s+)?deposits?|unhedged\s+foreign\s+currency/i;
// STANDING mute: no IPO / new-listing coverage.
const IPO_MUTE = /\bIPO\b|\bIPOs\b|initial public offer|\bDRHP\b|red[- ]herring prospectus|grey market premium|\bGMP\b|maiden (public )?issue|(stock[- ]?market|market) debut|debut(s|ed)? (at|on)\b|lists? at\b.{0,18}(premium|discount)|shares? to list\b|listing (gain|gains|pop|price)/i;

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function urlDate(url = '') {
  const u = url.toLowerCase();
  let m = u.match(/\/(20\d{2})[/\-](0[1-9]|1[0-2])[/\-]/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, 1);
  m = u.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-_](20\d{2})\b/);
  if (m) return Date.UTC(+m[2], MONTHS[m[1]], 1);
  m = u.match(/\b(20\d{2})[-_](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  if (m) return Date.UTC(+m[1], MONTHS[m[2]], 1);
  return null;
}
const isStaleByUrl = (url) => { const t = urlDate(url); return t ? (Date.now() - t) > 75 * 86400 * 1000 : false; };

const WAR = /(\bwar\b|warfare|missile|air\s?strike|drone strike|\btroops?\b|ceasefire|militar(?:y|ia)|nuclear (?:talks|deal|programme|program|weapon)|negotiator|diplomat|pentagon|\bnato\b|airbase|warship|hostage|invasion|\bcoup\b|peace talks)/i;
const FIN = /(stock|share|equit|market|index|nifty|sensex|rupee|dollar|currency|\boil\b|crude|brent|gold|metal|yield|bond|inflation|\bgdp\b|\brate\b|earnings|\bipo\b|\bfund\b|investor|tariff|export|import|commodit|price|rally|plunge|surge|\btrade\b|\bfii\b|\bdii\b|revenue|profit|defen[cs]e (?:stock|order|deal|contract))/i;
const isPureGeopolitics = (t = '') => WAR.test(t) && !FIN.test(t);

const JUNK = /(market talk|roundup|what to watch|things to know|here's what|stocks to watch)/i;
function score(it) {
  const t = it.published?.getTime() || 0;
  return t + it.weight * 3.6e6 - (JUNK.test(it.title) ? 1e15 : 0) - (it.paywalled ? 1e10 : 0);
}
function rank(items) {
  return [...items].sort((a, b) => {
    if (!!a.isIndian !== !!b.isIndian) return a.isIndian ? -1 : 1;
    return score(b) - score(a);
  });
}

async function main() {
  const seen = loadSeen();
  const { items, health } = await fetchAll({ hours: 48, seenLinks: seen });

  const routed = routeAll(items).filter((it) =>
    !NOISE.test(it.title) && !IRRELEVANT.test(it.title) && !CRIME.test(it.title) &&
    !TEMP_MUTE.test(it.title) && !IPO_MUTE.test(it.title) &&
    !isStaleByUrl(it.link) && !isPureGeopolitics(it.title));

  const pools = { macro: [], sector: [], india: [], global: [], compliance: [] };
  const NOW = Date.now();
  const FRESH_MS = 24 * 3600 * 1000;
  for (const it of routed) {
    const sec = pools[it.section] ? it.section : 'india';
    if ((sec === 'india' || sec === 'global') && it.published && (NOW - it.published.getTime()) > FRESH_MS) continue;
    pools[sec].push(it);
  }

  const sections = {};
  for (const k of Object.keys(pools)) {
    sections[k] = rank(pools[k]).slice(0, POOL).slice(0, PER_SECTION_POOL[k]).map((it) => ({
      source: it.source,
      title: it.title,
      rawSummary: it.rawSummary || '',
      link: it.link,
      paywalled: !!it.paywalled,
      isIndian: !!it.isIndian,
      published: it.published ? it.published.toISOString() : null,
    }));
  }

  const istDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
  const out = { generatedAt: new Date().toISOString(), istDate, counts: {}, sections };
  for (const k of Object.keys(sections)) out.counts[k] = sections[k].length;

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2));
  const total = Object.values(out.counts).reduce((a, b) => a + b, 0);
  console.log(`📰 pool.json written — ${istDate} — ${Object.entries(out.counts).map(([k, v]) => `${k}:${v}`).join(' ')} (${total} candidates)`);
}

main().then(() => process.exit(0)).catch((e) => { console.error('POOL FATAL:', e); process.exit(1); });
