/* prep - interview theory workbooks, rendered client-side from pre-built JSON. */
(function () {
  'use strict';

  var PKEY = 'prep.progress.v1';
  var TKEY = 'prep.theme';

  var state = {
    manifest: null,
    books: {},
    cheatsheet: null,
    limits: null,
    progress: readProgress(),
    search: null,
    lastDebug: null,
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function readProgress() {
    try {
      var raw = JSON.parse(localStorage.getItem(PKEY) || '{}');
      return { module: raw.module || {}, drill: raw.drill || {} };
    } catch (err) {
      return { module: {}, drill: {} };
    }
  }

  function saveProgress() {
    try {
      localStorage.setItem(PKEY, JSON.stringify(state.progress));
    } catch (err) {
      /* private mode: progress simply does not persist */
    }
  }

  function isDone(kind, id) {
    return Boolean(state.progress[kind] && state.progress[kind][id]);
  }

  function setDone(kind, id, value) {
    state.progress[kind] = state.progress[kind] || {};
    if (value) state.progress[kind][id] = true;
    else delete state.progress[kind][id];
    saveProgress();
    paintProgress();
  }

  function drillKey(bookKey, drillId) {
    return bookKey + ':' + drillId;
  }

  function moduleKey(bookKey, moduleSlug) {
    return bookKey + ':' + moduleSlug;
  }

  /* Track 1 and Track 2 keep separate counters. Progress keys are already
     namespaced by book key ("start:D1A.1" versus "python:D1.1"), so ticks from
     before Track 1 existed still count towards Track 2 and nothing moves. */
  function trackOfBook(bookKey) {
    var books = (state.manifest && state.manifest.books) || [];
    for (var i = 0; i < books.length; i++) {
      if (books[i].key === bookKey) return books[i].track || 2;
    }
    return 2;
  }

  function trackTotals() {
    var totals = { 1: 0, 2: 0 };
    ((state.manifest && state.manifest.books) || []).forEach(function (book) {
      var track = book.track || 2;
      totals[track] = (totals[track] || 0) + (book.drill_count || 0);
    });
    return totals;
  }

  function countDoneDrills(track) {
    var keys = Object.keys(state.progress.drill || {});
    if (!track) return keys.length;
    return keys.filter(function (key) {
      return trackOfBook(String(key).split(':')[0]) === track;
    }).length;
  }

  function booksOfTrack(track) {
    return ((state.manifest && state.manifest.books) || []).filter(function (book) {
      return (book.track || 2) === track;
    });
  }

  /* ------------------------------------------------------------- fetching */
  function getJson(path) {
    return fetch(path, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error(path + ' -> ' + res.status);
      return res.json();
    });
  }

  function loadBook(key) {
    if (state.books[key]) return Promise.resolve(state.books[key]);
    return getJson('book-' + key + '.json').then(function (data) {
      state.books[key] = data;
      return data;
    });
  }

  function loadCheatsheet() {
    if (state.cheatsheet) return Promise.resolve(state.cheatsheet);
    return getJson('cheatsheet.json').then(function (data) {
      state.cheatsheet = data;
      return data;
    });
  }

  function loadLimits() {
    if (state.limits) return Promise.resolve(state.limits);
    return getJson('limits.json').then(function (data) {
      state.limits = data;
      return data;
    });
  }

  /* ------------------------------------------------------------- chrome */
  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem(TKEY, theme); } catch (err) { /* ignore */ }
    var btn = document.getElementById('theme-btn');
    if (btn) btn.textContent = theme === 'dark' ? 'Light' : 'Dark';
  }

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(TKEY); } catch (err) { /* ignore */ }
    if (!saved) {
      saved = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    setTheme(saved);
  }

  function paintProgress() {
    var totals = trackTotals();
    [1, 2].forEach(function (track) {
      var done = countDoneDrills(track);
      var total = totals[track] || 0;
      var pct = total ? Math.round((done / total) * 100) : 0;
      var fill = document.getElementById('fill-t' + track);
      var label = document.getElementById('progress-t' + track);
      if (fill) fill.style.width = pct + '%';
      if (label) label.textContent = done + ' / ' + total;
      if (label) label.setAttribute('title', done + ' of ' + total + ' drills done in track ' + track);
    });
    document.querySelectorAll('.nav-modules a').forEach(function (link) {
      var key = link.getAttribute('data-key');
      link.setAttribute('data-done', isDone('module', key) ? 'true' : 'false');
    });
    document.querySelectorAll('[data-module-check]').forEach(function (box) {
      box.checked = isDone('module', box.getAttribute('data-module-check'));
    });
    document.querySelectorAll('[data-drill-check]').forEach(function (box) {
      box.checked = isDone('drill', box.getAttribute('data-drill-check'));
    });
    document.querySelectorAll('.drill[data-drill]').forEach(function (card) {
      card.setAttribute('data-done', isDone('drill', card.getAttribute('data-drill')) ? 'true' : 'false');
    });
  }

  function renderSidebar() {
    var nav = document.getElementById('side-nav');
    if (!nav || !state.manifest) return;
    var html = '';
    var lastTrack = null;
    state.manifest.books.forEach(function (book) {
      var track = book.track || 2;
      if (track !== lastTrack) {
        lastTrack = track;
        html += '<div class="nav-track"><span>Track ' + track + (track === 1 ? ' &middot; start here' : ' &middot; workbooks') + '</span></div>';
      }
      html += '<div class="nav-book">';
      html += '<a class="nav-book-title" href="#/book/' + book.key + '" data-nav-link>' +
        (book.num ? '<span class="num">' + book.num + '</span>' : '') + '<span>' + esc(book.short) + '</span></a>';
      html += '<ul class="nav-modules">';
      var group = null;
      book.modules.forEach(function (mod) {
        if (mod.group && mod.group !== group) {
          group = mod.group;
          html += '<li class="nav-group"><span>' + esc(group) + '</span></li>';
        }
        html += '<li><a href="#/book/' + book.key + '/m/' + mod.slug + '" data-nav-link data-key="' +
          esc(moduleKey(book.key, mod.slug)) + '" title="' + esc(mod.title) + '">' +
          '<span class="mid">' + esc(mod.id) + '</span>' +
          '<span class="mtitle">' + esc(mod.title) + '</span>' +
          '<span class="tick">done</span></a></li>';
      });
      html += '</ul></div>';
    });
    html += '<div class="nav-book"><a class="nav-book-title" href="#/cheatsheet" data-nav-link>' +
      '<span class="num">&#9737;</span><span>Night-before cheat sheet</span></a></div>';
    html += '<div class="nav-book"><a class="nav-book-title" href="#/aws-limits" data-nav-link>' +
      '<span class="num">&#916;</span><span>AWS limits that changed</span></a></div>';
    html += '<div class="nav-book"><a class="nav-book-title" href="#/practice" data-nav-link>' +
      '<span class="num">&#9654;</span><span>Practice</span></a></div>';
    html += '<div class="nav-book"><a class="nav-book-title" href="#/glossary" data-nav-link>' +
      '<span class="num">&#8801;</span><span>Glossary</span></a></div>';
    html += '<div class="nav-book"><a class="nav-book-title" href="#/sources" data-nav-link>' +
      '<span class="num">&sect;</span><span>Sources &amp; notice</span></a></div>';
    nav.innerHTML = html;
    paintProgress();
  }

  function markCurrent(path) {
    document.querySelectorAll('.nav-modules a, .nav-book-title').forEach(function (link) {
      var href = link.getAttribute('href') || '';
      var active = href === '#' + path || (path.indexOf(href.slice(1) + '~') === 0);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    document.querySelectorAll('.tabs a').forEach(function (link) {
      var href = link.getAttribute('href');
      var active =
        (href === '#/' && path === '/') ||
        (href === '#/cheatsheet' && path.indexOf('/cheatsheet') === 0) ||
        (href === '#/aws-limits' && path.indexOf('/aws-limits') === 0) ||
        (href === '#/book/python' && path.indexOf('/book') === 0);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  /* ------------------------------------------------------------- pages */
  var SOURCES_LINK = ' &middot; <a href="#/sources">Sources &amp; notice</a> (checked Dec 2026)';

  function renderGlossary(main, data) {
    var areas = { general: 'General', python: 'Python', sql: 'SQL', aws: 'AWS' };
    var html = '<div class="crumbs"><a href="#/">Overview</a><span class="sep">/</span><span>Glossary</span></div>';
    html += '<div class="page-head"><h1>' + esc(data.title) + '</h1>' +
      '<p class="lede">' + esc(data.intro) + '</p>' +
      '<div class="meta"><span class="pill accent">' + data.terms.length + ' terms</span></div></div>';
    var order = ['general', 'python', 'sql', 'aws'];
    order.forEach(function (area) {
      var group = data.terms.filter(function (t) { return t.area === area; });
      if (!group.length) return;
      html += '<h2>' + esc(areas[area] || area) + '</h2><dl class="glossary">';
      group.forEach(function (t) {
        html += '<dt id="g-' + esc(t.term.toLowerCase().replace(/[^a-z0-9]+/g, '-')) + '">' + esc(t.term) + '</dt>' +
          '<dd>' + esc(t.definition) + '</dd>';
      });
      html += '</dl>';
    });
    html += '<footer class="site">Every definition here is written for this site.' + SOURCES_LINK + '</footer>';
    main.innerHTML = html;
  }

  function renderSources(main, data) {
    var html = '<div class="crumbs"><a href="#/">Overview</a><span class="sep">/</span><span>Sources</span></div>';
    html += '<div class="page-head"><h1>' + esc(data.title) + '</h1>' +
      '<p class="lede">' + esc(data.intro) + '</p>' +
      '<div class="meta"><span class="pill accent">Checked ' + esc(data.checked) + '</span>' +
      '<span class="pill">' + data.groups.reduce(function (n, g) { return n + g.links.length; }, 0) + ' official links</span></div></div>';

    data.groups.forEach(function (group) {
      html += '<h2>' + esc(group.name) + '</h2><ul class="source-list">';
      group.links.forEach(function (link) {
        html += '<li><a href="' + esc(link.url) + '" rel="noopener">' + esc(link.title) + '</a>' +
          '<span class="source-note">' + esc(link.note) + ' &middot; checked ' + esc(data.checked) + '</span></li>';
      });
      html += '</ul>';
    });

    html += '<h2>Licences and attribution</h2>';
    data.notices.forEach(function (notice) {
      html += '<div class="notice"><h3>' + esc(notice.name) + '</h3><p>' + esc(notice.text) + '</p>' +
        '<p class="notice-link"><a href="' + esc(notice.url) + '" rel="noopener">' + esc(notice.url) + '</a></p></div>';
    });

    html += '<h2>Trademarks and independence</h2><div class="callout">';
    data.disclaimer.forEach(function (line) { html += '<p>' + esc(line) + '</p>'; });
    html += '</div>';
    html += '<footer class="site">Links above were opened and checked in ' + esc(data.checked) + '.' + SOURCES_LINK + '</footer>';
    main.innerHTML = html;
  }

  function renderHome(main) {
    var m = state.manifest;
    var totals = trackTotals();
    var t1Done = countDoneDrills(1);
    var t2Done = countDoneDrills(2);
    var start = booksOfTrack(1)[0];
    var html = '';
    html += '<div class="page-head"><h1>Interview prep, two tracks</h1>' +
      '<p class="lede">Track 1 starts from nothing: plain-English Python, then SQL, then what AWS actually is, each lesson written so you can read it without prior syntax. Track 2 is the three interview workbooks at the two-to-four year bar. Every drill hides its answer until you ask for it, and the two tracks count separately.</p>' +
      '<div class="meta"><span class="pill accent">' + totals[1] + ' start-here drills</span>' +
      '<span class="pill">' + totals[2] + ' workbook drills</span>' +
      '<span class="pill">' + (totals[1] + totals[2]) + ' answer-key entries</span>' +
      '<span class="pill">446 indexed chunks</span></div></div>';

    html += '<div class="stat-grid">' +
      '<div class="stat"><div class="n">' + t1Done + ' / ' + totals[1] + '</div><div class="k">track 1 drills done</div></div>' +
      '<div class="stat"><div class="n">' + t2Done + ' / ' + totals[2] + '</div><div class="k">track 2 drills done</div></div>' +
      '<div class="stat"><div class="n">' + m.totals.modules + '</div><div class="k">modules</div></div>' +
      '<div class="stat"><div class="n">6</div><div class="k">AWS limits that moved</div></div>' +
      '</div>';

    if (start) {
      var firstLesson = start.modules[0];
      html += '<a class="start-here-card" href="#/book/start/m/' + esc(firstLesson.slug) + '">' +
        '<span class="shc-kicker">New here?</span>' +
        '<span class="shc-title">Start with Track 1, Lesson 1 &rarr;</span>' +
        '<span class="shc-sub">' + esc(firstLesson.title) + ' &middot; no prior syntax assumed</span></a>';
      html += '<h2>Track 1 &middot; Start Here</h2>' +
        '<a class="card card-start" href="#/book/start">' +
        '<div class="card-num">Track 1</div>' +
        '<h3>' + esc(start.short) + '</h3>' +
        '<p>' + esc(start.blurb) + '</p>' +
        '<div class="card-foot">' + start.modules.length + ' lessons &middot; ' + start.drill_count + ' drills &middot; ' + t1Done + ' done</div></a>' +
        '<div class="group-chips">' +
        ['1A Python by hand', '1B SQL from zero', '1C AWS, honestly'].map(function (label, i) {
          var letter = ['1A', '1B', '1C'][i];
          var mods = start.modules.filter(function (mod) { return mod.id.indexOf(letter) === 0; });
          return '<a class="group-chip" href="#/book/start/m/' + esc(mods.length ? mods[0].slug : '') + '">' +
            '<strong>' + esc(label) + '</strong><span>' + mods.length + ' lessons</span></a>';
        }).join('') + '<a class="group-chip" href="fastapi-guide/"><strong>FastAPI guide</strong><span>10 sittings &middot; new</span></a>' + '<a class="group-chip" href="interview-bank/"><strong>Interview bank</strong><span>70 questions &middot; new</span></a>' + '</div>' +
        '<div class="callout tight"><p>Read one lesson, then close the answer and try both drills. If a drill needs you to run code, run it: the output on the page is what actually printed.</p></div>';
    }

    html += '<h2>Track 2 &middot; Workbooks</h2><div class="cards">';
    booksOfTrack(2).forEach(function (book) {
      html += '<a class="card" href="#/book/' + book.key + '">' +
        '<div class="card-num">Book ' + book.num + '</div>' +
        '<h3>' + esc(book.short) + '</h3>' +
        '<p>' + esc(book.blurb) + '</p>' +
        '<div class="card-foot">' + book.modules.length + ' modules &middot; ' + book.drill_count + ' drills</div></a>';
    });
    html += '</div>';

    html += '<div class="callout"><h3>Study these two first</h3>' +
      '<p>Book 3 module 3.3 (messaging and queues), then 3.2 (serverless compute). The queue semantics are the part most candidates get wrong and the part you can speak about from your own pipeline.</p>' +
      '<p>Then Book 1 module 1.1 (memory and mutability), then 1.5 (concurrency and the GIL). 1.1 is asked in almost every Python screen.</p></div>';

    html += '<h2>Other pages</h2><div class="cards">' +
      '<a class="card" href="#/aws-limits"><div class="card-num">Reference</div><h3>AWS limits that changed</h3>' +
      '<p>Old textbook numbers next to the current ones, with the announcement date, the official doc, and one line on how to say it in an interview.</p>' +
      '<div class="card-foot">6 changed &middot; 26 audited unchanged</div></a>' +
      '<a class="card" href="#/cheatsheet"><div class="card-num">Last day</div><h3>Night-before cheat sheet</h3>' +
      '<p>The numbers, the models, the decision tables and the sentences worth saying, on one page.</p>' +
      '<div class="card-foot">6 sections</div></a>' +
      '<a class="card" href="#/book/python/m/1-1"><div class="card-num">Start</div><h3>Open 1.1</h3>' +
      '<p>Memory model and mutability: the shortest module, and the one that comes up first.</p>' +
      '<div class="card-foot">4 drills</div></a>' +
      '</div>';

    html += '<div class="callout"><h3>How to use a module</h3>' +
      '<p>Read Level 1 once, slowly. Say Level 2 out loud in your own words. Answer the Level 3 trap before you read it. Then do the drills with the answers closed, write your answer down, and only then reveal.</p></div>';

    html += '<footer class="site">Drills: ' + m.totals.drills + ', each one linked to its own answer-key entry. ' +
      'Answers stay hidden until you reveal them. Progress is stored in this browser only.' + SOURCES_LINK + '</footer>';

    main.innerHTML = html;
  }

  function bookMeta(key) {
    return state.manifest.books.filter(function (b) { return b.key === key; })[0];
  }

  function renderBook(main, key, data) {
    var book = bookMeta(key);
    var html = '<div class="crumbs"><a href="#/">Overview</a><span class="sep">/</span><span>Book ' + book.num + '</span></div>';
    html += '<div class="page-head"><h1>' + esc(data.title) + '</h1>' +
      '<p class="lede">' + esc(book.blurb) + '</p>' +
      '<div class="meta"><span class="pill accent">Book ' + data.num + '</span>' +
      '<span class="pill">' + data.module_count + ' modules</span>' +
      '<span class="pill">' + data.drill_count + ' drills</span></div></div>';

    var group = null;
    data.modules.forEach(function (mod) {
      var done = 0;
      mod.drills.forEach(function (drill) {
        if (isDone('drill', drillKey(key, drill.id))) done++;
      });
      if (mod.group && mod.group !== group) {
        group = mod.group;
        html += '<h2 class="group-head">' + esc(group) + '</h2><div class="cards">';
      } else if (!group) {
        group = '';
        html += '<h2>Modules</h2><div class="cards">';
      }
      html += '<a class="card" href="' + mod.route + '">' +
        '<div class="card-num">Module ' + esc(mod.id) + '</div>' +
        '<h3>' + esc(mod.title) + '</h3>' +
        '<div class="card-foot">' + mod.drills.length + ' drills &middot; ' + done + ' done</div></a>';
    });
    html += '</div>';

    html += '<details class="callout"><summary style="cursor:pointer;font-weight:600">How this book was verified</summary><div class="prose">' +
      data.intro_html + '</div></details>';

    main.innerHTML = html;
    renderSchemaBox(main, key);
  }

  /* ------------------------------------------------------------- glossary terms
     Wrap the first mention of each glossary term in lesson prose so a reader can
     get the definition without leaving the lesson. The definition lives in the
     DOM, so it works offline and with no extra request beyond glossary.json. */
  var glossaryPromise = null;
  function loadGlossary() {
    if (!glossaryPromise) {
      glossaryPromise = getJson('glossary.json').catch(function () { return null; });
    }
    return glossaryPromise;
  }

  function annotateTerms(root) {
    loadGlossary().then(function (data) {
      if (!data || !data.terms) return;
      var blocks = root.querySelectorAll('.section > .prose');
      if (!blocks.length) return;
      var terms = data.terms.slice().sort(function (a, b) { return b.term.length - a.term.length; });
      terms.forEach(function (term) {
        var re = new RegExp('\\b' + term.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
        for (var i = 0; i < blocks.length; i++) {
          if (wrapTerm(blocks[i], re, term)) break;
        }
      });
    });
  }

  function wrapTerm(block, re, term) {
    var walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = walker.nextNode())) {
      var parent = node.parentNode;
      if (!parent || parent.closest('.gt, code, pre, a, h2, h3, h4, button')) continue;
      var match = re.exec(node.nodeValue);
      if (!match) continue;
      var after = node.splitText(match.index);
      after.splitText(match[0].length);
      var span = document.createElement('span');
      span.className = 'gt';
      span.tabIndex = 0;
      span.setAttribute('role', 'button');
      span.setAttribute('data-def', term.definition);
      span.textContent = after.nodeValue;
      after.parentNode.replaceChild(span, after);
      if (span.getBoundingClientRect().left > window.innerWidth * 0.55) span.className += ' gt-flip';
      return true;
    }
    return false;
  }

  function renderModule(main, key, data, slug, anchor) {
    var book = bookMeta(key);
    var mod = data.modules.filter(function (m) { return m.slug === slug; })[0];
    if (!mod) {
      main.innerHTML = '<h1>Module not found</h1><p><a href="#/book/' + key + '">Back to the book</a></p>';
      return;
    }
    var done = mod.drills.filter(function (d) { return isDone('drill', drillKey(key, d.id)); }).length;
    var html = '<div class="crumbs"><a href="#/">Overview</a><span class="sep">/</span>' +
      '<a href="#/book/' + key + '">' + esc(book.short) + '</a><span class="sep">/</span>' +
      '<span>' + esc(mod.id) + '</span></div>';
    html += '<div class="page-head"><h1>' + esc(mod.id) + ' &nbsp;' + esc(mod.title) + '</h1>' +
      '<div class="meta"><span class="pill accent">' + esc(book.short) + '</span>' +
      (mod.group ? '<span class="pill group-pill">' + esc(mod.group) + '</span>' : '') +
      '<span class="pill">' + mod.drills.length + ' drills</span>' +
      '<span class="pill" id="module-done-pill">' + done + ' done</span></div></div>';

    html += '<div class="drill-tools">' +
      '<label class="check"><input type="checkbox" data-module-check="' + esc(moduleKey(key, mod.slug)) + '"> Module done</label>' +
      '<button class="btn" data-reveal-all="1">Reveal all answers</button>' +
      '<button class="btn" data-hide-all="1">Hide all answers</button>' +
      '<a class="btn" href="#/book/' + key + '">All modules</a>' +
      '</div>';

    mod.sections.forEach(function (section, index) {
      html += '<section class="section" id="sec-' + (index + 1) + '">' +
        '<h2>' + esc(section.title) + '</h2>' +
        '<div class="prose">' + section.html + '</div></section>';
    });

    if (mod.drills.length) {
      html += '<section class="section" id="drills"><h2>' + esc(mod.drill_heading || 'Active-recall drills') + ' (' + mod.drills.length + ')</h2>';
      mod.drills.forEach(function (drill) {
        html += '<article class="drill" id="' + esc(drill.anchor) + '" data-drill="' + esc(drillKey(key, drill.id)) + '">' +
          '<div class="drill-head"><span class="drill-id">' + esc(drill.id) + '</span>' +
          '<h4>' + esc(drill.title) + '</h4>' +
          '<label class="check"><input type="checkbox" data-drill-check="' + esc(drillKey(key, drill.id)) + '"> done</label></div>' +
          '<div class="drill-body prose">' + drill.prompt_html + '</div>' +
          '<div class="drill-foot">' +
          (drill.hint
            ? '<button class="hint-btn" data-hint="' + esc(drill.anchor) + '" aria-expanded="false" aria-controls="hint-' + esc(drill.anchor) + '">Show hint</button>' +
              '<div class="hint" id="hint-' + esc(drill.anchor) + '" hidden><span class="hint-tag">Hint</span> ' + esc(drill.hint) + '</div>'
            : '') +
          '<button class="reveal" data-reveal="' + esc(drill.anchor) + '" aria-expanded="false" aria-controls="ans-' + esc(drill.anchor) + '">Reveal answer</button>' +
          '<div class="answer" id="ans-' + esc(drill.anchor) + '" data-answer-for="' + esc(drill.id) + '" hidden>' +
          '<span class="answer-tag">Answer &middot; ' + esc(drill.id) + '</span>' +
          '<div class="prose">' + drill.answer_html + '</div></div>' +
          '</div></article>';
      });
      html += '</section>';
    }

    var order = data.modules.map(function (m) { return m.slug; });
    var at = order.indexOf(mod.slug);
    var prevMod = at > 0 ? data.modules[at - 1] : null;
    var nextMod = at >= 0 && at < data.modules.length - 1 ? data.modules[at + 1] : null;
    html += '<nav class="lesson-nav" aria-label="Lesson navigation">';
    if (prevMod) {
      html += '<a class="ln-prev" href="#/book/' + key + '/m/' + prevMod.slug + '" data-nav-link>' +
        '<span class="ln-dir">Previous</span><span class="ln-title">' + esc(prevMod.id) + ' ' + esc(prevMod.title) + '</span></a>';
    } else {
      html += '<a class="ln-prev" href="#/book/' + key + '" data-nav-link>' +
        '<span class="ln-dir">Previous</span><span class="ln-title">All modules in ' + esc(book.short) + '</span></a>';
    }
    if (nextMod) {
      html += '<a class="ln-next" href="#/book/' + key + '/m/' + nextMod.slug + '" data-nav-link>' +
        '<span class="ln-dir">Next</span><span class="ln-title">' + esc(nextMod.id) + ' ' + esc(nextMod.title) + '</span></a>';
    } else {
      html += '<a class="ln-next" href="#/book/' + key + '" data-nav-link>' +
        '<span class="ln-dir">Next</span><span class="ln-title">Back to all modules</span></a>';
    }
    html += '</nav>';

    html += '<footer class="site">Answer key: ' + esc(book.short) + ' ' + esc(mod.id) + '. ' +
      'The answers on this page are the answer-key text, unedited.' + SOURCES_LINK + '</footer>';

    main.innerHTML = html;
    annotateTerms(main);
    renderImports(main);
    mountExercises(main, mod);
    mountSqlExercises(main, mod);
    mountAwsWidgets(main, mod);
    paintProgress();
    if (anchor) {
      var target = document.getElementById(anchor);
      if (target) {
        target.scrollIntoView({ block: 'start' });
        if (target.classList.contains('drill')) {
          var button = target.querySelector('[data-reveal]');
          if (button) button.focus({ preventScroll: true });
        }
      }
    }
  }

  function renderCheatsheet(main, data) {
    var html = '<div class="crumbs"><a href="#/">Overview</a><span class="sep">/</span><span>Cheat sheet</span></div>';
    html += '<div class="page-head"><h1>' + esc(data.title) + '</h1>' +
      '<p class="lede">The numbers, the models, the decision tables and the sentences worth saying. Read only this on the last day.</p></div>';
    if (data.intro_html) html += '<div class="prose">' + data.intro_html + '</div>';
    data.sections.forEach(function (section) {
      html += '<section class="section" id="s-' + esc(section.slug) + '">' +
        '<h2>' + esc(section.title) + '</h2><div class="prose">' + section.html + '</div></section>';
    });
    main.innerHTML = html;
  }

  function renderLimits(main, data) {
    var html = '<div class="crumbs"><a href="#/">Overview</a><span class="sep">/</span><span>AWS limits</span></div>';
    html += '<div class="page-head"><h1>' + esc(data.title) + '</h1>' +
      '<p class="lede">' + esc(data.intro) + '</p>' +
      '<div class="meta"><span class="pill accent">' + data.changed_count + ' changed</span>' +
      '<span class="pill">' + data.unchanged_count + ' audited, unchanged</span>' +
      '<span class="pill">checked ' + esc(data.verified_on) + '</span></div></div>';

    html += '<h2>The limits that moved</h2><div class="table-wrap"><table class="limit-table"><thead><tr>' +
      '<th>Limit</th><th>Old material</th><th>Current</th><th>Changed</th><th>Source and interview line</th>' +
      '</tr></thead><tbody>';
    data.changed.forEach(function (row) {
      html += '<tr id="row-' + esc(row.id) + '">' +
        '<td><strong>' + esc(row.service) + '</strong><br>' + esc(row.setting) + '</td>' +
        '<td>' + esc(row.before) + '</td>' +
        '<td>' + esc(row.now) + '</td>' +
        '<td>' + esc(row.changed_on) + '</td>' +
        '<td><div class="src-list">' +
        row.sources.map(function (source) {
          return '<a href="' + esc(source[1]) + '" target="_blank" rel="noopener noreferrer">' + esc(source[0]) + '</a>';
        }).join('') +
        '<span class="interview-line">' + esc(row.interview) + '</span>' +
        '<span class="interview-line" style="font-style:normal">' + esc(row.note) + '</span>' +
        '</div></td></tr>';
    });
    html += '</tbody></table></div>';

    html += '<h2>Audited and unchanged</h2>' +
      '<p class="lede">These are the numbers people misquote in the other direction: they have not moved, and each one is still worth stating precisely.</p>';
    data.unchanged.forEach(function (group) {
      html += '<h3>' + esc(group.service) + '</h3><div class="table-wrap"><table><thead><tr>' +
        '<th>Setting</th><th>Current value</th><th>Source</th></tr></thead><tbody>';
      group.rows.forEach(function (row) {
        html += '<tr><td><strong>' + esc(row[0]) + '</strong></td><td>' + esc(row[1]) + '</td>' +
          '<td><a href="' + esc(row[2][1]) + '" target="_blank" rel="noopener noreferrer">' + esc(row[2][0]) + '</a></td></tr>';
      });
      html += '</tbody></table></div>';
    });

    html += '<footer class="site">Sources were fetched and checked when this page was built (' + esc(data.verified_on) + '). ' +
      'Where a value is quota-dependent the row says so instead of quoting a number.' + SOURCES_LINK + '</footer>';
    main.innerHTML = html;
  }

  /* ------------------------------------------------------- book schema box
     The SQL book never prints a schema; the drills imply one. This renders the
     tables and columns the drills actually show, with a line on where each was
     seen, so the box cannot claim more than the book supports. */
  function renderSchemaBox(main, key) {
    if (key !== 'sql') return;
    getJson('schema.json').then(function (data) {
      var head = main.querySelector('.page-head');
      if (!head || !data || !data.tables) return;
      var box = document.createElement('details');
      box.className = 'schema-box';
      var summary = document.createElement('summary');
      summary.textContent = data.title + ' (' + data.tables.length + ' tables)';
      box.appendChild(summary);
      var body = document.createElement('div');
      body.className = 'schema-body';
      var intro = document.createElement('p');
      intro.className = 'schema-intro';
      intro.textContent = data.intro;
      body.appendChild(intro);
      data.tables.forEach(function (table) {
        var row = document.createElement('div');
        row.className = 'schema-table';
        var name = document.createElement('div');
        name.className = 'schema-name';
        name.textContent = table.name;
        row.appendChild(name);
        var cols = document.createElement('div');
        cols.className = 'schema-cols';
        table.columns.forEach(function (col) {
          var chip = document.createElement('code');
          chip.textContent = col;
          cols.appendChild(chip);
        });
        row.appendChild(cols);
        var note = document.createElement('div');
        note.className = 'schema-note';
        note.textContent = table.note;
        row.appendChild(note);
        body.appendChild(row);
      });
      if (data.indexes && data.indexes.length) {
        var idx = document.createElement('p');
        idx.className = 'schema-note';
        idx.textContent = 'Index: ' + data.indexes.join('; ');
        body.appendChild(idx);
      }
      if (data.values) {
        var vals = document.createElement('p');
        vals.className = 'schema-note';
        vals.textContent = data.values;
        body.appendChild(vals);
      }
      box.appendChild(body);
      head.parentNode.insertBefore(box, head.nextSibling);
    });
  }

  /* ------------------------------------------------- module import summary
     A module that uses imports gets a collapsible box at the top saying which
     ones and what each is for. Read from the code actually on the page, so it
     can never drift from the snippets. */
  var importsPromise = null;
  function loadImports() {
    if (!importsPromise) {
      importsPromise = getJson('imports.json').catch(function () { return {}; });
    }
    return importsPromise;
  }

  function moduleImports(root) {
    var found = [];
    var seen = {};
    var blocks = root.querySelectorAll('.section pre code, .drill pre code');
    var pattern = /^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import|import\s+([A-Za-z_][\w.]*(?:\s*,\s*[A-Za-z_][\w.]*)*))/gm;
    for (var i = 0; i < blocks.length; i++) {
      var text = blocks[i].textContent || '';
      var match;
      while ((match = pattern.exec(text))) {
        var names = match[1] ? [match[1]] : match[2].split(',');
        for (var j = 0; j < names.length; j++) {
          var name = names[j].trim().split('.')[0];
          if (!name || seen[name]) continue;
          seen[name] = true;
          found.push(name);
        }
      }
    }
    return found.sort();
  }

  function renderImports(main) {
    var names = moduleImports(main);
    if (!names.length) return;
    loadImports().then(function (map) {
      var head = main.querySelector('.page-head');
      if (!head || main.querySelector('.imports-box')) return;
      var box = document.createElement('details');
      box.className = 'imports-box';
      var summary = document.createElement('summary');
      summary.textContent = names.length === 1 ? 'The one import in this module' : 'Imports used in this module (' + names.length + ')';
      box.appendChild(summary);
      var list = document.createElement('ul');
      names.forEach(function (name) {
        var li = document.createElement('li');
        var code = document.createElement('code');
        code.textContent = name;
        li.appendChild(code);
        var note = map[name];
        if (note) {
          var span = document.createElement('span');
          span.textContent = ' ' + note;
          li.appendChild(span);
        }
        list.appendChild(li);
      });
      box.appendChild(list);
      head.parentNode.insertBefore(box, head.nextSibling);
    });
  }

  /* ---------------------------------------------------- interactive exercises
     Lesson exercises live in exercises.json and run in the browser through
     py-runner.js. Nothing is fetched for a lesson that has none. */
  var exercisesPromise = null;
  function loadExercises() {
    if (!exercisesPromise) {
      exercisesPromise = getJson('exercises.json').catch(function () { return {}; });
    }
    return exercisesPromise;
  }

  function mountExercises(main, mod) {
    if (!window.PrepPyRunner || !mod) return;
    loadExercises().then(function (data) {
      var list = data && data[mod.slug];
      if (!list || !list.length) return;
      window.PrepPyRunner.mount(main, list);
    });
  }

  var sqlExercisesPromise = null;
  function loadSqlExercises() {
    if (!sqlExercisesPromise) {
      sqlExercisesPromise = getJson('sql-exercises.json').catch(function () { return {}; });
    }
    return sqlExercisesPromise;
  }

  function mountSqlExercises(main, mod) {
    if (!window.PrepSqlRunner || !mod) return;
    loadSqlExercises().then(function (data) {
      var list = data && data[mod.slug];
      if (!list || !list.length) return;
      window.PrepSqlRunner.mount(main, list);
    });
  }

  var awsWidgetsPromise = null;
  function loadAwsWidgets() {
    if (!awsWidgetsPromise) {
      awsWidgetsPromise = getJson('aws-widgets.json').catch(function () { return {}; });
    }
    return awsWidgetsPromise;
  }

  function mountAwsWidgets(main, mod) {
    if (!window.PrepAwsWidgets || !mod) return;
    loadAwsWidgets().then(function (data) {
      var list = data && data[mod.slug];
      if (!list || !list.length) return;
      window.PrepAwsWidgets.mount(main, list);
    });
  }

  /* ------------------------------------------------------- copy code blocks
     Every <pre> gets a Copy button. The text to copy is captured before the
     button is appended, so the button label never ends up on the clipboard. */
  function decorateCodeBlocks(root) {
    var pres = root.querySelectorAll('pre:not([data-copy])');
    for (var i = 0; i < pres.length; i++) {
      var pre = pres[i];
      pre.setAttribute('data-copy', '1');
      var code = pre.textContent;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'copy-btn';
      btn.textContent = 'Copy';
      btn.setAttribute('aria-label', 'Copy this code block');
      btn.__code = code;
      pre.appendChild(btn);
    }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy') ? resolve() : reject(new Error('copy refused'));
      } catch (err) {
        reject(err);
      } finally {
        document.body.removeChild(area);
      }
    });
  }

  function wireCopyButtons() {
    document.addEventListener('click', function (event) {
      var btn = event.target.closest && event.target.closest('.copy-btn');
      if (!btn) return;
      event.preventDefault();
      copyText(btn.__code || '').then(function () {
        btn.textContent = 'Copied';
        btn.classList.add('copied');
      }, function () {
        btn.textContent = 'Press Ctrl+C';
      });
      setTimeout(function () {
        btn.textContent = 'Copy';
        btn.classList.remove('copied');
      }, 1400);
    });
  }

  wireCopyButtons();

  /* Bare tables in prose need their own scroll box on a phone, otherwise the
     last column is cut off with no way to reach it. */
  function wrapTables(root) {
    var tables = root.querySelectorAll('.prose > table');
    for (var i = 0; i < tables.length; i++) {
      var table = tables[i];
      if (table.parentNode.classList.contains('table-wrap')) continue;
      var wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      table.parentNode.insertBefore(wrap, table);
      wrap.appendChild(table);
    }
  }

  function watchCode() {
    var main = document.getElementById('main');
    if (!main) return;
    decorateCodeBlocks(main);
    wrapTables(main);
    if (main.__codeWatch) return;
    main.__codeWatch = true;
    new MutationObserver(function () { decorateCodeBlocks(main); wrapTables(main); })
      .observe(main, { childList: true, subtree: true });
  }

  /* ------------------------------------------------------------- routing */
  function parseHash() {
    var raw = location.hash.replace(/^#/, '');
    if (!raw) raw = '/';
    var parts = raw.split('~');
    return { path: parts[0] || '/', anchor: parts[1] || '' };
  }

  function route() {
    var parsed = parseHash();
    var path = parsed.path.replace(/\/+$/, '') || '/';
    var main = document.getElementById('main');
    document.body.removeAttribute('data-nav');
    markCurrent(path);
    window.scrollTo({ top: 0, behavior: 'auto' });
    watchCode();

    if (path === '/' || path === '') {
      renderHome(main);
      return;
    }
    var match = path.match(/^\/book\/([a-z]+)(?:\/m\/([\w-]+))?$/);
    if (match) {
      var key = match[1];
      var slug = match[2];
      loadBook(key).then(function (data) {
        if (slug) renderModule(main, key, data, slug, parsed.anchor);
        else renderBook(main, key, data);
      }).catch(function (err) {
        main.innerHTML = '<h1>Could not load that book</h1><p>' + esc(err.message) + '</p>';
      });
      return;
    }
    if (path === '/cheatsheet') {
      loadCheatsheet().then(function (data) {
        renderCheatsheet(main, data);
        if (parsed.anchor) {
          var el = document.getElementById(parsed.anchor);
          if (el) el.scrollIntoView({ block: 'start' });
        }
      });
      return;
    }
    if (path === '/practice') {
      if (window.PrepPractice) {
        window.PrepPractice.mount(main);
      } else {
        main.innerHTML = '<h1>Practice</h1><p>The practice runner did not load.</p>';
      }
      return;
    }
    if (path === '/glossary') {
      getJson('glossary.json').then(function (data) {
        renderGlossary(main, data);
      }).catch(function (err) {
        main.innerHTML = '<h1>Could not load the glossary</h1><p>' + esc(err.message) + '</p>';
      });
      return;
    }
    if (path === '/sources') {
      getJson('sources.json').then(function (data) {
        renderSources(main, data);
      }).catch(function (err) {
        main.innerHTML = '<h1>Could not load the sources page</h1><p>' + esc(err.message) + '</p>';
      });
      return;
    }
    if (path === '/aws-limits') {
      loadLimits().then(function (data) {
        renderLimits(main, data);
        if (parsed.anchor) {
          var el = document.getElementById(parsed.anchor);
          if (el) {
            el.scrollIntoView({ block: 'center' });
            el.style.transition = 'background 0.4s ease';
          }
        }
      });
      return;
    }
    main.innerHTML = '<h1>Not found</h1><p><a href="#/">Back to the overview</a></p>';
  }

  /* ------------------------------------------------------------- events */
  function initEvents() {
    window.addEventListener('hashchange', route);

    document.getElementById('theme-btn').addEventListener('click', function () {
      var current = document.documentElement.getAttribute('data-theme');
      setTheme(current === 'dark' ? 'light' : 'dark');
    });

    document.getElementById('menu-btn').addEventListener('click', function () {
      var open = document.body.getAttribute('data-nav') === 'open';
      if (open) document.body.removeAttribute('data-nav');
      else document.body.setAttribute('data-nav', 'open');
    });

    document.addEventListener('click', function (event) {
      var target = event.target;
      if (!(target instanceof Element)) return;

      if (target.closest('[data-nav-link]')) {
        document.body.removeAttribute('data-nav');
      }

      var hintBtn = target.closest('[data-hint]');
      if (hintBtn) {
        var hintId = hintBtn.getAttribute('data-hint');
        var hintPanel = document.getElementById('hint-' + hintId);
        var hintOpen = hintBtn.getAttribute('aria-expanded') === 'true';
        hintBtn.setAttribute('aria-expanded', String(!hintOpen));
        hintBtn.textContent = hintOpen ? 'Show hint' : 'Hide hint';
        if (hintPanel) hintPanel.hidden = hintOpen;
        // A hint is not progress: nothing is stored and no drill is marked done.
        return;
      }

      var reveal = target.closest('[data-reveal]');
      if (reveal) {
        var anchor = reveal.getAttribute('data-reveal');
        var panel = document.getElementById('ans-' + anchor);
        var open = reveal.getAttribute('aria-expanded') === 'true';
        reveal.setAttribute('aria-expanded', String(!open));
        reveal.textContent = open ? 'Reveal answer' : 'Hide answer';
        if (panel) panel.hidden = open;
        return;
      }

      if (target.closest('[data-reveal-all]')) {
        document.querySelectorAll('.drill').forEach(function (card) {
          var button = card.querySelector('[data-reveal]');
          var panel = card.querySelector('.answer');
          if (button && panel) {
            button.setAttribute('aria-expanded', 'true');
            button.textContent = 'Hide answer';
            panel.hidden = false;
          }
        });
        return;
      }

      if (target.closest('[data-hide-all]')) {
        document.querySelectorAll('.drill').forEach(function (card) {
          var button = card.querySelector('[data-reveal]');
          var panel = card.querySelector('.answer');
          if (button && panel) {
            button.setAttribute('aria-expanded', 'false');
            button.textContent = 'Reveal answer';
            panel.hidden = true;
          }
        });
      }
    });

    document.addEventListener('change', function (event) {
      var target = event.target;
      if (!(target instanceof HTMLInputElement)) return;
      var drill = target.getAttribute('data-drill-check');
      if (drill) {
        setDone('drill', drill, target.checked);
        var pill = document.getElementById('module-done-pill');
        if (pill) {
          var cards = document.querySelectorAll('.drill[data-drill]');
          var done = 0;
          cards.forEach(function (card) {
            if (isDone('drill', card.getAttribute('data-drill'))) done++;
          });
          pill.textContent = done + ' done';
        }
        return;
      }
      var mod = target.getAttribute('data-module-check');
      if (mod) setDone('module', mod, target.checked);
    });

    initSearch();
  }

  /* ------------------------------------------------------------- search */
  function buildSearchIndex() {
    if (state.search) return Promise.resolve(state.search);
    var jobs = state.manifest.books.map(function (book) { return loadBook(book.key); });
    return Promise.all(jobs.concat([loadCheatsheet(), loadLimits()])).then(function () {
      var entries = [];
      state.manifest.books.forEach(function (book) {
        var data = state.books[book.key];
        data.modules.forEach(function (mod) {
          entries.push({
            kind: 'module',
            title: 'Book ' + book.num + ' &middot; ' + mod.id + ' ' + mod.title,
            text: mod.title,
            route: mod.route,
            weight: 3,
          });
          mod.sections.forEach(function (section, index) {
            entries.push({
              kind: 'section',
              title: mod.id + ' ' + section.title,
              text: section.text,
              route: mod.route + '~sec-' + (index + 1),
              weight: 2,
            });
          });
          mod.drills.forEach(function (drill) {
            entries.push({
              kind: 'drill',
              title: mod.id + ' ' + drill.id + ' ' + drill.title,
              text: drill.prompt_text + ' ' + drill.answer_text,
              route: mod.route + '~' + drill.anchor,
              weight: 2.5,
            });
          });
        });
      });
      state.cheatsheet.sections.forEach(function (section) {
        entries.push({
          kind: 'cheat sheet',
          title: section.title,
          text: section.text,
          route: '#/cheatsheet~s-' + section.slug,
          weight: 2,
        });
      });
      state.limits.changed.forEach(function (row) {
        entries.push({
          kind: 'aws limits',
          title: row.service + ' ' + row.setting,
          text: row.before + ' ' + row.now + ' ' + row.interview + ' ' + row.note,
          route: '#/aws-limits~row-' + row.id,
          weight: 2.4,
        });
      });
      entries.forEach(function (entry) {
        entry.lower = (entry.title + ' ' + entry.text).toLowerCase();
      });
      state.search = entries;
      return entries;
    });
  }

  function initSearch() {
    var overlay = document.getElementById('search-overlay');
    var input = document.getElementById('search-input');
    var results = document.getElementById('search-results');
    var openBtn = document.getElementById('search-btn');

    function close() {
      overlay.hidden = true;
      input.value = '';
      results.innerHTML = '';
    }

    function open() {
      overlay.hidden = false;
      input.focus();
      input.select();
      buildSearchIndex().then(function () {
        if (!input.value) run('');
      });
    }

    function run(query) {
      var terms = query.toLowerCase().split(/[^a-z0-9]+/).filter(function (t) { return t.length > 1; });
      if (!terms.length) {
        results.innerHTML = '<div class="search-empty">Type to search all ' + (state.manifest ? state.manifest.totals.modules : '') + ' modules, ' + (state.manifest ? state.manifest.totals.drills : '') + ' drills, the cheat sheet and the limits page.</div>';
        return;
      }
      var scored = [];
      state.search.forEach(function (entry) {
        var score = 0;
        var titleLower = entry.title.toLowerCase();
        terms.forEach(function (term) {
          var occurrences = entry.lower.split(term).length - 1;
          if (occurrences) score += occurrences * entry.weight;
          if (titleLower.indexOf(term) >= 0) score += 6 * entry.weight;
        });
        if (score > 0) scored.push({ entry: entry, score: score });
      });
      scored.sort(function (a, b) { return b.score - a.score; });
      var top = scored.slice(0, 14);
      if (!top.length) {
        results.innerHTML = '<div class="search-empty">Nothing in the workbooks matches that.</div>';
        return;
      }
      results.innerHTML = top.map(function (hit, index) {
        var snippet = hit.entry.text.slice(0, 150);
        return '<a class="hit" href="' + esc(hit.entry.route) + '" data-hit="' + index + '"' + (index === 0 ? ' aria-selected="true"' : '') + '>' +
          '<div class="h-top"><span class="h-kind">' + esc(hit.entry.kind) + '</span><span>' + hit.entry.title + '</span></div>' +
          '<div class="h-snip">' + esc(snippet) + '</div></a>';
      }).join('');
      results.querySelectorAll('.hit').forEach(function (link) {
        link.addEventListener('click', close);
      });
    }

    openBtn.addEventListener('click', open);
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) close();
    });
    input.addEventListener('input', function () { run(input.value); });

    document.addEventListener('keydown', function (event) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
      if ((event.key === '/' || (event.key === 'k' && (event.metaKey || event.ctrlKey))) && !typing) {
        event.preventDefault();
        open();
        return;
      }
      if (overlay.hidden) return;
      if (event.key === 'Escape') { close(); return; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        var hits = Array.prototype.slice.call(results.querySelectorAll('.hit'));
        if (!hits.length) return;
        var current = hits.findIndex(function (h) { return h.getAttribute('aria-selected') === 'true'; });
        var next = event.key === 'ArrowDown' ? Math.min(hits.length - 1, current + 1) : Math.max(0, current - 1);
        hits.forEach(function (h) { h.removeAttribute('aria-selected'); });
        hits[next].setAttribute('aria-selected', 'true');
        hits[next].scrollIntoView({ block: 'nearest' });
      }
      if (event.key === 'Enter') {
        var selected = results.querySelector('.hit[aria-selected="true"]');
        if (selected) {
          location.hash = selected.getAttribute('href');
          close();
        }
      }
    });
  }

  /* ------------------------------------------------------------- rag */
  function renderDebug(debug) {
    if (!debug) return;
    state.lastDebug = debug;
    var body = document.getElementById('debug-body');
    if (!body) return;
    var gate = debug.gate || {};
    var verdictClass = gate.verdict === 'answer' ? 'answer' : 'refuse';
    var html = '<div class="debug-grid">' +
      '<div class="debug-cell"><div class="k">gate</div><div class="v"><span class="verdict ' + verdictClass + '">' +
      esc(gate.verdict || '-') + (gate.reason ? ' / ' + esc(gate.reason) : '') + '</span></div></div>' +
      '<div class="debug-cell"><div class="k">latency</div><div class="v">' + esc(debug.latency_ms) + ' ms</div></div>' +
      '<div class="debug-cell"><div class="k">top cosine</div><div class="v">' + esc(debug.top_cosine) + '</div></div>' +
      '<div class="debug-cell"><div class="k">top bm25</div><div class="v">' + esc(debug.top_bm25) + '</div></div>' +
      '<div class="debug-cell"><div class="k">coverage</div><div class="v">' + esc(debug.coverage) + '</div></div>' +
      '<div class="debug-cell"><div class="k">weighted coverage</div><div class="v">' + esc(debug.weighted_coverage) + '</div></div>' +
      '</div>';
    html += '<div class="debug-tokens">' + (debug.tokens || []).map(function (t) {
      return '<span>' + esc(t) + '</span>';
    }).join('') + '</div>';
    html += '<table class="debug-table"><thead><tr><th>chunk</th><th>bm25</th><th>vec</th><th>rrf</th><th>rank</th></tr></thead><tbody>';
    (debug.candidates || []).forEach(function (cand) {
      html += '<tr data-selected="' + (cand.selected ? 'true' : 'false') + '">' +
        '<td class="id">' + esc(cand.id) + '</td>' +
        '<td>' + (cand.bm25 == null ? '-' : Number(cand.bm25).toFixed(2)) + '</td>' +
        '<td>' + (cand.vector == null ? '-' : Number(cand.vector).toFixed(3)) + '</td>' +
        '<td>' + (cand.rrf == null ? '-' : Number(cand.rrf).toFixed(4)) + '</td>' +
        '<td>' + (cand.rank_bm25 ? esc(cand.rank_bm25) : '&ndash;') + '/' + (cand.rank_vector ? esc(cand.rank_vector) : '&ndash;') + '</td></tr>';
    });
    html += '</tbody></table>';
    html += '<div class="debug-note">Selected for the answer: ' + (debug.selected || []).map(esc).join(', ') +
      '. Scores are BM25 over the pre-built term statistics, cosine over the stored 256-dimension hashed embeddings, and RRF (k=60) fusing the two rank lists, weighted 1 for the lexical list and 0.45 for the vector list. ' +
      'The rank column is the position in each of those two lists, so the rrf column is exactly 1/(60+lexical rank) + 0.45/(60+vector rank). ' +
      (debug.index ? 'Index: ' + debug.index.chunks + ' chunks, built in ' + debug.index.buildMs + ' ms. ' : '') +
      'Nothing leaves the browser.</div>';
    body.innerHTML = html;
  }

  /* Ask the worker for a generative answer over the chunks the local gate
     approved. Resolves to null on any problem, so the caller keeps the local
     answer: unset, unreachable, slower than 8 s, or a 429. */
  function askWorker(remote, question, localPayload, mode) {
    var ids = (localPayload.citations || []).slice(0, 5).map(function (cite) { return cite.id; });
    if (!ids.length) return Promise.resolve(null);
    return window.PrepRAG.unitTexts(ids).then(function (chunks) {
      if (!chunks.length) return null;
      return postWorker(remote, question, chunks, mode, localPayload);
    });
  }

  function postWorker(remote, question, chunks, mode, localPayload) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, 8000);
    return fetch(remote, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: question, chunks: chunks, mode: mode === 'interview' ? 'interview' : 'beginner' }),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) return null;
      return res.json();
    }).then(function (body) {
      if (!body || !body.answer || !body.grounded) return null;
      var byId = {};
      (localPayload.citations || []).forEach(function (cite) { byId[cite.id] = cite; });
      return {
        answer: body.answer,
        citations: (body.citations || []).map(function (id) {
          return byId[id] || { id: id, title: id, snippet: '', book: '', module: '' };
        }),
        grounded: true,
        provider: body.provider_used,
        model: body.model_used,
        debug: {
          provider_used: body.provider_used,
          model_used: body.model_used,
          fallback_used: Boolean(body.fallback_used),
          attempts: (body.debug && body.debug.attempts) || []
        }
      };
    }).catch(function () {
      clearTimeout(timer);
      return null;
    });
  }

  function prettyProvider(id) {
    if (!id) return '';
    if (id === 'workers-ai' || id === 'workers_ai' || id === 'workersai') return 'Workers AI';
    var text = String(id).replace(/[-_]+/g, ' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function initRag() {
    if (!window.PrepRAG || !window.SiteRagWidget) return;
    var debugBtn = document.getElementById('debug-btn');
    var drawer = document.getElementById('debug-drawer');
    debugBtn.hidden = false;
    debugBtn.addEventListener('click', function () {
      var open = !drawer.hidden;
      drawer.hidden = open;
      if (open) document.body.removeAttribute('data-debug');
      else document.body.setAttribute('data-debug', 'open');
      debugBtn.setAttribute('aria-pressed', String(!open));
      if (!open && !state.lastDebug) {
        document.getElementById('debug-body').innerHTML =
          '<div class="debug-note">Ask the widget a question and the retrieval trace appears here: the tokenised query, every candidate chunk with its BM25, cosine and RRF scores, which chunks were selected, and the citation ids.</div>';
      }
    });
    document.getElementById('debug-close').addEventListener('click', function () {
      drawer.hidden = true;
      document.body.removeAttribute('data-debug');
      debugBtn.setAttribute('aria-pressed', 'false');
    });

    window.PrepRAG.ready().then(function () {
      var stats = window.PrepRAG.status().stats;
      var subtitle = stats.chunks + ' chunks &middot; hybrid BM25 + cosine &middot; no backend';
      var hostConfig = window.PREP_CONFIG || {};
      var remote = String(hostConfig.ragApiUrl || '').trim();
      var shared = {
        tenant: hostConfig.tenant || 'prep',
        title: 'Ask the workbooks',
        accent: '#2f6fed',
        suggestions: [
          'visibility timeout and duplicate messages',
          'why a mutable default argument breaks',
          'SQS message size limit',
          'reserved vs provisioned concurrency'
        ],
        debug: true,
        mode: 'beginner',
        onResponse: function (result) {
          if (result && result.payload && result.payload.debug) renderDebug(result.payload.debug);
        }
      };
      if (remote) {
        // Worker mode. The worker gets the question and the chunks the local
        // gate already approved, and anything short of a grounded answer falls
        // straight back to the in-browser extractive answer: a blank, dead,
        // slow or rate-limited worker must never break the chat.
        shared.subtitle = stats.chunks + ' chunks · worker answers, local fallback';
        shared.localAnswer = function (message) {
          return window.PrepRAG.query(message).then(function (payload) {
            if (payload.debug) renderDebug(payload.debug);
            if (!payload.grounded) return payload; // refused locally: spend no tokens
            return askWorker(remote, message, payload, shared.mode).then(function (remotePayload) {
              if (!remotePayload) return payload;
              if (remotePayload.debug) renderDebug(remotePayload.debug);
              return remotePayload;
            });
          });
        };
      } else {
        shared.subtitle = stats.chunks + ' chunks · hybrid search · no backend';
        shared.localAnswer = function (message) {
          return window.PrepRAG.query(message).then(function (payload) {
            if (payload.debug) renderDebug(payload.debug);
            return payload;
          });
        };
      }
      // The badge says where the answer came from. Until the widget exists the
      // setter is a no-op, so the response hook can be installed before mount.
      var setBadge = function () {};
      var priorOnResponse = shared.onResponse;
      shared.onResponse = function (result) {
        if (priorOnResponse) priorOnResponse(result);
        var payload = result && result.payload;
        var provider = payload && payload.provider;
        if (provider) setBadge(prettyProvider(provider), false);
        else setBadge('Local quotes mode', true);
      };
      var instance = window.SiteRagWidget.mount(shared);
      if (instance && instance.host) {
        instance.host.classList.add('prep-rag-host');
        var chatRoot = instance.host.shadowRoot || instance.host;
        var badgeStyle = document.createElement('style');
        badgeStyle.textContent =
          '.mode-badge{display:inline-flex;align-items:center;margin-top:7px;padding:2px 8px;border-radius:999px;' +
          'border:1px solid rgba(255,255,255,.5);background:rgba(255,255,255,.16);color:#fff;' +
          'font:600 11px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.02em;white-space:nowrap}' +
          '.mode-badge[data-mode="local"]{border-color:rgba(255,255,255,.4);background:rgba(0,0,0,.22)}';
        chatRoot.appendChild(badgeStyle);
        var badgeEl = document.createElement('span');
        badgeEl.className = 'mode-badge';
        badgeEl.setAttribute('role', 'status');
        setBadge = function (name, isLocal) {
          badgeEl.textContent = name;
          badgeEl.setAttribute('data-mode', isLocal ? 'local' : 'worker');
          badgeEl.title = isLocal
            ? 'Answered in this browser from the workbooks. No model was called.'
            : 'Answered by ' + name + ' through the prep-rag worker.';
        };
        var chatHead = chatRoot.querySelector('.head');
        if (chatHead) {
          (chatHead.querySelector('.head-text') || chatHead).appendChild(badgeEl);
        }
        setBadge(remote ? prettyProvider(hostConfig.provider || 'gemini') : 'Local quotes mode', !remote);
        if (remote) {
          // Beginner / Interview switch. It only changes the instruction the
          // worker sends; the retrieval and the refusal gate are identical.
          var root = instance.host.shadowRoot || instance.host;
          var head = root.querySelector('.head');
          if (head) {
            var toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'mode-toggle';
            var paint = function () {
              var interview = shared.mode === 'interview';
              toggle.textContent = interview ? 'Interview' : 'Beginner';
              toggle.title = interview
                ? 'Interview mode: three or four spoken sentences, each claim cited'
                : 'Beginner mode: simple words and one tiny example';
              toggle.setAttribute('aria-pressed', interview ? 'true' : 'false');
            };
            toggle.addEventListener('click', function () {
              shared.mode = shared.mode === 'interview' ? 'beginner' : 'interview';
              paint();
            });
            paint();
            head.appendChild(toggle);
          }
        }
      }
    }).catch(function (err) {
      var subtitle = document.getElementById('rag-status');
      if (subtitle) subtitle.textContent = 'index unavailable: ' + err.message;
    });
  }

  /* ------------------------------------------------------------- boot */
  function boot() {
    initTheme();
    initEvents();
    getJson('manifest.json').then(function (manifest) {
      state.manifest = manifest;
      renderSidebar();
      route();
      initRag();
      buildSearchIndex().catch(function () { /* search retries on open */ });
    }).catch(function (err) {
      document.getElementById('main').innerHTML =
        '<h1>The index did not load</h1><p>' + esc(err.message) + '</p>';
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
