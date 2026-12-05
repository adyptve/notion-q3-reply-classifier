import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from './csv.js';

const ROOT = process.cwd();
const RANKED_PATH = path.join(ROOT, 'ranked_call_list.csv');
const ACCOUNTS_PATH = path.join(ROOT, 'data', 'notion_flagged_accounts_q3_2026.csv');
const OUT_DIR = path.join(ROOT, 'dashboard');
const OUT_JS = path.join(OUT_DIR, 'data.js');

fs.mkdirSync(OUT_DIR, { recursive: true });

const { rows: ranked } = parseCsv(fs.readFileSync(RANKED_PATH, 'utf8'));
const { rows: accounts } = parseCsv(fs.readFileSync(ACCOUNTS_PATH, 'utf8'));

const accMap = new Map(accounts.map((a) => [a.account_id, a]));

const merged = ranked.map((r, idx) => {
  const raw = accMap.get(r.account_id) || {};
  return {
    rank: idx + 1,
    account_id: r.account_id,
    workspace_name: r.workspace_name,
    rep_owner: r.rep_owner,
    score: Number(r.score),
    band: r.band,
    reason: r.reason,
    domain_type: raw.domain_type || '',
    company_domain: raw.company_domain || '',
    industry: raw.industry || '',
    country: raw.country || '',
    converted_to_paid: raw.converted_to_paid === 'True',
    converted_plan: raw.converted_plan || '',
    conversion_date: raw.conversion_date || '',
  };
});

// Audit all 10 requirements
const blankScores = merged.filter((m) => Number.isNaN(m.score)).length;
const blankReasons = merged.filter((m) => !m.reason || !m.reason.trim()).length;
const payingCount = merged.filter((m) => m.converted_to_paid).length;
const topEdu = merged.find((m) => m.domain_type === 'university' || m.domain_type === 'k12_school');
const callNow80 = merged.filter((m) => m.score >= 80);
const topPaying = merged.filter((m) => m.converted_to_paid).slice(0, 5);

const jsContent = `// Auto-generated from ranked_call_list.csv + data/notion_flagged_accounts_q3_2026.csv\nwindow.CALL_LIST_DATA = ${JSON.stringify(merged)};\n`;
fs.writeFileSync(OUT_JS, jsContent, 'utf8');

console.log(JSON.stringify({
  total: merged.length,
  blankScores,
  blankReasons,
  payingCount,
  callNow80Count: callNow80.length,
  topEdu: topEdu ? { rank: topEdu.rank, account_id: topEdu.account_id, domain_type: topEdu.domain_type, score: topEdu.score, band: topEdu.band, reason: topEdu.reason } : null,
  topPaying: topPaying.map((p) => ({ rank: p.rank, account_id: p.account_id, workspace_name: p.workspace_name, score: p.score, band: p.band, converted_plan: p.converted_plan, conversion_date: p.conversion_date, reason: p.reason })),
  sampleLookups: ['ACC-10001', 'ACC-10587', 'ACC-11200', 'ACC-10342', 'ACC-10918'].map((id) => {
    const m = merged.find((x) => x.account_id === id);
    return m ? { account_id: m.account_id, rank: m.rank, score: m.score, band: m.band } : null;
  }),
}, null, 2));
