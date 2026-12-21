/* In-browser Python runner for the prep lessons.
 *
 * The worker is created on the first Run click, never on page load, so a reader
 * who only reads costs nothing. One worker is shared by every exercise on the
 * page and runs are serialised. A run that exceeds 5 seconds terminates the
 * worker, which is the only reliable way to stop an infinite loop in Python
 * inside a browser, and the next run quietly starts a fresh one.
 */
(function () {
  'use strict';

  var WORKER_URL = 'py-worker.js';
  var TIMEOUT_MS = 5000;
  var BADGE = 'Runs in browser · Python 3.14 (Pyodide)';
  var worker = null;
  var bootPromise = null;
  var sequence = 0;
  var pending = {};
  var booted = false;
  var queue = Promise.resolve();

  function startWorker() {
    var next = new Worker(WORKER_URL, { type: 'module' });
    next.onmessage = function (event) {
      var message = event.data || {};
      if (message.type === 'booted' && bootPromise) {
        booted = true;
        bootPromise.resolve();
        bootPromise = null;
        return;
      }
      if (message.type === 'boot-failed' && bootPromise) {
        bootPromise.reject(new Error(message.error || 'Python failed to load'));
        bootPromise = null;
        return;
      }
      if (message.type !== 'result') return;
      var entry = pending[message.id];
      if (!entry) return;
      delete pending[message.id];
      clearTimeout(entry.timer);
      booted = true;
      entry.resolve(message);
    };
    next.onerror = function (event) {
      var message = (event && event.message) || 'the Python worker failed to start';
      Object.keys(pending).forEach(function (id) {
        clearTimeout(pending[id].timer);
        pending[id].reject(new Error(message));
        delete pending[id];
      });
    };
    return next;
  }

  function stopWorker() {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    booted = false;
    bootPromise = null;
  }

  /* Loading Python is not the learner's code: give it its own budget so a slow
     first download is never reported as a timeout. */
  function ensureBooted() {
    if (booted && worker) return Promise.resolve();
    if (bootPromise) return bootPromise.promise;
    if (!worker) worker = startWorker();
    var deferred = {};
    deferred.promise = new Promise(function (resolve, reject) {
      deferred.resolve = resolve;
      deferred.reject = reject;
    });
    bootPromise = deferred;
    worker.postMessage({ type: 'boot' });
    var guard = setTimeout(function () {
      if (!bootPromise) return;
      bootPromise = null;
      stopWorker();
      deferred.reject(new Error('Python took too long to load. Check the connection and try again.'));
    }, 90000);
    deferred.promise.then(function () { clearTimeout(guard); }, function () { clearTimeout(guard); });
    return deferred.promise;
  }

  function runOnce(payload) {
    return ensureBooted().then(function () {
      if (!worker) worker = startWorker();
      var id = ++sequence;
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () {
          delete pending[id];
          stopWorker();
          var error = new Error('timeout');
          error.timeout = true;
          reject(error);
        }, TIMEOUT_MS);
        pending[id] = { resolve: resolve, reject: reject, timer: timer };
        worker.postMessage({
          type: 'run',
          id: id,
          code: payload.code,
          tests: payload.tests || []
        });
      });
    });
  }

  function run(payload) {
    var job = queue.then(function () { return runOnce(payload); });
    queue = job.catch(function () {});
    return job;
  }

  function storageGet(key, fallback) {
    try {
      var value = window.localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch (err) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (err) {
      /* private mode: drafts simply do not persist */
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function syncGutter(textarea, gutter) {
    var lines = textarea.value.split('\n').length;
    if (gutter.childElementCount !== lines) {
      var html = '';
      for (var i = 1; i <= lines; i++) html += i + '\n';
      gutter.textContent = html;
    }
    gutter.scrollTop = textarea.scrollTop;
  }

  function buildCard(exercise) {
    var card = el('article', 'exercise');
    card.setAttribute('data-ex', exercise.id);
    card.id = exercise.id;

    var head = el('div', 'ex-head');
    head.appendChild(el('span', 'ex-level', exercise.level));
    head.appendChild(el('h4', 'ex-title', exercise.title));
    var state = el('span', 'ex-state');
    if (storageGet('prep.py.done.' + exercise.id, '') === 'passed') {
      state.textContent = 'passed';
      state.className = 'ex-state is-passed';
    }
    head.appendChild(state);
    card.appendChild(head);

    if (exercise.prompt) {
      var prompt = el('p', 'ex-prompt');
      /* Backticks in the prompt mark code, the same convention the lessons use. */
      exercise.prompt.split(/`([^`]+)`/).forEach(function (part, index) {
        if (!part) return;
        if (index % 2 === 1) {
          prompt.appendChild(el('code', null, part));
        } else {
          prompt.appendChild(document.createTextNode(part));
        }
      });
      card.appendChild(prompt);
    }

    var wrap = el('div', 'editor');
    var gutter = el('div', 'gutter');
    gutter.setAttribute('aria-hidden', 'true');
    var area = el('textarea', 'code-area');
    area.spellcheck = false;
    area.setAttribute('autocapitalize', 'off');
    area.setAttribute('autocomplete', 'off');
    area.setAttribute('aria-label', exercise.title + ' code editor');
    var draftKey = 'prep.py.draft.' + exercise.id;
    area.value = storageGet(draftKey, exercise.starter || '');
    wrap.appendChild(gutter);
    wrap.appendChild(area);
    card.appendChild(wrap);
    syncGutter(area, gutter);

    area.addEventListener('input', function () {
      syncGutter(area, gutter);
      storageSet(draftKey, area.value);
    });
    area.addEventListener('scroll', function () { syncGutter(area, gutter); });
    area.addEventListener('keydown', function (event) {
      if (event.key !== 'Tab') return;
      event.preventDefault();
      var start = area.selectionStart;
      var end = area.selectionEnd;
      if (event.shiftKey) {
        var before = area.value.slice(0, start);
        var lineStart = before.lastIndexOf('\n') + 1;
        var chunk = area.value.slice(lineStart, end);
        var dedented = chunk.replace(/^ {1,4}/gm, '');
        area.value = area.value.slice(0, lineStart) + dedented + area.value.slice(end);
        area.selectionStart = area.selectionEnd = Math.max(lineStart, start - (chunk.length - dedented.length));
      } else {
        area.value = area.value.slice(0, start) + '    ' + area.value.slice(end);
        area.selectionStart = area.selectionEnd = start + 4;
      }
      syncGutter(area, gutter);
      storageSet(draftKey, area.value);
    });

    var actions = el('div', 'ex-actions');
    var runBtn = el('button', 'ex-btn ex-btn-primary', 'Run Code');
    runBtn.type = 'button';
    var testBtn = el('button', 'ex-btn', 'Run Tests');
    testBtn.type = 'button';
    var hintBtn = el('button', 'ex-btn ex-btn-ghost', 'Show Hint');
    hintBtn.type = 'button';
    var solBtn = el('button', 'ex-btn ex-btn-ghost', 'Reveal Solution');
    solBtn.type = 'button';
    var resetBtn = el('button', 'ex-btn ex-btn-ghost', 'Reset Code');
    resetBtn.type = 'button';
    [runBtn, testBtn, hintBtn, solBtn, resetBtn].forEach(function (btn) { actions.appendChild(btn); });
    actions.appendChild(el('span', 'py-badge', BADGE));
    card.appendChild(actions);

    var hint = el('p', 'ex-hint');
    hint.hidden = true;
    hint.textContent = exercise.hint || '';
    card.appendChild(hint);

    var output = el('div', 'ex-output');
    output.hidden = true;
    var status = el('p', 'ex-status');
    var stdout = el('pre', 'ex-stdout');
    var testList = el('ul', 'ex-tests');
    output.appendChild(status);
    output.appendChild(stdout);
    output.appendChild(testList);
    card.appendChild(output);

    function setBusy(busy, label) {
      [runBtn, testBtn].forEach(function (btn) { btn.disabled = busy; });
      if (busy) {
        output.hidden = false;
        status.className = 'ex-status is-busy';
        status.textContent = label || 'Running…';
      }
    }

    function showError(err) {
      output.hidden = false;
      testList.innerHTML = '';
      stdout.textContent = '';
      if (err && err.timeout) {
        status.className = 'ex-status is-fail';
        status.textContent = 'Timed out after 5 seconds. The Python worker was stopped, so a runaway loop cannot freeze the page. Fix the loop and run again.';
      } else {
        status.className = 'ex-status is-fail';
        status.textContent = (err && err.message) || 'Something went wrong.';
      }
    }

    function render(message, withTests) {
      output.hidden = false;
      stdout.textContent = message.stdout || '';
      stdout.hidden = !message.stdout;
      testList.innerHTML = '';
      if (!message.ok) {
        status.className = 'ex-status is-fail';
        status.textContent = 'Your code raised an error:';
        var trace = el('pre', 'ex-trace');
        trace.textContent = message.error || '';
        testList.appendChild(trace);
        return;
      }
      if (!withTests) {
        status.className = 'ex-status is-ok';
        status.textContent = message.stdout ? 'Ran without errors.' : 'Ran without errors and printed nothing. Use print() to see a value.';
        return;
      }
      var passed = message.tests.filter(function (t) { return t.passed; }).length;
      var all = message.tests.length;
      status.className = 'ex-status ' + (passed === all ? 'is-ok' : 'is-fail');
      status.textContent = passed + ' of ' + all + ' tests passed' + (passed === all ? '.' : '. Keep going.');
      message.tests.forEach(function (test) {
        var item = el('li', test.passed ? 'pass' : 'fail');
        item.appendChild(el('span', 'test-mark', test.passed ? '✓' : '✗'));
        item.appendChild(el('span', 'test-name', test.name));
        if (!test.passed && test.message) {
          item.appendChild(el('span', 'test-msg', test.message));
        }
        testList.appendChild(item);
      });
      if (passed === all) {
        state.textContent = 'passed';
        state.className = 'ex-state is-passed';
        storageSet('prep.py.done.' + exercise.id, 'passed');
        card.dispatchEvent(new CustomEvent('prep-exercise-passed', { bubbles: true, detail: exercise.id }));
      }
    }

    runBtn.addEventListener('click', function () {
      setBusy(true, booted ? 'Running…' : 'Loading Python 3.14 (about 10 MB, once per browser)…');
      run({ code: area.value, tests: [] }).then(function (message) {
        setBusy(false);
        render(message, false);
      }).catch(showError).then(function () { setBusy(false); });
    });

    testBtn.addEventListener('click', function () {
      setBusy(true, booted ? 'Running tests…' : 'Loading Python 3.14 (about 10 MB, once per browser)…');
      run({ code: area.value, tests: exercise.tests || [] }).then(function (message) {
        setBusy(false);
        render(message, true);
      }).catch(showError).then(function () { setBusy(false); });
    });

    hintBtn.addEventListener('click', function () {
      hint.hidden = !hint.hidden;
      hintBtn.textContent = hint.hidden ? 'Show Hint' : 'Hide Hint';
    });

    solBtn.addEventListener('click', function () {
      area.value = exercise.solution || '';
      syncGutter(area, gutter);
      storageSet(draftKey, area.value);
      solBtn.textContent = 'Solution loaded';
      setTimeout(function () { solBtn.textContent = 'Reveal Solution'; }, 1600);
    });

    resetBtn.addEventListener('click', function () {
      area.value = exercise.starter || '';
      syncGutter(area, gutter);
      storageSet(draftKey, area.value);
      output.hidden = true;
    });

    return card;
  }

  function mount(host, exercises) {
    if (!host || !exercises || !exercises.length) return;
    var section = el('section', 'section exercises');
    section.id = 'exercises';
    var heading = el('h2', null, 'Interactive exercises (' + exercises.length + ')');
    section.appendChild(heading);
    var note = el('p', 'ex-note');
    note.textContent = 'These run in your browser with real Python. Nothing is sent anywhere, and your code is saved on this device.';
    section.appendChild(note);
    exercises.forEach(function (exercise) {
      section.appendChild(buildCard(exercise));
    });
    host.appendChild(section);
  }

  window.PrepPyRunner = { mount: mount };
})();
