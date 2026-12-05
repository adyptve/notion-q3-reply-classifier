import fs from 'node:fs';
import path from 'node:path';
import { parseCsv, serializeCsv } from './csv.js';

const ROOT = process.cwd();
const ACCOUNTS_PATH = path.join(ROOT, 'data', 'notion_flagged_accounts_q3_2026.csv');
const REPLIES_PATH = path.join(ROOT, 'output', 'labeled_replies_840.csv');
const OUTPUT_PATH = path.join(ROOT, 'ranked_call_list.csv');

const BUYING_INTENT_LABELS = new Set(['Ready to Buy', 'Active Evaluation']);
const NOT_INTERESTED_LABELS = new Set([
  'Not Interested / Competitor',
  'Unsubscribe / Do Not Contact',
]);
const BAND_NAMES = ['Nurture', 'Call this week', 'Call first'];

function scoreAccount(acc) {
  // Hard gate: only company workspaces with 0 student signups are eligible for points.
  // Never uses total_members, converted_to_paid, converted_plan, or conversion_date.
  if (acc.domain_type !== 'company' || Number(acc.student_signups) > 0) {
    return { total: 0, parts: { seats: 0, wau: 0, integrations: 0, pricing: 0, teamspaces: 0 } };
  }

  const seats = Number(acc.company_domain_seats) || 0;
  const wau = Number(acc.weekly_active_users) || 0;
  const intg = Number(acc.integrations_connected) || 0;
  const ppv = Number(acc.pricing_page_visits_30d) || 0;
  const ts = Number(acc.teamspaces) || 0;

  const pSeats = seats >= 50 ? 35 : seats >= 30 ? 30 : seats >= 20 ? 20 : seats >= 10 ? 12 : seats >= 5 ? 5 : 0;
  const pWau = wau >= 51 ? 25 : wau >= 31 ? 22 : wau >= 21 ? 15 : wau >= 11 ? 10 : wau >= 6 ? 5 : 0;
  const pIntg = intg >= 3 ? 15 : intg === 2 ? 11 : intg === 1 ? 5 : 0;
  const pPricing = ppv >= 6 ? 15 : ppv >= 3 ? 11 : ppv >= 1 ? 5 : 0;
  const pTeamspaces = ts >= 6 ? 10 : ts >= 4 ? 8 : ts >= 2 ? 4 : 0;

  return {
    total: pSeats + pWau + pIntg + pPricing + pTeamspaces,
    parts: { seats: pSeats, wau: pWau, integrations: pIntg, pricing: pPricing, teamspaces: pTeamspaces },
  };
}

function plural(n, singular, pluralWord) {
  return `${n} ${n === 1 ? singular : (pluralWord || `${singular}s`)}`;
}

