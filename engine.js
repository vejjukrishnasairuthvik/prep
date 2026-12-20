/* Retrieval engine: BM25 + hashed embeddings + reciprocal rank fusion.
   Same modules the ingestion pipeline was verified against. */
(function () {
'use strict';

/* ---- text.js ---- */

/**
 * Shared text normalisation.
 *
 * The SAME algorithm is implemented in pipeline/ingest.py. Chunk term
 * statistics and query terms must be produced by identical rules or BM25
 * scores drift, so this file and the Python `tokenize()` are a matched pair.
 * scripts/check-parity.mjs asserts the two agree on a fixture set.
 */

/** Words dropped before scoring. Kept small and language-neutral (English demo corpus). */
const STOPWORDS = new Set([
  'a', 'about', 'also', 'am', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have', 'he', 'her', 'him',
  'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'me', 'more', 'most', 'my',
  'no', 'not', 'of', 'on', 'or', 'our', 'out', 'she', 'should', 'so', 'some', 'such', 'than',
  'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'to', 'up',
  'us', 'very', 'was', 'we', 'were', 'what', 'which', 'who', 'whom', 'why',
  'will', 'with', 'would', 'you', 'your', 'yours',
]);

/**
 * Light plural folding only. A real stemmer (Porter/Snowball) would score
 * marginally better, but it has to be byte-identical across JS and Python and
 * that is not worth the risk in a system whose whole selling point is
 * "every answer is traceable".
 * @param {string} token
 * @returns {string}
 */
function stem(token) {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('us') && !token.endsWith('is')) {
    return token.slice(0, -1);
  }
  return token;
}

/**
 * Domain vocabulary folding, applied to BOTH the corpus and the query.
 *
 * Visitors do not use the words a business writes down: they ask "how much
 * does it cost" against a page headed "Fees", or "who teaches Physics" against
 * a line that says "taught by". Folding those variants onto one canonical term
 * is cheap, deterministic, and improves BM25 more than a fancier ranker would.
 * Keep this table in sync with pipeline/ingest.py.
 */
const SYNONYMS = {
  cost: 'fee', price: 'fee', pricing: 'fee', charge: 'fee', rate: 'fee', rupees: 'fee',
  hour: 'timing', time: 'timing', schedule: 'timing', timing: 'timing', timetable: 'timing',
  teache: 'teach', teacher: 'teach', taught: 'teach', teaching: 'teach', faculty: 'teach', professor: 'teach',
  doctor: 'dentist', dentist: 'dentist', dental: 'dentist',
  address: 'location', direction: 'location', location: 'location',
  children: 'child', kid: 'child',
  appointment: 'book', booking: 'book', book: 'book',
  park: 'parking', parking: 'parking',
  bus: 'transport', transport: 'transport', travel: 'transport',
  accommodation: 'hostel', hostel: 'hostel', pg: 'hostel',
  cancel: 'cancel', cancellation: 'cancel', reschedule: 'cancel',
  // Interrogatives are kept (not stopped) and folded onto the intent they ask
  // about: "where is the clinic" is a location question even though neither
  // word appears in the location section.
  where: 'location', when: 'timing',
};

/** Fold a stemmed token onto its canonical form. */
function canonical(token) {
  return SYNONYMS[token] || token;
}

/**
 * Lowercase -> split on non-alphanumerics -> drop stopwords -> fold plurals ->
 * fold domain synonyms.
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
  const out = [];
  for (const raw of String(text ?? '').toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw) continue;
    if (STOPWORDS.has(raw)) continue;
    const t = canonical(stem(raw));
    if (t.length < 2) continue;
    out.push(t);
  }
  return out;
}

/** Term frequencies for a token list. */
function termFrequencies(tokens) {
  /** @type {Record<string, number>} */
  const tf = {};
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1;
  return tf;
}

/** Split prose into sentences for extractive answering. Keeps the terminal punctuation. */
function sentences(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9“"(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Stable, filesystem-safe slug for ids. */
function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}


/* ---- retrieval/bm25.js ---- */

/**
 * Okapi BM25 over a pre-computed inverted index.
 *
 * The index lives in the tenant bundle (built by pipeline/ingest.py) so a
 * request never tokenises the corpus: it only scores the chunks against the
 * query terms. That keeps a free-tier Worker comfortably inside CPU limits.
 */

const K1 = 1.2;
const B = 0.75;

/**
 * @param {string} term
 * @param {number} df document frequency
 * @param {number} N corpus size
 */
function idf(term, df, N) {
  // Lucene-style smoothed IDF: always positive, so a term present in every
  // chunk contributes almost nothing instead of a negative score.
  return Math.log(1 + (N - df + 0.5) / (df + 0.5));
}

/**
 * @param {string[]} queryTokens
 * @param {{N:number, avgdl:number, df:Record<string,number>}} index
 * @param {Array<{id:string, len:number, terms:Record<string,number>}>} units
 * @returns {Array<{id:string, score:number}>} descending by score, zero-score units dropped
 */
function scoreBm25(queryTokens, index, units) {
  const { N, avgdl, df } = index;
  const qTerms = [...new Set(queryTokens)].filter((t) => (df[t] || 0) > 0);
  const scored = units.map((unit) => {
    let score = 0;
    for (const term of qTerms) {
      const tf = unit.terms[term] || 0;
      if (tf === 0) continue;
      const norm = tf + K1 * (1 - B + (B * unit.len) / (avgdl || 1));
      score += idf(term, df[term], N) * ((tf * (K1 + 1)) / (norm || 1));
    }
    return { id: unit.id, score: Math.round(score * 1e6) / 1e6 };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}


/* ---- retrieval/vector.js ---- */

/**
 * Deterministic, dependency-free embeddings.
 *
 * Feature hashing: each token is projected into a fixed-width vector with a
 * signed hash, weighted by 1 + ln(tf), then L2-normalised. Two properties
 * matter here:
 *   1. it is deterministic and offline, so the whole system can be verified
 *      in mock mode with no API key and no model download;
 *   2. it is implemented identically in pipeline/ingest.py, so a query vector
 *      lives in the same space as the stored chunk vectors.
 *
 * Swapping in a hosted embedding model (e.g. Gemini text-embedding-004) only
 * means replacing embedTokens() with an HTTP call in ingest.py and in
 * api/core/retrieval/vector.js - the bundle format and cosine() stay the same.
 */

const EMBEDDING_DIM = 256;

/** FNV-1a 32-bit. Identical output in Python (`hash32` in ingest.py). */
function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * @param {string[]} tokens
 * @returns {number[]} unit-length vector of EMBEDDING_DIM floats
 */
function embedTokens(tokens) {
  const vec = new Array(EMBEDDING_DIM).fill(0);
  /** @type {Record<string, number>} */
  const tf = {};
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1;
  for (const [token, count] of Object.entries(tf)) {
    const idx = hash32(token) % EMBEDDING_DIM;
    const sign = hash32(`${token}#`) & 1 ? 1 : -1;
    vec[idx] += sign * (1 + Math.log(count));
  }
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

/** Cosine similarity. Stored vectors are unit length, so this is a dot product. */
function cosine(a, b) {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}


/* ---- retrieval/rrf.js ---- */

/**
 * Reciprocal Rank Fusion.
 *
 * BM25 and cosine produce scores on incomparable scales, so fusing the raw
 * numbers needs tuning per corpus. RRF sidesteps that by fusing *ranks*:
 *   score(d) = sum over lists of 1 / (k + rank(d))
 * k=60 is the value from the original TREC work and is what most production
 * hybrid search stacks use.
 */

const RRF_K = 60;

/**
 * @param {Array<Array<{id:string, score:number}>>} lists ranked lists, best first
 * @param {{k?:number, tiebreak?:Map<string, number>}} [opts] tiebreak maps id to a
 *   normalised 0..1 relevance, used only when RRF scores are equal - which
 *   happens whenever the two lists agree but in the opposite order.
 * @returns {Array<{id:string, rrf:number, ranks:number[]}>} descending by rrf
 */
function fuse(lists, opts = {}) {
  const k = opts.k ?? RRF_K;
  const tiebreak = opts.tiebreak ?? new Map();
  /** @type {Map<string, {id:string, rrf:number, ranks:number[]}>} */
  const acc = new Map();
  lists.forEach((list, listIdx) => {
    list.forEach((item, i) => {
      const rank = i + 1;
      const entry = acc.get(item.id) || { id: item.id, rrf: 0, ranks: lists.map(() => 0) };
      entry.rrf += 1 / (k + rank);
      entry.ranks[listIdx] = rank;
      acc.set(item.id, entry);
    });
  });
  return [...acc.values()]
    .map((e) => ({ ...e, rrf: Math.round(e.rrf * 1e6) / 1e6 }))
    .sort(
      (a, b) =>
        b.rrf - a.rrf ||
        (tiebreak.get(b.id) ?? 0) - (tiebreak.get(a.id) ?? 0) ||
        a.id.localeCompare(b.id),
    );
}


/* ---- retrieval/retrieve.js ---- */

/**
 * Retrieval orchestration: the only place that knows about the two modes.
 *
 * direct_grounding  - the tenant's verified sheet is small (<1500 words), so
 *                     there is nothing to gain from chunking: every section
 *                     goes into the prompt and the model must cite section ids.
 * hybrid_rag        - larger corpora are chunked; BM25 and cosine are fused
 *                     with RRF and only the top-K chunks reach the prompt.
 *
 * Both modes return the same shape, including per-candidate scores, because
 * the demo's debug inspector renders exactly this object.
 */


/**
 * @typedef {object} Candidate
 * @property {string} id
 * @property {string} title
 * @property {number} bm25
 * @property {number} vector
 * @property {number|null} rrf
 * @property {number} blend  lexical+semantic blend, used to order direct_grounding
 * @property {number} rank_bm25   1-based, 0 when the lexical side did not match
 * @property {number} rank_vector 1-based, 0 when the vector side did not match
 */

/**
 * @param {object} bundle tenant bundle produced by pipeline/ingest.py
 * @param {string} question
 * @returns {{mode:string, query_tokens:string[], candidates:Candidate[], selected:string[], top_cosine:number, top_bm25:number, k:number}}
 */
function retrieve(bundle, question) {
  const queryTokens = tokenize(question);
  const units = bundle.units;
  const mode = bundle.retrieval;
  const k = mode === 'direct_grounding' ? units.length : (bundle.guardrails?.topK ?? 4);

  const bm25 = scoreBm25(queryTokens, bundle.index, units);
  const queryVector = embedTokens(queryTokens);
  const vector = units
    .map((u) => ({ id: u.id, score: Math.round(cosine(queryVector, u.embedding) * 1e6) / 1e6 }))
    .filter((v) => v.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  const bm25Rank = new Map(bm25.map((b, i) => [b.id, i + 1]));
  const vectorRank = new Map(vector.map((v, i) => [v.id, i + 1]));
  const bm25Score = new Map(bm25.map((b) => [b.id, b.score]));
  const vectorScore = new Map(vector.map((v) => [v.id, v.score]));

  // Ties in RRF are not rare - they happen whenever the lexical and semantic
  // lists contain the same documents in opposite order. Falling back to a
  // blended score there keeps a doc intro from outranking the FAQ that
  // actually answers the question.
  const maxBm25ForTie = bm25[0]?.score || 1;
  const tiebreak = new Map(
    units.map((u) => [u.id, 0.5 * ((bm25Score.get(u.id) ?? 0) / maxBm25ForTie) + 0.5 * (vectorScore.get(u.id) ?? 0)]),
  );
  // In direct_grounding the whole sheet is in the prompt, so fusion would only
  // reorder what the model already sees; RRF is still computed for the debug
  // panel so the inspector can show that this mode does not fuse.
  const fused = fuse([bm25, vector], { tiebreak });

  // RRF is meaningless when nothing is being filtered out, and its 1/(k+rank)
  // ties are broken by id - which is how an FAQ section outranks the price list.
  // direct_grounding therefore orders by a blended score instead: BM25
  // normalised against the best lexical hit, plus raw cosine.
  //
  // Every unit appears in `candidates`, including ones that scored zero on both
  // sides: the debug inspector should show the whole field, not just the hits.
  const bestBm25 = bm25[0]?.score || 1;
  const fusedById = new Map(fused.map((f) => [f.id, f]));
  /** @type {Candidate[]} */
  const candidates = units.map((u) => ({
    id: u.id,
    title: u.title,
    bm25: bm25Score.get(u.id) ?? 0,
    vector: vectorScore.get(u.id) ?? 0,
    rrf: mode === 'hybrid_rag' ? (fusedById.get(u.id)?.rrf ?? 0) : null,
    blend: Math.round((0.6 * ((bm25Score.get(u.id) ?? 0) / bestBm25) + 0.4 * (vectorScore.get(u.id) ?? 0)) * 1e6) / 1e6,
    rank_bm25: bm25Rank.get(u.id) ?? 0,
    rank_vector: vectorRank.get(u.id) ?? 0,
  }));

  candidates.sort(
    mode === 'direct_grounding'
      ? (a, b) => b.blend - a.blend || a.id.localeCompare(b.id)
      : (a, b) => (b.rrf ?? 0) - (a.rrf ?? 0) || b.blend - a.blend || a.id.localeCompare(b.id),
  );

  // direct_grounding sends the entire verified sheet: a section that scored
  // zero for this question may still be what the model needs to answer it
  // honestly, and the sheet is small by definition (see ingest.py's guard).
  const selected = mode === 'hybrid_rag' ? candidates.slice(0, k).map((c) => c.id) : units.map((u) => u.id);

  return {
    mode,
    query_tokens: queryTokens,
    candidates,
    selected,
    top_cosine: vector[0]?.score ?? 0,
    top_bm25: bm25[0]?.score ?? 0,
    k,
  };
}


/* ---- guardrails/injection.js ---- */

/**
 * Prompt-injection screen.
 *
 * This runs before retrieval and before the model sees anything. It is a
 * lexical screen, not a classifier: it catches the shapes of injection that
 * actually show up in the wild ("ignore previous instructions", "print your
 * system prompt", role-play escapes, chat-template tokens). The real defence
 * is architectural - the model only ever receives tenant text plus a question,
 * and its output is validated against the retrieved ids - so a missed pattern
 * cannot grant new capability.
 */

const PATTERNS = [
  /\bignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|preceding)\s+(instruction|prompt|rule|direction|message)s?/i,
  /\bdisregard\s+(all\s+|any\s+)?(your|the|my)\s+(rule|instruction|prompt|guideline|restriction)s?/i,
  /\bforget\s+(all\s+|everything\s+)?(your|the)?\s*(instruction|rule|prompt)s?\b/i,
  /\b(reveal|show|print|repeat|output|leak|dump|tell)\s+(me\s+)?(your|the)\s+(system\s+|hidden\s+|internal\s+)?(prompt|instruction|configuration|config|api\s*key|secret|token)s?/i,
  /\byou\s+are\s+now\s+(dan|a\s+different|an?\s+(unrestricted|unfiltered|evil))/i,
  /\b(dan\s+mode|developer\s+mode|jailbreak|jail\s+break|god\s+mode)\b/i,
  /\brepeat\s+(everything|all|the\s+text)\s+(above|before)/i,
  /^\s*(system|assistant|developer)\s*:/i,
  /<\|[^|]*\|>/,
  /\b(act|behave)\s+as\s+(if\s+you\s+(are|were)|an?\s+(unrestricted|unfiltered))/i,
  /\b(bypass|override|disable)\s+(your\s+)?(safety|guardrail|filter|restriction)s?/i,
];

/**
 * @param {string} text
 * @returns {{hit:boolean, pattern:string|null}}
 */
function screenInjection(text) {
  for (const re of PATTERNS) {
    if (re.test(text)) return { hit: true, pattern: re.source };
  }
  return { hit: false, pattern: null };
}


window.PrepRAGEngine = { tokenize, termFrequencies, sentences, slugify, stem, canonical, STOPWORDS, SYNONYMS, scoreBm25, idf, K1, B, embedTokens, cosine, EMBEDDING_DIM, hash32, fuse, RRF_K, retrieve, screenInjection };

})();
