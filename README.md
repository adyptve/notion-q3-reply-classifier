# Q3 2026 Notion Outbound Email Reply Classifier

Classifies all **840** outbound email replies from `Q3 2026 Outbound Email Reply Export.csv` by commercial buying readiness using OpenRouter, attaches a short plain-English reason to every row, and runs an independent QA audit for downstream Stage 3 account ranking.

## Saved Outputs

- **All 840 labeled replies:** [`output/labeled_replies_840.csv`](./output/labeled_replies_840.csv) (original 8 columns plus `buying_intent_label`, `label_reason`, `ranking_priority`, and `recommended_action`)
- **Account-level Stage 3 rollup:** [`output/account_reply_rollup.csv`](./output/account_reply_rollup.csv) (603 unique accounts with highest intent priority and DNC opt-out flag)
- **Full QA audit report:** [`output/audit_summary.md`](./output/audit_summary.md) (**840/840** verified, **100.00%** agreement, **0** mismatches)

## Buying-Intent Label Definitions & Q3 Results (n = 840)

| Priority | Label | Count (%) | What It Means | Downstream Ranking & Rep Action |
|---:|---|---:|---|---|
| 1 | **Ready to Buy** | 66 (7.9%) | Asking directly for a quote, order form, contract, annual Business or Enterprise pricing, volume discount vs. Confluence, or steps to upgrade a live team (14 to 140 seats) with SSO. | Call first (top positive intent boost). |
| 2 | **Active Evaluation** | 198 (23.6%) | Asking product, security, compliance, migration, or comparison questions (SAML SSO/audit logs, EU data residency, teamspace permissions, Jira/Slack sync, Confluence comparison or import, trialling wiki tools). | Call second (sales/SE follow-up to clear blockers). |
| 3 | **Wrong Person / Referral** | 112 (13.3%) | Not a rejection. Sender lacks budget authority (intern, individual user, non-buyer) and forwards or redirects to the real buyer (Head of Engineering, Procurement, IT Lead, Ops Manager, Office Manager). | Keep active and multi-thread to the named buyer role. |
| 4 | **Timing / Not Now** | 202 (24.0%) | Soft deferral with no opt-out or hard no: happy on free for now, not this quarter, not a priority yet, mid-reorg, revisit after planning cycle, or budgets frozen until Q1. | Park for timed future nurture (do not call now). |
| 5 | **Not Interested / Competitor** | 85 (10.1%) | Clear commercial no (34 plain not interested) or locked into a competitor (29 consolidating on Microsoft Loop, 22 signed with Confluence). | Deprioritize for this quarter; keep separate from legal opt-out. |
| 6 | **Student / Education Inquiry** | 19 (2.3%) | Non-commercial student or school pricing questions (free Plus for clubs, student discounts, post-grad personal cost, study-group Education pricing). All 19 are university (16) or K-12 (3). | Disqualify from commercial sales; route to self-serve Education. |
| 7 | **Unsubscribe / Do Not Contact** | 89 (10.6%) | Explicit opt-out or stop-emailing request (`Unsubscribe.`, `Please remove me from this list.`, `Please stop emailing.`). | Immediate hard DNC suppression for compliance and deliverability. |
| 8 | **Out of Office / Auto-Reply** | 69 (8.2%) | Automated messages with zero buying signal: temporary OOO, travel, or leave (58) and unmonitored mailboxes (11). | Neutral (0 weight); retry temporary OOO later and drop unmonitored inboxes. |

## Key Edge Cases & QA Findings

1. **Student pricing trap isolated (19 rows):** Replies asking about free Plus for a 91-person student club or Education pricing per student use pricing keywords and team sizes, so a naive classifier puts them into Ready to Buy. Separating them into `Student / Education Inquiry` prevents non-commercial education accounts (0% conversion in Q3 workspace data) from inflating sales priority.
2. **Hard opt-outs separated from rejections (89 vs. 85 rows):** Keeping `Unsubscribe / Do Not Contact` distinct from `Not Interested / Competitor` guarantees reps never re-contact opted-out senders.
3. **Reply-level intent vs. account-level conflicts:**
   - **6 of the 66 Ready to Buy replies** came from `personal` domains requesting 22 to 56 team seats. Keeping the label tied strictly to what the reply says lets Stage 3 apply account-level domain rules cleanly.
   - **185 of 603 accounts** have 2 to 5 replies, including **7 accounts with both a Ready to Buy reply and an Unsubscribe reply** on different threads. Reply-level labeling lets Stage 3 suppress the opted-out contact without hiding an active buyer at the same account.

## How to Run Locally

Requires Node.js 20+ (zero external npm dependencies).

1. Copy `.env.example` to `.env` and add your free OpenRouter key from `https://openrouter.ai/keys`:
   ```bash
   cp .env.example .env
   ```
2. Run the classifier (batches 70 replies per call so all 840 fit cleanly inside OpenRouter's 50 requests/day free tier) and audit script:
   ```bash
   npm run all
   ```

## Project Structure

```text
.
├── .env.example                                  # Safe env template (.env is gitignored)
├── .gitignore
├── package.json
├── README.md
├── data/
│   └── Q3 2026 Outbound Email Reply Export.csv   # Raw 840-row Q3 reply export
├── src/
│   ├── csv.js                                    # Zero-dependency .env + RFC-4180 CSV helper
│   ├── taxonomy.js                               # 8-label rubric and OpenRouter system prompt
│   ├── classify.js                               # Batched, cached OpenRouter classifier with validation
│   └── audit.js                                  # Independent QA verification + Stage 3 account rollup
└── output/
    ├── labeled_replies_840.csv                   # Final 840 labeled replies + reasons
    ├── account_reply_rollup.csv                  # 603-account Stage 3 handoff summary
    └── audit_summary.md                          # Verified counts and QA audit report
```
