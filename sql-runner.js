/* In-browser SQL runner for the prep lessons.
 *
 * SQLite through sql.js, loaded lazily on the first Run Query or Check Answer:
 * a reader who only reads never downloads the 688 KB WebAssembly file. Every
 * sandbox starts from the same seed, so a learner can reset and start over.
 * This is SQLite, not PostgreSQL or MySQL: the card says so, and drills that
 * test dialect behaviour carry their own note.
 */
(function () {
  'use strict';

  var SQLJS_VERSION = '1.17.0';
  var SQLJS_BASE = 'https://cdn.jsdelivr.net/npm/sql.js@' + SQLJS_VERSION + '/dist/';
  var loading = null;
  var SQL = null;

  var SEED = [
    'CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT UNIQUE, country TEXT);',
    "INSERT INTO customers VALUES (1, 'asha@example.com', 'IN'), (2, 'ravi@example.com', 'IN'), (3, 'meera@example.com', 'US'), (4, 'john@example.com', 'US'), (5, 'lin@example.com', 'SG');",
    'CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, total_cents INTEGER, status TEXT, created_at TEXT);',
    "INSERT INTO orders VALUES (1, 1, 12500, 'paid', '2026-03-01'), (2, 1, 25000, 'pending', '2026-03-05'), (3, 2, 100000, 'paid', '2026-02-20'), (4, 3, 4999, 'failed', '2026-03-11'), (5, 3, 78000, 'paid', '2026-01-15'), (6, 4, 30000, 'paid', '2026-03-09'), (7, 5, 1200, 'pending', '2026-03-12');",
    'CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER, version INTEGER);',
    'INSERT INTO accounts VALUES (42, 5000, 7), (43, 100, 1);',
    "INSERT INTO orders VALUES (8, NULL, 900, 'paid', '2026-03-13');",
    'CREATE INDEX idx_orders_customer ON orders (customer_id);'
  ];

  function loadSqlJs() {
    if (SQL) return Promise.resolve(SQL);
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = SQLJS_BASE + 'sql-wasm.js';
      script.onload = function () {
        window.initSqlJs({ locateFile: function (file) { return SQLJS_BASE + file; } })
          .then(function (sql) { SQL = sql; resolve(sql); })
          .catch(reject);
      };
      script.onerror = function () { reject(new Error('Could not load the SQL engine.')); };
      document.head.appendChild(script);
    });
    return loading;
  }

  function freshDb() {
    return loadSqlJs().then(function (sql) {
      var db = new sql.Database();
      SEED.forEach(function (statement) { db.run(statement); });
      return db;
    });
  }

  function runQuery(db, text) {
    var rows = db.exec(text);
    if (!rows.length) return { columns: [], rows: [] };
    var last = rows[rows.length - 1];
    return { columns: last.columns, rows: last.values };
  }

  function normalize(rows, ordered) {
    var mapped = rows.map(function (row) {
      return row.map(function (cell) {
        if (cell === null || cell === undefined) return '∅';
        if (typeof cell === 'number') return String(Math.round(cell * 1e6) / 1e6);
        return String(cell).trim();
      }).join('|');
    });
    return ordered ? mapped : mapped.slice().sort();
  }

  function compare(actual, expected, ordered) {
    var a = normalize(actual.rows, ordered);
    var b = normalize(expected.rows, ordered);
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function table(result, limit) {
    var wrap = el('div', 'sql-table-wrap');
    if (!result.columns.length) {
      wrap.appendChild(el('p', 'sql-empty', 'The query ran and returned no rows.'));
      return wrap;
    }
    var html = '<table class="sql-table"><thead><tr>';
    result.columns.forEach(function (c) { html += '<th>' + String(c).replace(/[<>&]/g, '') + '</th>'; });
    html += '</tr></thead><tbody>';
    var shown = result.rows.slice(0, limit || 50);
    shown.forEach(function (row) {
      html += '<tr>';
      row.forEach(function (cell) {
        var value = cell === null ? 'NULL' : String(cell);
        html += '<td>' + value.replace(/[<>&]/g, function (ch) {
          return { '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch];
        }) + '</td>';
      });
      html += '</tr>';
    });
    html += '</tbody></table>';
    wrap.innerHTML = html;
    if (result.rows.length > shown.length) {
      wrap.appendChild(el('p', 'sql-empty', 'Showing ' + shown.length + ' of ' + result.rows.length + ' rows.'));
    }
    return wrap;
  }

  function buildCard(exercise) {
    var card = el('article', 'exercise sql-exercise');
    card.setAttribute('data-ex', exercise.id);
    card.id = exercise.id;

    var head = el('div', 'ex-head');
    head.appendChild(el('span', 'ex-level', exercise.level));
    head.appendChild(el('h4', 'ex-title', exercise.title));
    var state = el('span', 'ex-state');
    if (window.localStorage && localStorage.getItem('prep.sql.done.' + exercise.id) === 'passed') {
      state.textContent = 'passed';
      state.className = 'ex-state is-passed';
    }
    head.appendChild(state);
    card.appendChild(head);

    if (exercise.prompt) {
      var prompt = el('p', 'ex-prompt');
      prompt.textContent = exercise.prompt;
      card.appendChild(prompt);
    }

    if (exercise.dialect) {
      card.appendChild(el('p', 'sql-dialect', exercise.dialect));
    }

    var editor = el('div', 'editor');
    var gutter = el('div', 'gutter');
    gutter.setAttribute('aria-hidden', 'true');
    var area = el('textarea', 'code-area');
    area.spellcheck = false;
    area.setAttribute('aria-label', exercise.title + ' SQL editor');
    var draftKey = 'prep.sql.draft.' + exercise.id;
    area.value = (window.localStorage && localStorage.getItem(draftKey)) || exercise.starter || '';
    editor.appendChild(gutter);
    editor.appendChild(area);
    card.appendChild(editor);

    function sync() {
      var lines = area.value.split('\n').length;
      var text = '';
      for (var i = 1; i <= lines; i++) text += i + '\n';
      gutter.textContent = text;
      gutter.scrollTop = area.scrollTop;
    }
    sync();
    area.addEventListener('input', function () {
      sync();
      try { localStorage.setItem(draftKey, area.value); } catch (err) { /* private mode */ }
    });
    area.addEventListener('scroll', sync);
    area.addEventListener('keydown', function (event) {
      if (event.key !== 'Tab') return;
      event.preventDefault();
      var start = area.selectionStart;
      area.value = area.value.slice(0, start) + '    ' + area.value.slice(area.selectionEnd);
      area.selectionStart = area.selectionEnd = start + 4;
      sync();
    });

    var actions = el('div', 'ex-actions');
    var runBtn = el('button', 'ex-btn ex-btn-primary', 'Run Query');
    runBtn.type = 'button';
    var checkBtn = el('button', 'ex-btn', 'Check Answer');
    checkBtn.type = 'button';
    var hintBtn = el('button', 'ex-btn ex-btn-ghost', 'Show Hint');
    hintBtn.type = 'button';
    var solBtn = el('button', 'ex-btn ex-btn-ghost', 'Reveal Solution');
    solBtn.type = 'button';
    var resetBtn = el('button', 'ex-btn ex-btn-ghost', 'Reset DB');
    resetBtn.type = 'button';
    [runBtn, checkBtn, hintBtn, solBtn, resetBtn].forEach(function (btn) { actions.appendChild(btn); });
    actions.appendChild(el('span', 'py-badge', 'Runs in browser · SQLite (sql.js)'));
    card.appendChild(actions);

    var hint = el('p', 'ex-hint');
    hint.hidden = true;
    hint.textContent = exercise.hint || '';
    card.appendChild(hint);

    var output = el('div', 'ex-output');
    output.hidden = true;
    var status = el('p', 'ex-status');
    var resultHost = el('div');
    output.appendChild(status);
    output.appendChild(resultHost);
    card.appendChild(output);

    var seedPreview = el('details', 'sql-seed');
    seedPreview.appendChild(el('summary', null, 'Show the seeded tables'));
    var seedBody = el('div', 'sql-seed-body');
    seedPreview.appendChild(seedBody);
    card.appendChild(seedPreview);
    var seedLoaded = false;
    seedPreview.addEventListener('toggle', function () {
      if (!seedPreview.open || seedLoaded) return;
      seedLoaded = true;
      freshDb().then(function (db) {
        ['customers', 'orders', 'accounts'].forEach(function (name) {
          seedBody.appendChild(el('h5', 'sql-seed-title', name));
          seedBody.appendChild(table(runQuery(db, 'SELECT * FROM ' + name), 20));
        });
        db.close();
      }).catch(function (err) {
        seedBody.appendChild(el('p', 'sql-exempt', String(err.message || err)));
      });
    });

    function busy(label) {
      runBtn.disabled = true;
      checkBtn.disabled = true;
      output.hidden = false;
      status.className = 'ex-status is-busy';
      status.textContent = label;
    }

    function done() {
      runBtn.disabled = false;
      checkBtn.disabled = false;
    }

    runBtn.addEventListener('click', function () {
      busy(SQL ? 'Running…' : 'Loading the SQL engine (about 700 KB, once per browser)…');
      freshDb().then(function (db) {
        var result;
        try {
          result = runQuery(db, area.value);
        } catch (err) {
          status.className = 'ex-status is-fail';
          status.textContent = 'SQLite says: ' + String(err.message || err);
          resultHost.innerHTML = '';
          db.close();
          done();
          return;
        }
        status.className = 'ex-status is-ok';
        status.textContent = result.rows.length + (result.rows.length === 1 ? ' row.' : ' rows.');
        resultHost.innerHTML = '';
        resultHost.appendChild(table(result));
        db.close();
        done();
      }).catch(function (err) {
        status.className = 'ex-status is-fail';
        status.textContent = String(err.message || err);
        done();
      });
    });

    checkBtn.addEventListener('click', function () {
      busy(SQL ? 'Checking…' : 'Loading the SQL engine (about 700 KB, once per browser)…');
      Promise.all([freshDb(), freshDb()]).then(function (pair) {
        var learner = pair[0], reference = pair[1];
        var actual, expected;
        try {
          actual = runQuery(learner, area.value);
        } catch (err) {
          status.className = 'ex-status is-fail';
          status.textContent = 'SQLite says: ' + String(err.message || err);
          resultHost.innerHTML = '';
          learner.close(); reference.close(); done();
          return;
        }
        expected = runQuery(reference, exercise.expected);
        var ok = compare(actual, expected, Boolean(exercise.ordered));
        status.className = 'ex-status ' + (ok ? 'is-ok' : 'is-fail');
        status.textContent = ok
          ? 'Correct. Your rows match the expected result.'
          : 'Not yet. Your result has ' + actual.rows.length + ' row(s); the expected result has ' + expected.rows.length + '.';
        resultHost.innerHTML = '';
        resultHost.appendChild(el('h5', 'sql-seed-title', 'your result'));
        resultHost.appendChild(table(actual));
        if (!ok) {
          resultHost.appendChild(el('h5', 'sql-seed-title', 'expected result'));
          resultHost.appendChild(table(expected));
        }
        if (ok) {
          state.textContent = 'passed';
          state.className = 'ex-state is-passed';
          try { localStorage.setItem('prep.sql.done.' + exercise.id, 'passed'); } catch (err) { /* ignore */ }
        }
        learner.close(); reference.close(); done();
      }).catch(function (err) {
        status.className = 'ex-status is-fail';
        status.textContent = String(err.message || err);
        done();
      });
    });

    hintBtn.addEventListener('click', function () {
      hint.hidden = !hint.hidden;
      hintBtn.textContent = hint.hidden ? 'Show Hint' : 'Hide Hint';
    });

    solBtn.addEventListener('click', function () {
      area.value = exercise.solution || exercise.expected || '';
      sync();
      try { localStorage.setItem(draftKey, area.value); } catch (err) { /* ignore */ }
    });

    resetBtn.addEventListener('click', function () {
      output.hidden = true;
      resultHost.innerHTML = '';
      status.textContent = '';
    });

    return card;
  }

  function mount(host, exercises) {
    if (!host || !exercises || !exercises.length) return;
    var section = el('section', 'section exercises');
    section.id = 'sql-exercises';
    section.appendChild(el('h2', null, 'Interactive SQL exercises (' + exercises.length + ')'));
    var note = el('p', 'ex-note');
    note.textContent = 'Real SQL against a real SQLite database in your browser, seeded with the customers, orders and accounts tables the book uses. Nothing is sent anywhere.';
    section.appendChild(note);
    var lab = el('p', 'ex-note');
    var link = el('a', 'sql-lab-link', 'Open the full SQL Lab');
    link.href = 'https://vejjukrishnasairuthvik.github.io/sql-lab/';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    lab.appendChild(link);
    lab.appendChild(document.createTextNode(' for a bigger scratchpad.'));
    section.appendChild(lab);
    exercises.forEach(function (exercise) { section.appendChild(buildCard(exercise)); });
    host.appendChild(section);
  }

  /* Exposed so the build's verification script can grade every exercise with
     exactly the comparison the runner uses, rather than a second copy of it. */
  window.PrepSqlRunner = {
    mount: mount,
    test: { seed: SEED, normalize: normalize, compare: compare, runQuery: runQuery, loadSqlJs: loadSqlJs, fresh: freshDb }
  };
})();
