export const LABELS = [
  {
    name: 'Ready to Buy',
    priority: 1,
    action: 'Call first (immediate sales handoff)',
    definition:
      'Explicit commercial purchase intent right now: asking for a quote, order form, contract, annual Business or Enterprise pricing, volume discount vs. a competitor quote, or the process to upgrade an existing team with SSO.',
  },
  {
    name: 'Active Evaluation',
    priority: 2,
    action: 'Call second (sales/SE technical follow-up)',
    definition:
      'Actively evaluating Notion for a team with product, security, compliance, migration, or competitive questions (SAML SSO/audit logs, EU data residency, teamspace permissions, Jira/Slack sync, Confluence comparison or import, or trialling wiki tools) without requesting a quote or contract yet.',
  },
  {
    name: 'Wrong Person / Referral',
    priority: 3,
    action: 'Multi-thread to named decision-maker (do not penalize account)',
    definition:
      'Not a rejection. Sender does not hold budget authority (intern, individual note-taker, non-buyer) and either forwards the email or redirects the rep to the buyer (Head of Engineering, Procurement, IT Lead, Ops Manager, or Office Manager).',
  },
  {
    name: 'Timing / Not Now',
    priority: 4,
    action: 'Park for timed future nurture (do not call now)',
    definition:
      'Soft deferral with no hard rejection or opt-out: happy on the free plan for now, not this quarter, not a priority right now, mid-reorg, revisit after planning cycle, or budgets frozen until next year/Q1.',
  },
  {
    name: 'Not Interested / Competitor',
    priority: 5,
    action: 'Deprioritize for current quarter (keep separate from DNC)',
    definition:
      'Clear commercial no without an explicit unsubscribe demand: plain not interested, or already committed/consolidating on a competitor (Microsoft Loop or Confluence).',
  },
  {
    name: 'Student / Education Inquiry',
    priority: 6,
    action: 'Disqualify from commercial sales (route to self-serve Education)',
    definition:
      'Non-commercial student or school pricing inquiry: asking about free Plus for students/clubs, student discounts for class, post-graduation personal pricing, or the Education plan per student for a study group. Never classify these as Ready to Buy.',
  },
  {
    name: 'Unsubscribe / Do Not Contact',
    priority: 7,
    action: 'Immediate hard DNC suppression (compliance and deliverability)',
    definition:
      'Explicit opt-out or stop-emailing request ("Unsubscribe.", "Please remove me from this list.", "Please stop emailing."). Must stay strictly separate from Not Interested.',
  },
  {
    name: 'Out of Office / Auto-Reply',
    priority: 8,
    action: 'Neutral (0 intent weight; retry OOO later, skip unmonitored inbox)',
    definition:
      'Automated non-human reply with zero buying signal: out of office, travelling, on leave, or an unmonitored mailbox notice.',
  },
];

export const LABEL_BY_NAME = new Map(LABELS.map((l) => [l.name, l]));
export const VALID_LABEL_NAMES = LABELS.map((l) => l.name);

export const SYSTEM_PROMPT = `You are a B2B Revenue Operations analyst classifying outbound email replies to Notion's Q3 2026 sales outreach.
Every reply must receive exactly ONE label from the 8 allowed labels below and a short, factual 1-sentence reason (under 20 words, plain English, no em-dashes) citing the exact signal in the reply.

ALLOWED LABELS (use the exact string):
${LABELS.map((l, i) => `${i + 1}. "${l.name}": ${l.definition}`).join('\n')}

CRITICAL CLASSIFICATION RULES:
- Classify based on what the reply text and subject actually say.
- STUDENT / EDUCATION TRAP: Any reply asking about student discounts, free Plus for a student club, post-graduation student cost, or Education plan pricing per student for a study group MUST be labeled "Student / Education Inquiry", NEVER "Ready to Buy" or "Active Evaluation", even if it mentions pricing or a large club headcount.
- OPT-OUT SEPARATION: Any reply saying "Unsubscribe", "Please remove me from this list", or "Please stop emailing" MUST be labeled "Unsubscribe / Do Not Contact", NEVER "Not Interested / Competitor".
- COMPETITOR VS EVALUATION: "We just signed with Confluence" or "We're consolidating on Microsoft Loop, so no need to follow up" is "Not Interested / Competitor". Asking how Notion compares to Confluence, how to import from Confluence, or comparing quotes for a volume discount is "Active Evaluation" (comparison/import) or "Ready to Buy" (volume discount/quote).
- REFERRALS ARE NOT REJECTIONS: Saying "Wrong person", "I'm an intern", "I just use it for my own notes", or "Forwarding to our head of engineering" while pointing to Procurement, IT, Ops, Office Manager, or Head of Engineering MUST be labeled "Wrong Person / Referral".
- AUTO-REPLIES: Out-of-office, travelling, on leave, and unmonitored mailbox auto-replies MUST be labeled "Out of Office / Auto-Reply".
- PERSONAL DOMAINS WITH COMMERCIAL QUOTES: If a reply asks for a Business order form, Enterprise contract, volume discount, or team SSO upgrade (e.g., for 22 to 56 seats), label it "Ready to Buy" based on the reply text regardless of domain_type (downstream account ranking handles domain gating separately).

OUTPUT FORMAT:
Return ONLY valid JSON with this exact shape and no extra commentary:
{
  "results": [
    {
      "reply_id": "RPL-0001",
      "buying_intent_label": "Timing / Not Now",
      "label_reason": "Defers until a later quarter and says the free plan works for now."
    }
  ]
}
Include every single reply_id from the input batch exactly once, in order.`;
