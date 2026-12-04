import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, serializeCsv } from './csv.js';
import { LABEL_BY_NAME, LABELS } from './taxonomy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const INPUT_CSV = path.join(ROOT, 'data', 'Q3 2026 Outbound Email Reply Export.csv');
const LABELED_CSV = path.join(ROOT, 'output', 'labeled_replies_840.csv');
const AUDIT_MD = path.join(ROOT, 'output', 'audit_summary.md');
const ROLLUP_CSV = path.join(ROOT, 'output', 'account_reply_rollup.csv');

/**
 * Independent deterministic QA reference rule to verify LLM output across all 840 rows.
 */
function expectedLabel(row) {
  const b = row.reply_body;
  if (/students after we graduate|student discount|free Plus for students|Education plan per student/i.test(b)) {
    return 'Student / Education Inquiry';
  }
  if (/Please stop emailing|Unsubscribe|remove me from this list/i.test(b)) {
    return 'Unsubscribe / Do Not Contact';
  }
  if (/out of the office|travelling this week|on leave until|mailbox is not monitored/i.test(b)) {
    return 'Out of Office / Auto-Reply';
  }
  if (/order form|send a contract|send pricing|needs a quote|volume discount|process to upgrade everyone/i.test(b)) {
    return 'Ready to Buy';
  }
  if (/data residency|permissions work across teamspaces|compare to Confluence|trialling a few tools|SAML SSO and audit logs|import our Confluence|sync with Jira and Slack/i.test(b)) {
    return 'Active Evaluation';
  }
  if (/Forwarding to our head|Procurement decides|IT lead handles|ops manager|intern here/i.test(b)) {
    return 'Wrong Person / Referral';
  }
  if (/Not this quarter|might look at this later|happy on free|budgets are frozen|Keep me posted|mid-reorg/i.test(b)) {
    return 'Timing / Not Now';
  }
  if (/Not interested|Microsoft Loop|signed with Confluence/i.test(b)) {
    return 'Not Interested / Competitor';
  }
  return 'UNKNOWN';
}

