# Notion Q3 2026 PLG Reply Classifier & SDR Call List

Scores all 1,200 flagged Notion free workspaces from Q3 2026, classifies all 840 outbound email replies by buying intent, and turns both into a ranked SDR call list and lookup dashboard.

## Deliverables

- **Ranked Call List CSV (1,200 rows):** [`ranked_call_list.csv`](./ranked_call_list.csv)
- **Shared Google Sheet:** [Open ranked_call_list](https://docs.google.com/spreadsheets/d/16UdmYOzeUaXuewI2iCBj36ehWuHE5qGm9BHcSibHccU/edit?usp=drivesdk)
- **SDR Call List Dashboard:** [`dashboard/index.html`](./dashboard/index.html)
- **Paying Account Lookup Screenshot (`ACC-10415`):** [`dashboard/paying_account_lookup_ACC-10415.png`](./dashboard/paying_account_lookup_ACC-10415.png)
- **Dashboard Prompt Note:** [`dashboard/PROMPT_NOTE.md`](./dashboard/PROMPT_NOTE.md)
- **Labeled Email Replies (840 rows):** [`output/labeled_replies_840.csv`](./output/labeled_replies_840.csv)
- **Reply QA Audit Summary:** [`output/audit_summary.md`](./output/audit_summary.md) (840/840 verified, 100.00% agreement)

## Scoring & Band Rules

- **Workspace score (0-100):** Uses only `company_domain_seats` (35), `weekly_active_users` (25), `integrations_connected` (15), `pricing_page_visits_30d` (15), and `teamspaces` (10). Excludes `total_members` and all post-conversion columns (`converted_to_paid`, `converted_plan`, `conversion_date`) to prevent education inflation and data leakage.
- **Hard gates:** Every `university`, `k12_school`, and `personal` workspace is gated to score `0` and routed to `Nurture`.
- **Base bands:** Ranks 1-100 -> `Call first`, ranks 101-400 -> `Call this week`, ranks 401-1200 -> `Nurture`.
- **Reply shifts & operational routing:** `Ready to Buy` and `Active Evaluation` move eligible company accounts up one band; `Not Interested / Competitor` moves them down one band; `Unsubscribe / Do Not Contact` locks accounts into `Do Not Contact` (skipped by the `Call now: 80-100` filter); already-paying customers move out of cold-call bands into `Customer handoff` so reps spend first calls on unconverted teams.
- **Final counts:** `Call first` (88), `Call this week` (252), `Nurture` (718), `Customer handoff` (54), `Do Not Contact` (88). Top 100 by score: 100 company, 0 university, 0 K-12, 0 personal, and 49 of the 60 paid conversions.

## Email Reply Taxonomy (n = 840)

| Priority | Label | Count (%) | Rep Action |
|---:|---|---:|---|
| 1 | Ready to Buy | 66 (7.9%) | Move up one band; call first |
| 2 | Active Evaluation | 198 (23.6%) | Move up one band; follow up |
| 3 | Wrong Person / Referral | 112 (13.3%) | Multi-thread to named buyer |
| 4 | Timing / Not Now | 202 (24.0%) | Keep in timed nurture |
| 5 | Not Interested / Competitor | 85 (10.1%) | Move down one band |
| 6 | Student / Education Inquiry | 19 (2.3%) | Route to self-serve Education |
| 7 | Unsubscribe / Do Not Contact | 89 (10.6%) | Hard suppression (`Do Not Contact`) |
| 8 | Out of Office / Auto-Reply | 69 (8.2%) | Neutral; retry later |

## Run Locally

Requires Node.js 20+ (no external packages).

```bash
# Rebuild ranked_call_list.csv and dashboard/data.js
node src/build_ranked_call_list.js
node src/build_dashboard_data.js

# Serve the call list dashboard locally at http://127.0.0.1:8765
node src/serve_dashboard.js
```