function joinList(items) {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function buildReason(acc, scored, replySummary, movedDir) {
  const seats = Number(acc.company_domain_seats) || 0;
  const wau = Number(acc.weekly_active_users) || 0;
  const intg = Number(acc.integrations_connected) || 0;
  const ppv = Number(acc.pricing_page_visits_30d) || 0;
  const ts = Number(acc.teamspaces) || 0;
  const students = Number(acc.student_signups) || 0;

  if (acc.domain_type === 'university') {
    const tail = replySummary.effect === 'dnc' ? 'replied Unsubscribe / Do Not Contact; suppressed to Do Not Contact.' : 'routed to Nurture.';
    return `University workspace with ${plural(students, 'student signup')} and ${plural(seats, 'company seat')}; ${tail}`;
  }
  if (acc.domain_type === 'k12_school') {
    const tail = replySummary.effect === 'dnc' ? 'replied Unsubscribe / Do Not Contact; suppressed to Do Not Contact.' : 'routed to Nurture.';
    return `K-12 school workspace with ${plural(students, 'student signup')} and ${plural(seats, 'company seat')}; ${tail}`;
  }
  if (acc.domain_type === 'personal') {
    const tail = replySummary.effect === 'dnc' ? 'replied Unsubscribe / Do Not Contact; suppressed to Do Not Contact.' : 'routed to Nurture.';
    return `Personal email workspace (${acc.company_domain}) with ${plural(seats, 'company seat')} and ${plural(wau, 'weekly active user')}; ${tail}`;
  }

  // Company workspace: pick the 2 or 3 strongest signals with exact numbers
  const signalCandidates = [
    { pts: scored.parts.seats, raw: seats, text: plural(seats, 'company seat') },
    { pts: scored.parts.wau, raw: wau, text: plural(wau, 'weekly active user') },
    { pts: scored.parts.integrations, raw: intg, text: `${plural(intg, 'integration')} connected` },
    { pts: scored.parts.pricing, raw: ppv, text: plural(ppv, 'pricing page visit') },
    { pts: scored.parts.teamspaces, raw: ts, text: plural(ts, 'teamspace') },
  ];

  // Sort by points earned descending, then raw value descending
  signalCandidates.sort((a, b) => b.pts - a.pts || b.raw - a.raw);

  const nonZero = signalCandidates.filter((s) => s.pts > 0);
  const topSignals = (nonZero.length >= 2 ? nonZero : signalCandidates.filter((s) => s.raw > 0)).slice(0, 3);
  const signalPhrase = topSignals.length > 0
    ? joinList(topSignals.map((s) => s.text))
    : `${plural(seats, 'company seat')} and ${plural(wau, 'weekly active user')}`;

  if (replySummary.effect === 'dnc') {
    const paidPrefix = acc.converted_to_paid === 'True' ? `Already paying (${acc.converted_plan || 'Paid'}) and ` : '';
    return `Do not contact: ${paidPrefix}replied Unsubscribe / Do Not Contact (suppressed for compliance); ${signalPhrase}.`;
  }
  if (acc.converted_to_paid === 'True') {
    return `Already paying (${acc.converted_plan || 'Paid'}, hand off to account team); ${signalPhrase}.`;
  }
  if (replySummary.effect === 'down') {
    const note = movedDir === 'down' ? ' (moved down a band)' : '';
    return `Replied ${replySummary.driverLabel}${note}; ${signalPhrase}.`;
  }
  if (replySummary.effect === 'up') {
    const note = movedDir === 'up' ? ' (moved up a band)' : '';
    return `Replied ${replySummary.driverLabel}${note}; ${signalPhrase}.`;
  }
  if (replySummary.topLabel) {
    return `${signalPhrase[0].toUpperCase()}${signalPhrase.slice(1)}; email reply marked ${replySummary.topLabel}.`;
  }
  return `${signalPhrase[0].toUpperCase()}${signalPhrase.slice(1)} (no email reply yet).`;
}

function summarizeReplies(replyRows) {
  if (!replyRows || replyRows.length === 0) {
    return { effect: 'none', driverLabel: '', topLabel: '' };
  }
  // Sort replies by priority ascending (1 = Ready to Buy ... 8 = OOO), then latest date
  const sorted = [...replyRows].sort(
    (a, b) => Number(a.ranking_priority) - Number(b.ranking_priority) || b.reply_received_date.localeCompare(a.reply_received_date)
  );
  const labels = new Set(replyRows.map((r) => r.buying_intent_label));

  // Unsubscribe / Do Not Contact always hard-suppresses to Do Not Contact for compliance
  if (labels.has('Unsubscribe / Do Not Contact')) {
    return { effect: 'dnc', driverLabel: 'Unsubscribe / Do Not Contact', topLabel: 'Unsubscribe / Do Not Contact' };
  }
  if (labels.has('Not Interested / Competitor')) {
    return { effect: 'down', driverLabel: 'Not Interested / Competitor', topLabel: 'Not Interested / Competitor' };
  }
  if (labels.has('Ready to Buy')) {
    return { effect: 'up', driverLabel: 'Ready to Buy', topLabel: 'Ready to Buy' };
  }
  if (labels.has('Active Evaluation')) {
    return { effect: 'up', driverLabel: 'Active Evaluation', topLabel: 'Active Evaluation' };
  }
  return { effect: 'none', driverLabel: '', topLabel: sorted[0].buying_intent_label };
}

function main() {
  const { rows: accounts } = parseCsv(fs.readFileSync(ACCOUNTS_PATH, 'utf8'));
  const { rows: replies } = parseCsv(fs.readFileSync(REPLIES_PATH, 'utf8'));

  const repliesByAcc = new Map();
  for (const r of replies) {
    if (!repliesByAcc.has(r.account_id)) repliesByAcc.set(r.account_id, []);
    repliesByAcc.get(r.account_id).push(r);
  }

  const enriched = accounts.map((acc) => {
    const scored = scoreAccount(acc);
    const replySummary = summarizeReplies(repliesByAcc.get(acc.account_id));
    return { acc, scored, replySummary };
  });

  // Rank highest score first, deterministic tie-breakers on non-leakage workspace signals
  enriched.sort((a, b) =>
    b.scored.total - a.scored.total ||
    Number(b.acc.company_domain_seats) - Number(a.acc.company_domain_seats) ||
    Number(b.acc.weekly_active_users) - Number(a.acc.weekly_active_users) ||
    Number(b.acc.pricing_page_visits_30d) - Number(a.acc.pricing_page_visits_30d) ||
    a.acc.account_id.localeCompare(b.acc.account_id)
  );

  const outputRows = enriched.map((item, idx) => {
    const { acc, scored, replySummary } = item;
    // Base band from rank: top 100 -> Call first (2), next 300 -> Call this week (1), rest -> Nurture (0)
    const baseBandIdx = idx < 100 ? 2 : idx < 400 ? 1 : 0;
    let bandIdx = baseBandIdx;
    let band;

    if (replySummary.effect === 'dnc') {
      band = 'Do Not Contact';
    } else if (acc.converted_to_paid === 'True') {
      // Operational routing only (never used in score): move already-paying customers out of sales cold-call bands
      band = 'Customer handoff';
    } else {
      if (acc.domain_type !== 'company') {
        // Every university, k12_school, and personal workspace goes to Nurture whatever its score
        bandIdx = 0;
      } else if (replySummary.effect === 'up') {
        bandIdx = Math.min(2, bandIdx + 1);
      } else if (replySummary.effect === 'down') {
        bandIdx = Math.max(0, bandIdx - 1);
      }
      band = BAND_NAMES[bandIdx];
    }

    const movedDir = bandIdx > baseBandIdx ? 'up' : bandIdx < baseBandIdx ? 'down' : 'same';
    const reason = buildReason(acc, scored, replySummary, movedDir);

    return {
      account_id: acc.account_id,
      workspace_name: acc.workspace_name,
      rep_owner: acc.rep_owner,
      score: String(scored.total),
      band,
      reason,
      _domain_type: acc.domain_type,
      _converted_to_paid: acc.converted_to_paid,
    };
  });

  const headers = ['account_id', 'workspace_name', 'rep_owner', 'score', 'band', 'reason'];
  const csvOut = serializeCsv(headers, outputRows);
  fs.writeFileSync(OUTPUT_PATH, csvOut, 'utf8');

  // Verification stats
  const top100 = outputRows.slice(0, 100);
  const top100ByType = { company: 0, university: 0, k12_school: 0, personal: 0 };
  let top100Converted = 0;
  for (const r of top100) {
    top100ByType[r._domain_type] = (top100ByType[r._domain_type] || 0) + 1;
    if (r._converted_to_paid === 'True') top100Converted++;
  }

  const bandCounts = { 'Call first': 0, 'Call this week': 0, Nurture: 0, 'Customer handoff': 0, 'Do Not Contact': 0 };
  const nonCompanyOutsideNurture = outputRows.filter(
    (r) => r._domain_type !== 'company' && r.band !== 'Nurture' && r.band !== 'Do Not Contact'
  ).length;
  const payingInColdCallBands = outputRows.filter(
    (r) => r._converted_to_paid === 'True' && (r.band === 'Call first' || r.band === 'Call this week')
  ).length;
  for (const r of outputRows) bandCounts[r.band]++;

  console.log(JSON.stringify({
    totalRows: outputRows.length,
    outputPath: OUTPUT_PATH,
    bandCounts,
    nonCompanyOutsideNurture,
    payingInColdCallBands,
    top100ByType,
    top100Converted,
    sampleTop10: outputRows.slice(0, 10).map(({ account_id, workspace_name, rep_owner, score, band, reason }) => ({
      account_id, workspace_name, rep_owner, score, band, reason
    })),
  }, null, 2));
}

main();
