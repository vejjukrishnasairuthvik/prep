/* Practice arena: every interactive exercise on the site in one place, with
 * filters and a Next Unsolved button. It only links to the exercise on its
 * lesson page; the exercise itself runs there, so there is one implementation.
 */
(function () {
  'use strict';

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function getJson(path) {
    return fetch(path, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error(path + ' -> ' + res.status);
      return res.json();
    });
  }

  function done(id, kind) {
    try {
      return localStorage.getItem('prep.' + kind + '.done.' + id) === 'passed';
    } catch (err) {
      return false;
    }
  }

  var LEVEL = { 'Warm-up': 'Easy', 'Core': 'Medium', 'Twist': 'Hard' };

  function build() {
    return Promise.all([
      getJson('exercises.json').catch(function () { return {}; }),
      getJson('sql-exercises.json').catch(function () { return {}; }),
      getJson('aws-widgets.json').catch(function () { return {}; }),
      getJson('manifest.json')
    ]).then(function (parts) {
      var py = parts[0], sql = parts[1], aws = parts[2], manifest = parts[3];
      var bySlug = {};
      manifest.books.forEach(function (book) {
        (book.modules || []).forEach(function (mod) {
          bySlug[mod.slug] = { key: book.key, id: mod.id, title: mod.title, track: book.track || 2 };
        });
      });
      var items = [];
      function add(source, kind, label) {
        Object.keys(source).forEach(function (slug) {
          var mod = bySlug[slug] || { key: 'start', id: slug, title: slug, track: 1 };
          source[slug].forEach(function (exercise) {
            items.push({
              id: exercise.id,
              kind: kind,
              label: label,
              level: LEVEL[exercise.level] || 'Medium',
              rawLevel: exercise.level,
              title: exercise.title,
              lesson: mod.id + ' ' + mod.title,
              href: '#/book/' + mod.key + '/m/' + slug + '~' + exercise.id,
              done: done(exercise.id, kind)
            });
          });
        });
      }
      add(py, 'py', 'Python');
      add(sql, 'sql', 'SQL');
      add(aws, 'aws', 'AWS');
      return items;
    });
  }

  function mount(main) {
    main.innerHTML = '<div class="crumbs"><a href="#/">Overview</a><span class="sep">/</span><span>Practice</span></div>' +
      '<div class="page-head"><h1>Practice arena</h1>' +
      '<p class="lede">Every interactive exercise on the site, filtered however you want to grind. Pick one and it opens on its lesson, with your code still where you left it.</p></div>' +
      '<div id="practice-root"><p class="lede">Loading exercises…</p></div>';

    var root = document.getElementById('practice-root');
    build().then(function (items) {
      var filters = { kind: 'all', track: 'all', level: 'all', unsolved: false };
      var solved = items.filter(function (item) { return item.done; }).length;

      var head = el('div', 'practice-summary');
      head.appendChild(el('span', 'pill accent', items.length + ' exercises'));
      head.appendChild(el('span', 'pill', solved + ' passed'));
      head.appendChild(el('span', 'pill', (items.length - solved) + ' to go'));
      root.innerHTML = '';
      root.appendChild(head);

      var chipRow = el('div', 'chips');
      function chip(group, value, text) {
        var button = el('button', 'chip', text);
        button.type = 'button';
        button.addEventListener('click', function () {
          filters[group] = value;
          paint();
        });
        button.dataset.group = group;
        button.dataset.value = value;
        return button;
      }
      var groups = [
        ['kind', [['all', 'All kinds'], ['py', 'Python'], ['sql', 'SQL'], ['aws', 'AWS']]],
        ['track', [['all', 'All tracks'], ['1', 'Track 1'], ['2', 'Track 2']]],
        ['level', [['all', 'Any level'], ['Easy', 'Easy'], ['Medium', 'Medium'], ['Hard', 'Hard']]]
      ];
      groups.forEach(function (group) {
        var row = el('div', 'chip-row');
        group[1].forEach(function (pair) { row.appendChild(chip(group[0], pair[0], pair[1])); });
        chipRow.appendChild(row);
      });
      var unsolvedChip = el('button', 'chip', 'Unsolved only');
      unsolvedChip.type = 'button';
      unsolvedChip.dataset.group = 'unsolved';
      unsolvedChip.addEventListener('click', function () {
        filters.unsolved = !filters.unsolved;
        paint();
      });
      var unsolvedRow = el('div', 'chip-row');
      unsolvedRow.appendChild(unsolvedChip);
      var nextBtn = el('button', 'ex-btn ex-btn-primary', 'Next Unsolved');
      nextBtn.type = 'button';
      unsolvedRow.appendChild(nextBtn);
      chipRow.appendChild(unsolvedRow);
      root.appendChild(chipRow);

      var list = el('div', 'practice-list');
      root.appendChild(list);

      function visible() {
        return items.filter(function (item) {
          if (filters.kind !== 'all' && item.kind !== filters.kind) return false;
          if (filters.track !== 'all' && String(item.track) !== filters.track) return false;
          if (filters.level !== 'all' && item.level !== filters.level) return false;
          if (filters.unsolved && item.done) return false;
          return true;
        });
      }

      function paint() {
        chipRow.querySelectorAll('.chip').forEach(function (button) {
          var group = button.dataset.group;
          var active = group === 'unsolved' ? filters.unsolved : filters[group] === button.dataset.value;
          button.classList.toggle('is-active', active);
        });
        var shown = visible();
        list.innerHTML = '';
        if (!shown.length) {
          list.appendChild(el('p', 'lede', 'Nothing matches those filters. Widen one of them.'));
          return;
        }
        shown.forEach(function (item) {
          var row = el('a', 'practice-item' + (item.done ? ' is-done' : ''));
          row.href = item.href;
          row.appendChild(el('span', 'pi-kind ' + 'kind-' + item.kind, item.label));
          row.appendChild(el('span', 'pi-level', item.level));
          row.appendChild(el('span', 'pi-title', item.title));
          row.appendChild(el('span', 'pi-lesson', item.lesson));
          row.appendChild(el('span', 'pi-state', item.done ? 'passed' : ''));
          list.appendChild(row);
        });
      }

      nextBtn.addEventListener('click', function () {
        var shown = visible();
        var target = shown.filter(function (item) { return !item.done; })[0] || shown[0];
        if (target) window.location.hash = target.href.replace(/^#/, '');
      });

      paint();
    }).catch(function (err) {
      root.innerHTML = '<p class="lede">Could not load the exercises: ' + String(err.message || err) + '</p>';
    });
  }

  window.PrepPractice = { mount: mount };
})();
