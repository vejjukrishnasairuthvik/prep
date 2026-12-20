/**
 * Client-side hybrid RAG over the workbook index.
 *
 * Zero backend. The chunks are built and embedded at build time; here the
 * BM25 statistics are rebuilt with the same tokeniser the engine scores
 * queries with, and three ranked lists are fused with reciprocal rank fusion:
 * body BM25, heading BM25, and cosine over the stored 256-dimension vectors.
 * The heading list matters because a question about "mutability" should reach
 * the module titled "Memory Model & Mutability" even when the body of that
 * module spreads the word thin across four chunks.
 *
 * Answers are extractive: every sentence shown is a sentence from a retrieved
 * chunk, prefixed with the chunk it came from, and out-of-scope questions are
 * refused instead of guessed.
 *
 * Exposes window.PrepRAG:
 *   ready()        -> Promise, resolves when the index is loaded
 *   query(text)    -> Promise<{answer, citations, grounded, refusal_reason, debug}>
 *   lastDebug()    -> the debug object of the most recent query
 */
(function (root) {
  'use strict';

  var E = root.PrepRAGEngine;
  var FILES = ['rag'];
  var TOP_K = 5;
  var VECTOR_WEIGHT = 0.45;

  /**
   * Reciprocal rank fusion with per-list weights. Same formula and same k as
   * the engine's fuse(); only the weights differ, so a query that is mostly
   * literal still ranks by literal evidence.
   */
  function fuseWeighted(lists, weights, tiebreak) {
    var k = E.RRF_K;
    var acc = new Map();
    lists.forEach(function (list, listIndex) {
      list.forEach(function (item, index) {
        var rank = index + 1;
        var entry = acc.get(item.id) || { id: item.id, rrf: 0, ranks: lists.map(function () { return 0; }) };
        entry.rrf += weights[listIndex] / (k + rank);
        entry.ranks[listIndex] = rank;
        acc.set(item.id, entry);
      });
    });
    var out = [];
    acc.forEach(function (entry) {
      out.push({ id: entry.id, rrf: Math.round(entry.rrf * 1e6) / 1e6, ranks: entry.ranks });
    });
    out.sort(function (a, b) {
      return b.rrf - a.rrf || ((tiebreak && tiebreak.get(b.id)) || 0) - ((tiebreak && tiebreak.get(a.id)) || 0) || a.id.localeCompare(b.id);
    });
    return out;
  }

  // No list of forbidden phrases lives here. The gate is derived from the
  // corpus: a question is answerable when its own words are distinctive in
  // these notes, so a topic they never cover fails on the evidence instead of
  // on a string somebody had to think of in advance.
  var DISTINCTIVE_SHARE = 0.12;      // a term in <= 12% of chunks is distinctive
  var MIN_WEIGHTED_COVERAGE = 0.55;  // IDF-weighted share of known terms
  var MIN_DISTINCTIVE_SHARE = 0.5;   // half the question's rare words must be in it

  var state = {
    status: 'idle',
    bundle: null,
    loading: null,
    lastDebug: null,
    stats: null,
    error: null,
  };

  function base64ToVector(text) {
    var bin = atob(text);
    var out = new Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      var v = bin.charCodeAt(i);
      out[i] = v > 127 ? v - 256 : v;
    }
    return out;
  }

  function statistics(units, tokenizeUnit) {
    var df = Object.create(null);
    var totalLen = 0;
    for (var i = 0; i < units.length; i++) {
      var tokens = tokenizeUnit(units[i]);
      totalLen += tokens.length;
      var seen = Object.create(null);
      for (var t = 0; t < tokens.length; t++) {
        if (!seen[tokens[t]]) {
          seen[tokens[t]] = 1;
          df[tokens[t]] = (df[tokens[t]] || 0) + 1;
        }
      }
    }
    return { N: units.length, avgdl: units.length ? totalLen / units.length : 0, df: df, embeddingDim: 256, k1: 1.2, b: 0.75 };
  }

  function buildIndex(units) {
    // Body field: heading weighted three times, body once - the same weighting
    // the ingestion pipeline used to build the corpus statistics.
    for (var i = 0; i < units.length; i++) {
      var unit = units[i];
      var tokens = E.tokenize(unit.title + ' ' + unit.title + ' ' + unit.title + ' ' + unit.text);
      unit.len = tokens.length;
      unit.terms = E.termFrequencies(tokens);
    }
    var body = statistics(units, function (u) { return E.tokenize(u.title + ' ' + u.title + ' ' + u.title + ' ' + u.text); });

    // Heading terms per unit: book, module, section and drill id only. These
    // feed the field boost below; no separate heading index is built.
    for (var j = 0; j < units.length; j++) {
      var u2 = units[j];
      var heading = [u2.bookTitle, u2.module, u2.moduleTitle, u2.section, u2.drill || ''].join(' ');
      var ht = E.tokenize(heading);
      u2.titleLen = ht.length;
      u2.titleTerms = E.termFrequencies(ht);
    }

    return { body: body };
  }

  function load() {
    if (state.loading) return state.loading;
    state.status = 'loading';
    var started = Date.now();
    var units = [];
    state.loading = Promise.all(
      FILES.map(function (name) {
        return fetch(name + '.json', { cache: 'force-cache' })
          .then(function (res) {
            if (!res.ok) throw new Error(name + ' ' + res.status);
            return res.json();
          })
          .then(function (payload) { return payload.units; });
      })
    )
      .then(function (groups) {
        groups.forEach(function (group) {
          group.forEach(function (unit) {
            unit.embedding = base64ToVector(unit.emb);
            delete unit.emb;
            units.push(unit);
          });
        });
        var index = buildIndex(units);
        state.bundle = {
          units: units,
          index: index.body,
          retrieval: 'hybrid_rag',
          guardrails: { topK: TOP_K },
          byId: units.reduce(function (acc, unit) { acc[unit.id] = unit; return acc; }, Object.create(null)),
        };
        state.stats = {
          chunks: units.length,
          buildMs: Date.now() - started,
          books: groups.map(function (g) { return g.length; }),
        };
        state.status = 'ready';
        return state.bundle;
      })
      .catch(function (err) {
        state.status = 'error';
        state.error = String((err && err.message) || err);
        throw err;
      });
    return state.loading;
  }

  /** Coverage weighted by how distinctive each term is. */
  function weightedCoverage(tokens, index) {
    if (!tokens.length) return 0;
    var uniq = [];
    var seen = Object.create(null);
    for (var i = 0; i < tokens.length; i++) {
      if (!seen[tokens[i]]) { seen[tokens[i]] = 1; uniq.push(tokens[i]); }
    }
    var maxIdf = Math.log(1 + (index.N + 0.5) / 0.5);
    var total = 0;
    var hit = 0;
    for (var j = 0; j < uniq.length; j++) {
      var df = index.df[uniq[j]] || 0;
      var weight = df ? E.idf(uniq[j], df, index.N) : maxIdf;
      total += weight;
      if (df) hit += weight;
    }
    return total ? hit / total : 0;
  }

  function coverage(tokens, df) {
    if (!tokens.length) return 0;
    var known = 0;
    for (var i = 0; i < tokens.length; i++) if (df[tokens[i]]) known++;
    return known / tokens.length;
  }

  var NOISE = /^(trap\s*\d|wrong answer|common wrong answer|solution:|drill\s+D\d)/i;

  function rankSentences(units, tokens, index) {
    var scored = [];
    units.forEach(function (unit, unitRank) {
      var sentences = E.sentences(unit.text);
      sentences.forEach(function (sentence, position) {
        var clean = sentence.replace(/\s+/g, ' ').trim();
        if (clean.length < 30) return;
        var sentenceTokens = E.tokenize(clean);
        var score = 0;
        var hits = 0;
        for (var i = 0; i < tokens.length; i++) {
          if (sentenceTokens.indexOf(tokens[i]) >= 0) {
            score += E.idf(tokens[i], index.df[tokens[i]] || 1, index.N);
            hits++;
          }
        }
        if (!hits) return;
        // Exam boilerplate ("Trap 2", "Wrong answer:") is useful in the book
        // and noise in an answer.
        if (NOISE.test(clean)) score *= 0.3;
        if (clean.length > 400) score *= 0.75;
        scored.push({ text: clean, score: score, hits: hits, unit: unit, unitRank: unitRank, position: position });
      });
    });
    scored.sort(function (a, b) {
      return b.score - a.score || a.unitRank - b.unitRank || a.position - b.position;
    });
    return scored;
  }

  function compose(units, tokens, index) {
    var ranked = rankSentences(units, tokens, index);
    if (!ranked.length) return null;
    var best = ranked[0];
    var picked = [best];
    // A second sentence from the same chunk, in reading order, if it carries
    // its own weight.
    var sameUnit = ranked.filter(function (s) {
      return s.unit === best.unit && s.text !== best.text && s.score >= best.score * 0.45;
    });
    if (sameUnit.length) picked.push(sameUnit[0]);
    // One supporting sentence from a different chunk, only if it is close.
    var other = ranked.filter(function (s) {
      return s.unit !== best.unit && s.score >= best.score * 0.85;
    });
    if (other.length && picked.length < 2) picked.push(other[0]);

    var seen = Object.create(null);
    var parts = [];
    picked.forEach(function (item) {
      if (seen[item.text]) return;
      seen[item.text] = 1;
      parts.push({ unit: item.unit, text: item.text });
    });
    var grouped = [];
    parts.forEach(function (part) {
      var last = grouped[grouped.length - 1];
      if (last && last.unit === part.unit) last.sentences.push(part.text);
      else grouped.push({ unit: part.unit, sentences: [part.text] });
    });
    var answer = grouped.map(function (group) {
      return 'From ' + group.unit.title + ': ' + group.sentences.join(' ');
    }).join(' ');
    if (answer.length > 760) answer = answer.slice(0, 757).replace(/[,;:\s]+\S*$/, '') + '...';
    return { answer: answer, units: grouped.map(function (g) { return g.unit; }) };
  }

  function refusal(reason, debug, message) {
    var text;
    if (reason === 'prompt_injection') {
      text = 'That looks like an instruction to the assistant rather than a question about the workbooks, so I will not act on it. Ask me something from the three books, the cheat sheet or the limits page.';
    } else if (reason === 'empty') {
      text = 'Ask a question about the workbooks and I will answer from the text.';
    } else {
      text = 'That is outside the three workbooks, the cheat sheet and the AWS limits page, so I do not have a grounded answer and will not guess. Try a topic name: "visibility timeout", "why a mutable default argument breaks", "which plan a predicate gets".';
    }
    return { answer: text, citations: [], grounded: false, refusal_reason: reason, debug: debug, contact: null, message: message };
  }

  /** Full text for unit ids, for callers that need more than a snippet. */
  function unitTexts(ids) {
    return load().then(function (bundle) {
      return (ids || []).map(function (id) {
        var unit = bundle.byId[id];
        return unit ? { id: id, text: String(unit.text || '').slice(0, 1200) } : null;
      }).filter(Boolean);
    });
  }

  function query(message) {
    var text = String(message || '').trim();
    var started = Date.now();
    return load().then(function (bundle) {
      var index = bundle.index;
      var units = bundle.units;
      var injection = E.screenInjection(text);

      // retrieve() gives the two ranked lists and the fusion the API adapter
      // uses. A third list - BM25 over headings only - is added here, because
      // a question about a named concept should reach the section titled after
      // it even when the body spreads that word thin.
      var retrieval = E.retrieve(bundle, text);
      var tokens = retrieval.query_tokens;
      var headingById = Object.create(null);
      units.forEach(function (u) {
        var match = 0;
        for (var i = 0; i < tokens.length; i++) {
          if (u.titleTerms[tokens[i]]) match += E.idf(tokens[i], index.df[tokens[i]] || 1, index.N);
        }
        if (match) headingById[u.id] = Math.round(match * 1000) / 1000;
      });
      var unitById = bundle.byId;
      // A chunk that matches none of the question's distinctive terms should not
      // outrank one that does, however good its cosine looks on a 256-dimension
      // hashed embedding. That is folded into the lexical score here, so the
      // fusion below is the only thing that decides the order.
      var rare = tokens.filter(function (t) {
        var df = index.df[t] || 0;
        return df > 0 && df <= Math.max(3, Math.round(DISTINCTIVE_SHARE * index.N));
      });
      var bm25List = retrieval.candidates
        .map(function (c) {
          var unit = unitById[c.id];
          var matched = 0;
          var rareMatched = 0;
          if (unit) {
            for (var i = 0; i < tokens.length; i++) if (unit.terms[tokens[i]]) matched++;
            for (var r = 0; r < rare.length; r++) if (unit.terms[rare[r]]) rareMatched++;
          }
          var coord = tokens.length ? 0.5 + 0.5 * (matched / tokens.length) : 1;
          var rareFactor = rare.length ? 0.55 + 0.45 * (rareMatched / rare.length) : 1;
          var boosted = (c.bm25 + 0.3 * (headingById[c.id] || 0)) * coord * rareFactor;
          return { id: c.id, score: Math.round(boosted * 1e6) / 1e6, matched: matched, rare: rareMatched };
        })
        .filter(function (c) { return c.score > 0; })
        .sort(function (a, b) { return b.score - a.score || a.id.localeCompare(b.id); });
      var vectorList = retrieval.candidates
        .filter(function (c) { return c.vector > 0; })
        .sort(function (a, b) { return b.vector - a.vector; })
        .map(function (c) { return { id: c.id, score: c.vector }; });
      var maxBm25 = bm25List.length ? bm25List[0].score : 1;
      var tiebreak = new Map(retrieval.candidates.map(function (c) {
        return [c.id, 0.5 * ((c.bm25 + 0.3 * (headingById[c.id] || 0)) / maxBm25) + 0.5 * c.vector];
      }));
      var fused = fuseWeighted([bm25List, vectorList], [1, VECTOR_WEIGHT], tiebreak);
      var candidateById = retrieval.candidates.reduce(function (acc, c) { acc[c.id] = c; return acc; }, Object.create(null));
      var bm25ScoreById = bm25List.reduce(function (acc, item) { acc[item.id] = item.score; return acc; }, Object.create(null));
      var ranked = fused.map(function (item) {
        var base = candidateById[item.id] || { id: item.id, title: item.id, bm25: 0, vector: 0, rank_bm25: 0, rank_vector: 0 };
        return {
          id: item.id,
          title: base.title,
          bm25: bm25ScoreById[item.id] || 0,
          vector: base.vector,
          heading: headingById[item.id] || 0,
          rrf: item.rrf,
          ranks: item.ranks,
          // Ranks come from the two lists this fusion was actually given, so the
          // inspector shows the ordering that happened, not a parallel one.
          rank_bm25: item.ranks[0] || 0,
          rank_vector: item.ranks[1] || 0,
        };
      });
      var selected = ranked.slice(0, TOP_K).map(function (c) { return c.id; });
      var top = ranked[0] || { bm25: 0, vector: 0 };
      var cover = coverage(tokens, index.df);
      var wcover = weightedCoverage(tokens, index);

      var debug = {
        mode: 'hybrid_rag',
        message: text,
        tokens: tokens,
        coverage: Math.round(cover * 1000) / 1000,
        weighted_coverage: Math.round(wcover * 1000) / 1000,
        top_cosine: retrieval.top_cosine,
        top_bm25: retrieval.top_bm25,
        lists: { body: bm25List.length, vector: vectorList.length, weights: [1, VECTOR_WEIGHT] },
        distinctive_terms: rare,
        candidates: ranked.slice(0, 8).map(function (c) {
          return {
            id: c.id,
            title: c.title,
            bm25: c.bm25,
            heading: c.heading,
            vector: c.vector,
            rrf: c.rrf,
            rank_bm25: c.rank_bm25,
            rank_vector: c.rank_vector,
            selected: selected.indexOf(c.id) >= 0,
          };
        }),
        selected: selected,
        gate: null,
        latency_ms: 0,
        index: state.stats,
      };

      function finish(payload) {
        debug.latency_ms = Date.now() - started;
        state.lastDebug = debug;
        payload.debug = debug;
        return payload;
      }

      if (!tokens.length) {
        debug.gate = { verdict: 'refuse', reason: 'empty' };
        return finish(refusal('empty', debug, text));
      }
      if (injection.hit) {
        debug.gate = { verdict: 'refuse', reason: 'prompt_injection' };
        return finish(refusal('prompt_injection', debug, text));
      }

      var weak = top.vector < 0.2 && top.bm25 < 1.5;
      var lowCoverage = wcover < MIN_WEIGHTED_COVERAGE;
      // The general gate, in one line: the question has to share at least one
      // term that is distinctive in this corpus (present, and in no more than
      // 12% of the chunks), and the IDF-weighted share of its terms that the
      // corpus knows has to clear 0.55. A question about a topic the notes
      // never cover shares no distinctive term, however many common words it
      // borrows, so it refuses without any phrase list.
      var distinctive = rare.length;
      // Presence somewhere in the corpus is not enough: the best-matching
      // passage itself has to share one of those distinctive terms. That is
      // what separates "why does a mutable default argument break" (the top
      // chunk contains "mutable") from "write me a cover letter for a python
      // role" (every word of it occurs somewhere in these notes, but the top
      // chunk matched on the common ones only).
      var topUnit = bundle.byId[top.id];
      // The gate, in one rule: the passage we are about to quote has to share
      // at least half of the question's distinctive words, where distinctive
      // means present in this corpus and in no more than 12% of its chunks.
      // "Why does a mutable default argument break" shares mutable and
      // argument with the chunk it quotes; "write me a cover letter for a
      // python role" shares only write and cover, which are common enough to
      // carry no weight, so it refuses. No phrase list is involved: the test
      // is the corpus's own term statistics.
      var topDistinctive = 0;
      if (topUnit && topUnit.terms) {
        for (var d = 0; d < rare.length; d++) if (topUnit.terms[rare[d]]) topDistinctive++;
      }
      var distinctiveShare = rare.length ? topDistinctive / rare.length : 0;
      var offTopic = lowCoverage || !rare.length
        || distinctiveShare < MIN_DISTINCTIVE_SHARE || (cover < 0.5 && top.bm25 < 2.5);
      if (weak || offTopic) {
        debug.gate = {
          verdict: 'refuse',
          reason: 'off_topic',
          weak_semantic: weak,
          low_coverage: lowCoverage,
          distinctive_terms: rare,
          distinctive_terms_in_top: topDistinctive,
          distinctive_share_in_top: Math.round(distinctiveShare * 1000) / 1000,
          thresholds: {
            vector: 0.2,
            bm25: 1.5,
            weighted_coverage: MIN_WEIGHTED_COVERAGE,
            distinctive_share: DISTINCTIVE_SHARE,
            distinctive_share_in_top: MIN_DISTINCTIVE_SHARE,
          },
        };
        return finish(refusal('off_topic', debug, text));
      }
      debug.gate = { verdict: 'answer', weak_semantic: weak, low_coverage: lowCoverage };

      var selectedUnits = selected.map(function (id) { return bundle.byId[id]; }).filter(Boolean);
      // Drill chunks hold the question, not the answer (the answer key stays
      // behind the reveal toggle). They are useful as citations, not as
      // material to quote, so prose is quoted when any is available.
      var proseUnits = selectedUnits.filter(function (u) { return u.kind !== 'drill'; });
      var composed = compose(proseUnits.length ? proseUnits : selectedUnits, tokens, index);
      if (!composed) {
        debug.gate = { verdict: 'refuse', reason: 'no_sentence' };
        return finish(refusal('off_topic', debug, text));
      }

      return finish({
        answer: composed.answer,
        citations: composed.units.map(function (unit) {
          return {
            id: unit.id,
            title: unit.title,
            snippet: unit.text.slice(0, 220),
            route: unit.route,
            book: unit.book,
            module: unit.module,
          };
        }),
        grounded: true,
        refusal_reason: null,
        contact: null,
        message: text,
      });
    });
  }

  root.PrepRAG = {
    ready: load,
    query: query, unitTexts: unitTexts,
    lastDebug: function () { return state.lastDebug; },
    status: function () { return { status: state.status, error: state.error, stats: state.stats }; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
