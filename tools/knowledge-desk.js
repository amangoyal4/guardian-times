// knowledge-desk.js — free, no-API helper for the morning writer's Knowledge Desk.
//
// Run: node tools/knowledge-desk.js
// Prints (1) today's assigned subjects from a 14-subject wheel, so the desk covers a
// different corner of money, business and the economy every day instead of drifting
// back to banking, and (2) every Knowledge Desk topic already published (from the
// archived editions), newest first, so nothing is repeated.
//
// Why a fixed wheel: the old rule "tie the mechanism to today's news" made the desk
// follow the lead story, which is often the RBI / liquidity, so the same handful of
// banking and market-plumbing topics came round again and again.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARCHIVE = path.join(__dirname, '..', 'archive');

// Order matters: neighbours are deliberately far apart in subject matter.
// Banking, stock-market plumbing and corporate deals (the old over-used areas)
// each get one day in fourteen.
export const WHEEL = [
  ['Business models & unit economics', 'how a particular kind of company actually makes money, e.g. airlines, quick commerce, telecom, hospitals, cinemas, software, a sports franchise'],
  ['Global economy, trade & currencies', 'tariffs, shipping and supply chains, reserve currencies, how trade imbalances work'],
  ['Investor psychology & behavioural finance', 'the biases and crowd dynamics behind prices and money decisions'],
  ['Accounting: reading the numbers', 'what a line in the financial statements really means and how it can mislead'],
  ['Commodities, energy & food', 'oil, metals, power, farm produce: how they are priced, stored, traded and hedged'],
  ['Personal finance & household money', 'insurance, pensions, EMIs, mutual funds, gold, property: the mechanics, not tips'],
  ['Banking, money & central banks', 'credit, deposits, the RBI and money creation'],
  ['Technology, platforms & innovation economics', 'network effects, AI and chip economics, how startups and venture capital work'],
  ['Government, tax & public finance', 'GST, budgets, government borrowing, subsidies, how a tax changes behaviour'],
  ['Financial history', 'one crash, bubble, scandal or reform, told as a story, and what it teaches today'],
  ['Stock markets & how trading works', 'exchanges, derivatives, index funds, how a price is formed'],
  ['Economics big ideas', 'inflation, growth, productivity, jobs, demographics, how GDP is measured'],
  ['Companies: deals, fundraising & capital', 'mergers, buybacks, debt vs equity, how deals are structured'],
  ['Risk, insurance & credit', 'credit ratings, defaults, reinsurance, catastrophe bonds, how risk is priced'],
];

// Day 0 of the wheel = 23 Dec 2026 (first broadened desk).
const EPOCH = Date.UTC(2026, 11, 23);

export function istDay(d = new Date()) {
  const ist = new Date(d.getTime() + 5.5 * 3600e3);
  return ist.toISOString().slice(0, 10);
}

export function assignment(day = istDay()) {
  const [y, m, dd] = day.split('-').map(Number);
  const n = Math.round((Date.UTC(y, m - 1, dd) - EPOCH) / 86400e3);
  const at = (k) => WHEEL[(((n + k) % WHEEL.length) + WHEEL.length) % WHEEL.length];
  return { day, mechanism: at(0), explainers: [at(4), at(9)] };
}

const unesc = (s) => s.replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Every Knowledge Desk item ever published, newest first, de-duplicated.
export function history() {
  let files = [];
  try { files = fs.readdirSync(ARCHIVE).filter((f) => /^edition-.*\.html$/.test(f)).sort().reverse(); } catch { return []; }
  const seen = new Set();
  const out = [];
  const add = (date, kind, tier, text) => {
    const key = kind + '|' + text.toLowerCase();
    if (!text || seen.has(key)) return;
    seen.add(key);
    out.push({ date, kind, tier, text });
  };
  for (const f of files) {
    const date = f.slice(8, 18);
    const h = fs.readFileSync(path.join(ARCHIVE, f), 'utf8');
    const i = h.indexOf('class="knowledge-card"');
    if (i >= 0) {
      const blk = h.slice(i, i + 2500);
      const t = blk.match(/<h3>([^<]*)<\/h3>/);
      const tier = (blk.match(/class="tier (\w+)"/) || [])[1] || '';
      if (t) add(date, 'mechanism', tier, unesc(t[1]));
    }
    for (const m of h.matchAll(/<article class="explainer">[\s\S]*?<h3 class="hl">([^<]*)<\/h3>/g)) add(date, 'explainer', '', unesc(m[1]));
    for (const m of h.matchAll(/<div class="mt">([^<]*)<\/div>/g)) add(date, 'myth', '', unesc(m[1]));
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = assignment(process.argv[2] || istDay());
  const hist = history();
  const mechs = hist.filter((h) => h.kind === 'mechanism');
  const recentFrontier = mechs.slice(0, 7).filter((h) => h.tier === 'frontier').length;
  const tier = recentFrontier < 2 ? 'Frontier' : 'Foundations';

  console.log(`KNOWLEDGE DESK ASSIGNMENT for ${a.day}`);
  console.log(`  Mechanism subject : ${a.mechanism[0]} (${a.mechanism[1]})`);
  console.log(`  Suggested tier    : ${tier}  (${recentFrontier} of the last 7 mechanisms were Frontier)`);
  console.log(`  Explainer 1       : ${a.explainers[0][0]} (${a.explainers[0][1]})`);
  console.log(`  Explainer 2       : ${a.explainers[1][0]} (${a.explainers[1][1]})`);
  console.log(`  Myths             : 3, from three different subjects on the wheel, none from today's mechanism subject`);
  console.log('');
  console.log(`ALREADY PUBLISHED (${hist.length} items, newest first): do NOT repeat any of these concepts, even under a new title`);
  for (const h of hist) console.log(`  ${h.date}  ${h.kind.padEnd(9)} ${h.text}`);
  console.log('');
  console.log('THE WHEEL (one subject a day, in this order):');
  WHEEL.forEach(([name], k) => console.log(`  ${String(k + 1).padStart(2)}. ${name}`));
}
