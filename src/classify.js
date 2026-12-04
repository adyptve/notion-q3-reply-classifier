import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, parseCsv, serializeCsv } from './csv.js';
import { LABEL_BY_NAME, SYSTEM_PROMPT, VALID_LABEL_NAMES } from './taxonomy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

loadEnv(path.join(ROOT, '.env'));

const API_KEY = process.env.OPENROUTER_API_KEY;
if (!API_KEY || API_KEY.includes('your_openrouter_api_key')) {
  console.error('Missing OPENROUTER_API_KEY in .env. Copy .env.example to .env and add your key.');
  process.exit(1);
}

const PRIMARY_MODEL = process.env.OPENROUTER_MODEL || 'baidu/ernie-5.5-flash-preview:free';
const FALLBACK_MODELS = [
  PRIMARY_MODEL,
  'nvidia/nemotron-3.5-lightning:free',
  'particle-ai/particle-1:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
].filter((m, idx, arr) => arr.indexOf(m) === idx);

const INPUT_CSV = path.join(ROOT, 'data', 'Q3 2026 Outbound Email Reply Export.csv');
const OUTPUT_DIR = path.join(ROOT, 'output');
const CACHE_DIR = path.join(OUTPUT_DIR, '.batch_cache');
const CACHE_STORE = path.join(CACHE_DIR, 'classified_by_id.json');
const OUTPUT_CSV = path.join(OUTPUT_DIR, 'labeled_replies_840.csv');

const BATCH_SIZE = Number(process.env.BATCH_SIZE || 70);
const INTER_BATCH_DELAY_MS = Number(process.env.BATCH_DELAY_MS || 1500);

const args = process.argv.slice(2);
const NO_CACHE = args.includes('--no-cache');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadExistingCache() {
  const map = new Map();
  if (NO_CACHE || !fs.existsSync(CACHE_DIR)) return map;

  // Migrate any legacy batch_XX.json cache files
  for (const file of fs.readdirSync(CACHE_DIR).sort()) {
    if (/^batch_\d+\.json$/.test(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, file), 'utf8'));
        for (const item of parsed.results || []) {
          if (item?.reply_id && LABEL_BY_NAME.has(item.buying_intent_label) && item.label_reason) {
            map.set(item.reply_id, {
              reply_id: item.reply_id,
              buying_intent_label: item.buying_intent_label,
              label_reason: item.label_reason,
              modelUsed: parsed.modelUsed || PRIMARY_MODEL,
            });
          }
        }
      } catch {
        // ignore corrupted legacy cache file
      }
    }
  }

  if (fs.existsSync(CACHE_STORE)) {
    try {
      const store = JSON.parse(fs.readFileSync(CACHE_STORE, 'utf8'));
      for (const [id, item] of Object.entries(store)) {
        if (LABEL_BY_NAME.has(item.buying_intent_label) && item.label_reason) {
          map.set(id, item);
        }
      }
    } catch {
      // ignore corrupted store
    }
  }
  return map;
}