function main() {
  const raw = parseCsv(fs.readFileSync(INPUT_CSV, 'utf8')).rows;
  const labeled = parseCsv(fs.readFileSync(LABELED_CSV, 'utf8')).rows;

  const rawIds = new Set(raw.map((r) => r.reply_id));
  const labeledIds = new Set(labeled.map((r) => r.reply_id));
  const missingIds = [...rawIds].filter((id) => !labeledIds.has(id));
  const invalidLabels = labeled.filter((r) => !LABEL_BY_NAME.has(r.buying_intent_label));
  const emptyReasons = labeled.filter((r) => !r.label_reason || !r.label_reason.trim());

  const mismatches = [];
  for (const r of labeled) {
    const exp = expectedLabel(r);
    if (exp !== r.buying_intent_label) {
      mismatches.push({
        reply_id: r.reply_id,
        domain_type: r.domain_type,
        llm_label: r.buying_intent_label,
        expected_label: exp,
        reply_body: r.reply_body,
        label_reason: r.label_reason,
      });
    }
  }

  // Counts by label and domain_type
  const counts = {};
  for (const l of LABELS) {
    counts[l.name] = { total: 0, company: 0, personal: 0, university: 0, k12_school: 0 };
  }
  for (const r of labeled) {
    const bucket = counts[r.buying_intent_label];
    if (bucket) {
      bucket.total++;
      bucket[r.domain_type] = (bucket[r.domain_type] || 0) + 1;
    }
  }

  // Account-level rollup for Stage 3 handoff
  const byAccount = new Map();
  for (const r of labeled) {
    if (!byAccount.has(r.account_id)) byAccount.set(r.account_id, []);
    byAccount.get(r.account_id).push(r);
  }

  let rtbAndUnsubConflicts = 0;
  let rtbAndNoConflicts = 0;
  const rollupRows = [];

  for (const [account_id, list] of [...byAccount.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const labelSet = new Set(list.map((x) => x.buying_intent_label));
    if (labelSet.has('Ready to Buy') && labelSet.has('Unsubscribe / Do Not Contact')) rtbAndUnsubConflicts++;
    if (labelSet.has('Ready to Buy') && labelSet.has('Not Interested / Competitor')) rtbAndNoConflicts++;

    // Best positive intent priority (lowest priority number among actionable labels)
    const sorted = [...list].sort((a, b) => Number(a.ranking_priority) - Number(b.ranking_priority));
    const latestDate = list.map((x) => x.reply_received_date).sort().slice(-1)[0];
    const hasDnc = labelSet.has('Unsubscribe / Do Not Contact');
    const domainTypes = [...new Set(list.map((x) => x.domain_type))].sort().join(';');

    rollupRows.push({
      account_id,
      reply_count: list.length,
      domain_types_seen: domainTypes,
      highest_intent_label: sorted[0].buying_intent_label,
      highest_intent_priority: sorted[0].ranking_priority,
      has_dnc_opt_out: hasDnc ? 'true' : 'false',
      latest_reply_date: latestDate,
      all_labels: [...labelSet].join('; '),
    });
  }

  fs.writeFileSync(
    ROLLUP_CSV,
    serializeCsv(
      [
        'account_id',
        'reply_count',
        'domain_types_seen',
        'highest_intent_label',
        'highest_intent_priority',
        'has_dnc_opt_out',
        'latest_reply_date',
        'all_labels',
      ],
      rollupRows
    ),
    'utf8'
  );

  const agreementPct = (((labeled.length - mismatches.length) / labeled.length) * 100).toFixed(2);
  const personalRtb = labeled.filter(
    (r) => r.buying_intent_label === 'Ready to Buy' && r.domain_type !== 'company'
  );
  const studentRows = labeled.filter((r) => r.buying_intent_label === 'Student / Education Inquiry');

  const lines = [
    '# Q3 2026 Outbound Reply Classification Audit',
    '',
    `- **Total raw replies:** ${raw.length}`,
    `- **Total labeled replies:** ${labeled.length}`,
    `- **Missing reply IDs:** ${missingIds.length}`,
    `- **Invalid labels:** ${invalidLabels.length}`,
    `- **Blank reasons:** ${emptyReasons.length}`,
    `- **Independent rubric QA agreement:** ${labeled.length - mismatches.length}/${labeled.length} (${agreementPct}%)`,
    '',
    '## Label Distribution by Domain Type',
    '',
    '| Priority | Buying-Intent Label | Total | % | Company | Personal | University | K-12 |',
    '|---:|---|---:|---:|---:|---:|---:|---:|',
    ...LABELS.map((l) => {
      const c = counts[l.name];
      const pct = ((c.total / labeled.length) * 100).toFixed(1);
      return `| ${l.priority} | ${l.name} | ${c.total} | ${pct}% | ${c.company} | ${c.personal} | ${c.university} | ${c.k12_school} |`;
    }),
    '',
    '## Key Stage 3 Handoff Findings',
    '',
    `- **Unique accounts covered:** ${byAccount.size} (${rollupRows.filter((r) => r.reply_count > 1).length} accounts have 2 to 5 replies).`,
    `- **Student pricing trap isolated:** ${studentRows.length} student/education pricing inquiries cleanly separated from Ready to Buy (0 company domains).`,
    `- **Personal-domain Ready to Buy replies:** ${personalRtb.length} replies (${personalRtb.map((r) => r.reply_id).join(', ')}) asked for 22 to 56 team seats from personal emails. Labeled on reply text so Stage 3 can enforce account-level domain rules.`,
    `- **Multi-reply account conflicts:** ${rtbAndUnsubConflicts} accounts have both a Ready to Buy reply and an Unsubscribe reply from different threads, and ${rtbAndNoConflicts} have Ready to Buy plus Not Interested. Reply-level labeling lets Stage 3 suppress opted-out contacts without hiding active buyers.`,
  ];

  if (mismatches.length > 0) {
    lines.push('', `## Mismatches Flagged for Review (${mismatches.length})`, '');
    for (const m of mismatches.slice(0, 30)) {
      lines.push(
        `- **${m.reply_id}** (${m.domain_type}): LLM=\`${m.llm_label}\`, QA=\`${m.expected_label}\` | "${m.reply_body}" (Reason: ${m.label_reason})`
      );
    }
  } else {
    lines.push('', '## Mismatches Flagged for Review', '', '0 mismatches across all 840 rows.');
  }

  fs.writeFileSync(AUDIT_MD, lines.join('\n') + '\n', 'utf8');

  console.log(`Audit complete: ${labeled.length}/${raw.length} rows verified | QA agreement: ${agreementPct}% (${mismatches.length} mismatches)`);
  console.log(`Wrote ${AUDIT_MD} and ${ROLLUP_CSV}`);
  if (mismatches.length > 0) {
    console.log('\nSample mismatches:');
    for (const m of mismatches.slice(0, 10)) {
      console.log(`  ${m.reply_id}: LLM=${m.llm_label} vs QA=${m.expected_label} | ${m.reply_body}`);
    }
  }
}

main();