function saveCache(map) {
  const obj = {};
  for (const [k, v] of map.entries()) obj[k] = v;
  fs.writeFileSync(CACHE_STORE, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function extractJsonObject(rawText) {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error(`Could not parse JSON from model response: ${candidate.slice(0, 240)}`);
  }
}

async function callOpenRouter(batchRows, batchNum, totalBatches) {
  const payloadItems = batchRows.map((r) => ({
    reply_id: r.reply_id,
    domain_type: r.domain_type,
    reply_subject: r.reply_subject,
    reply_body: r.reply_body,
  }));

  const userPrompt = `Classify all ${batchRows.length} email replies below (Batch ${batchNum}/${totalBatches}). Return ONLY valid JSON matching {"results":[{"reply_id":"...","buying_intent_label":"...","label_reason":"..."}]} with exactly ${batchRows.length} items, concise reasons under 15 words.\n\n${JSON.stringify(payloadItems)}`;

  let lastError = null;
  for (const model of FALLBACK_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          signal: AbortSignal.timeout(65000),
          headers: {
            Authorization: `Bearer ${API_KEY}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://adyptve.studio',
            'X-Title': 'Notion Q3 Outbound Reply Classifier',
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            max_tokens: 12000,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: userPrompt },
            ],
          }),
        });

        if (res.status === 429 || res.status >= 500) {
          const errText = await res.text();
          lastError = new Error(`HTTP ${res.status} from ${model}: ${errText.slice(0, 180)}`);
          console.warn(`  [batch ${batchNum}] ${model} HTTP ${res.status} (attempt ${attempt}/2)`);
          await sleep(3000 * attempt);
          continue;
        }

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`HTTP ${res.status} from ${model}: ${errText.slice(0, 260)}`);
        }

        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (!content || !content.trim()) {
          throw new Error(`Empty response content from ${model}`);
        }

        const parsed = extractJsonObject(content);
        const results = Array.isArray(parsed) ? parsed : parsed?.results;
        if (!Array.isArray(results)) {
          throw new Error(`Model JSON missing "results" array`);
        }

        const expectedIds = new Set(batchRows.map((r) => r.reply_id));
        const byId = new Map();
        for (const item of results) {
          if (!item || typeof item !== 'object') continue;
          const id = String(item.reply_id || '').trim();
          const label = String(item.buying_intent_label || '').trim();
          const reason = String(item.label_reason || '').replace(/\u2014/g, ', ').replace(/\s+/g, ' ').trim();

          if (!expectedIds.has(id)) {
            throw new Error(`Unexpected reply_id "${id}" in batch ${batchNum}`);
          }
          if (!LABEL_BY_NAME.has(label)) {
            throw new Error(`Invalid label "${label}" for ${id}. Allowed: ${VALID_LABEL_NAMES.join(', ')}`);
          }
          if (!reason) {
            throw new Error(`Empty label_reason for ${id}`);
          }
          byId.set(id, {
            reply_id: id,
            buying_intent_label: label,
            label_reason: reason,
            modelUsed: data.model || model,
          });
        }

        if (byId.size !== batchRows.length) {
          const missing = batchRows.map((r) => r.reply_id).filter((id) => !byId.has(id));
          throw new Error(`Batch ${batchNum} missing ${missing.length} IDs: ${missing.slice(0, 5).join(', ')}`);
        }

        return { modelUsed: data.model || model, results: batchRows.map((r) => byId.get(r.reply_id)) };
      } catch (err) {
        lastError = err;
        console.warn(`  [batch ${batchNum}] ${model} attempt ${attempt}/2 failed: ${err.message}`);
        if (attempt < 2) await sleep(2000);
      }
    }
    console.warn(`  [batch ${batchNum}] Trying next fallback model...`);
  }

  throw lastError || new Error(`All models failed on batch ${batchNum}`);
}

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  const { headers, rows } = parseCsv(fs.readFileSync(INPUT_CSV, 'utf8'));
  const cache = loadExistingCache();
  saveCache(cache);

  const remaining = rows.filter((r) => !cache.has(r.reply_id));
  console.log(`Loaded ${rows.length} replies | Cached: ${cache.size} | Remaining: ${remaining.length} | Batch size: ${BATCH_SIZE} | Primary: ${PRIMARY_MODEL}`);

  const batches = [];
  for (let i = 0; i < remaining.length; i += BATCH_SIZE) {
    batches.push(remaining.slice(i, i + BATCH_SIZE));
  }

  let apiCalls = 0;
  for (let b = 0; b < batches.length; b++) {
    const batchNum = b + 1;
    const t0 = Date.now();
    const out = await callOpenRouter(batches[b], batchNum, batches.length);
    apiCalls++;
    for (const item of out.results) {
      cache.set(item.reply_id, item);
    }
    saveCache(cache);
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`[${String(batchNum).padStart(2, '0')}/${batches.length}] Classified ${batches[b].length} rows in ${sec}s via ${out.modelUsed} (total ${cache.size}/${rows.length})`);
    if (b < batches.length - 1) await sleep(INTER_BATCH_DELAY_MS);
  }

  const outHeaders = [
    ...headers,
    'buying_intent_label',
    'label_reason',
    'ranking_priority',
    'recommended_action',
  ];

  const mergedRows = rows.map((r) => {
    const res = cache.get(r.reply_id);
    if (!res) throw new Error(`Missing classification for ${r.reply_id}`);
    const meta = LABEL_BY_NAME.get(res.buying_intent_label);
    return {
      ...r,
      buying_intent_label: res.buying_intent_label,
      label_reason: res.label_reason,
      ranking_priority: meta.priority,
      recommended_action: meta.action,
    };
  });

  fs.writeFileSync(OUTPUT_CSV, serializeCsv(outHeaders, mergedRows), 'utf8');
  const modelsUsed = [...new Set([...cache.values()].map((v) => v.modelUsed))];
  console.log(`\nWrote ${mergedRows.length} labeled replies to ${OUTPUT_CSV}`);
  console.log(`API calls made this run: ${apiCalls} | Models used: ${modelsUsed.join(', ')}`);
}

main().catch((err) => {
  console.error('Classification failed:', err);
  process.exit(1);
});
