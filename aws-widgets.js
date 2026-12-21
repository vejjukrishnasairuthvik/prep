/* Interactive AWS practice widgets.
 *
 * There is no fake cloud here: these grade an answer the learner gives, and
 * explain the rule behind it. Three kinds:
 *   mcq   - a scenario with options, each with its own reason
 *   iam   - pick Allow or Deny, then see the evaluation the IAM docs describe
 *   calc  - type the number, and see the working once you check
 */
(function () {
  'use strict';

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function store(key, value) {
    try { localStorage.setItem(key, value); } catch (err) { /* private mode */ }
  }

  function load(key) {
    try { return localStorage.getItem(key); } catch (err) { return null; }
  }

  /* The evaluation order from the IAM documentation, as taught in Module 3.1:
     an explicit deny anywhere wins; then a boundary or SCP that does not allow
     denies; then same-account identity and resource policies are a union. */
  function evaluateIam(entry) {
    var steps = [];
    var deny = null;
    if (entry.identity === 'deny') deny = 'identity policy';
    if (entry.resource === 'deny') deny = deny || 'resource policy';
    if (entry.boundary === 'deny') deny = deny || 'permissions boundary';
    if (entry.scp === 'deny') deny = deny || 'service control policy';
    if (deny) {
      steps.push('Explicit Deny in the ' + deny + ': an explicit deny always wins, whatever else allows.');
      return { decision: 'Deny', steps: steps };
    }
    if (entry.scp === 'allow-required') {
      steps.push('An SCP is attached and it does not allow this action: the organization rule is an intersection, so the request is denied.');
      return { decision: 'Deny', steps: steps };
    }
    if (entry.boundary === 'allow-required') {
      steps.push('A permissions boundary is attached and it does not allow this action: the boundary is an intersection with the identity policy, so the request is denied.');
      return { decision: 'Deny', steps: steps };
    }
    if (entry.identity === 'allow' || entry.resource === 'allow') {
      steps.push('No explicit deny, no boundary or SCP narrowing it, and at least one policy allows it: in the same account, identity and resource policies are a union, so the request is allowed.');
      return { decision: 'Allow', steps: steps };
    }
    steps.push('Nothing allows the action. AWS denies by default, so the request is denied.');
    return { decision: 'Deny', steps: steps };
  }

  function buildMcq(widget) {
    var card = el('article', 'exercise aws-widget');
    card.setAttribute('data-ex', widget.id);
    card.id = widget.id;
    var head = el('div', 'ex-head');
    head.appendChild(el('span', 'ex-level', widget.level));
    head.appendChild(el('h4', 'ex-title', widget.title));
    var state = el('span', 'ex-state', load('prep.aws.done.' + widget.id) === 'passed' ? 'passed' : '');
    if (state.textContent) state.className = 'ex-state is-passed';
    head.appendChild(state);
    card.appendChild(head);
    card.appendChild(el('p', 'ex-prompt', widget.prompt));

    var list = el('div', 'aws-options');
    var answered = false;
    widget.options.forEach(function (option, index) {
      var button = el('button', 'aws-option');
      button.type = 'button';
      button.appendChild(el('span', 'aws-option-key', String.fromCharCode(65 + index)));
      button.appendChild(el('span', 'aws-option-text', option.text));
      button.addEventListener('click', function () {
        if (answered) return;
        answered = true;
        var correct = Boolean(option.correct);
        button.classList.add(correct ? 'is-right' : 'is-wrong');
        var why = el('p', 'aws-why', (correct ? 'Correct. ' : 'Not this one. ') + option.why);
        card.appendChild(why);
        if (!correct) {
          widget.options.forEach(function (other, i) {
            if (other.correct) {
              var note = el('p', 'aws-why is-right-answer', 'The answer is ' + String.fromCharCode(65 + i) + ': ' + other.why);
              card.appendChild(note);
            }
          });
        } else {
          state.textContent = 'passed';
          state.className = 'ex-state is-passed';
          store('prep.aws.done.' + widget.id, 'passed');
        }
      });
      list.appendChild(button);
    });
    card.appendChild(list);
    if (widget.hint) {
      var hintBtn = el('button', 'ex-btn ex-btn-ghost', 'Show Hint');
      hintBtn.type = 'button';
      var hint = el('p', 'ex-hint');
      hint.hidden = true;
      hint.textContent = widget.hint;
      hintBtn.addEventListener('click', function () {
        hint.hidden = !hint.hidden;
        hintBtn.textContent = hint.hidden ? 'Show Hint' : 'Hide Hint';
      });
      var actions = el('div', 'ex-actions');
      actions.appendChild(hintBtn);
      actions.appendChild(el('span', 'py-badge', 'Browser only · no AWS call'));
      card.appendChild(actions);
      card.appendChild(hint);
    }
    return card;
  }

  function buildIam(widget) {
    var card = el('article', 'exercise aws-widget');
    card.setAttribute('data-ex', widget.id);
    card.id = widget.id;
    var head = el('div', 'ex-head');
    head.appendChild(el('span', 'ex-level', widget.level));
    head.appendChild(el('h4', 'ex-title', widget.title));
    var state = el('span', 'ex-state', load('prep.aws.done.' + widget.id) === 'passed' ? 'passed' : '');
    if (state.textContent) state.className = 'ex-state is-passed';
    head.appendChild(state);
    card.appendChild(head);
    card.appendChild(el('p', 'ex-prompt', widget.prompt));

    var facts = el('ul', 'iam-facts');
    widget.facts.forEach(function (fact) { facts.appendChild(el('li', null, fact)); });
    card.appendChild(facts);

    var actions = el('div', 'ex-actions');
    var allowBtn = el('button', 'ex-btn ex-btn-primary', 'Allow');
    var denyBtn = el('button', 'ex-btn', 'Deny');
    allowBtn.type = 'button';
    denyBtn.type = 'button';
    actions.appendChild(allowBtn);
    actions.appendChild(denyBtn);
    actions.appendChild(el('span', 'py-badge', 'Browser only · no AWS call'));
    card.appendChild(actions);

    var output = el('div', 'ex-output');
    output.hidden = true;
    var status = el('p', 'ex-status');
    var steps = el('ol', 'iam-steps');
    output.appendChild(status);
    output.appendChild(steps);
    card.appendChild(output);

    function answer(choice) {
      var evaluated = evaluateIam(widget.policy);
      var ok = choice === evaluated.decision;
      status.className = 'ex-status ' + (ok ? 'is-ok' : 'is-fail');
      status.textContent = ok
        ? 'Correct: ' + evaluated.decision + '.'
        : 'Not this one: the answer is ' + evaluated.decision + '.';
      steps.innerHTML = '';
      evaluated.steps.forEach(function (step) { steps.appendChild(el('li', null, step)); });
      output.hidden = false;
      allowBtn.disabled = true;
      denyBtn.disabled = true;
      if (ok) {
        state.textContent = 'passed';
        state.className = 'ex-state is-passed';
        store('prep.aws.done.' + widget.id, 'passed');
      }
    }
    allowBtn.addEventListener('click', function () { answer('Allow'); });
    denyBtn.addEventListener('click', function () { answer('Deny'); });

    if (widget.hint) {
      var hintBtn = el('button', 'ex-btn ex-btn-ghost', 'Show Hint');
      hintBtn.type = 'button';
      var hint = el('p', 'ex-hint');
      hint.hidden = true;
      hint.textContent = widget.hint;
      hintBtn.addEventListener('click', function () {
        hint.hidden = !hint.hidden;
        hintBtn.textContent = hint.hidden ? 'Show Hint' : 'Hide Hint';
      });
      var hintRow = el('div', 'ex-actions');
      hintRow.appendChild(hintBtn);
      card.appendChild(hintRow);
      card.appendChild(hint);
    }
    return card;
  }

  function buildCalc(widget) {
    var card = el('article', 'exercise aws-widget');
    card.setAttribute('data-ex', widget.id);
    card.id = widget.id;
    var head = el('div', 'ex-head');
    head.appendChild(el('span', 'ex-level', widget.level));
    head.appendChild(el('h4', 'ex-title', widget.title));
    var state = el('span', 'ex-state', load('prep.aws.done.' + widget.id) === 'passed' ? 'passed' : '');
    if (state.textContent) state.className = 'ex-state is-passed';
    head.appendChild(state);
    card.appendChild(head);
    card.appendChild(el('p', 'ex-prompt', widget.prompt));

    if (widget.given && widget.given.length) {
      var given = el('ul', 'iam-facts');
      widget.given.forEach(function (fact) { given.appendChild(el('li', null, fact)); });
      card.appendChild(given);
    }

    var row = el('div', 'calc-row');
    var input = el('input', 'calc-input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.setAttribute('aria-label', widget.title + ' answer');
    input.placeholder = widget.placeholder || 'your answer';
    var unit = el('span', 'calc-unit', widget.unit || '');
    var check = el('button', 'ex-btn ex-btn-primary', 'Check');
    check.type = 'button';
    var reveal = el('button', 'ex-btn ex-btn-ghost', 'Show Working');
    reveal.type = 'button';
    row.appendChild(input);
    row.appendChild(unit);
    row.appendChild(check);
    row.appendChild(reveal);
    card.appendChild(row);
    card.appendChild(el('span', 'py-badge calc-badge', 'Browser only · no AWS call'));

    var output = el('div', 'ex-output');
    output.hidden = true;
    var status = el('p', 'ex-status');
    var working = el('ol', 'iam-steps');
    output.appendChild(status);
    output.appendChild(working);
    card.appendChild(output);

    function number(text) {
      var cleaned = String(text).replace(/[,\s$£€]/g, '');
      var value = Number(cleaned);
      return isFinite(value) ? value : null;
    }

    check.addEventListener('click', function () {
      var value = number(input.value);
      var tolerance = widget.tolerance || Math.max(0.01, Math.abs(widget.answer) * 0.005);
      if (value === null) {
        status.className = 'ex-status is-fail';
        status.textContent = 'Type a number, for example ' + widget.answer + '.';
        output.hidden = false;
        return;
      }
      var ok = Math.abs(value - widget.answer) <= tolerance;
      status.className = 'ex-status ' + (ok ? 'is-ok' : 'is-fail');
      status.textContent = ok
        ? 'Correct: ' + widget.answer + ' ' + (widget.unit || '') + '.'
        : 'Not yet. You typed ' + value + '; check the units and try again.';
      output.hidden = false;
      if (ok) {
        state.textContent = 'passed';
        state.className = 'ex-state is-passed';
        store('prep.aws.done.' + widget.id, 'passed');
      }
    });

    reveal.addEventListener('click', function () {
      working.innerHTML = '';
      widget.working.forEach(function (step) { working.appendChild(el('li', null, step)); });
      output.hidden = false;
      if (!status.textContent) status.textContent = 'The working, step by step:';
      status.className = 'ex-status is-busy';
    });

    return card;
  }

  function mount(host, widgets) {
    if (!host || !widgets || !widgets.length) return;
    var section = el('section', 'section exercises');
    section.id = 'aws-widgets';
    section.appendChild(el('h2', null, 'Interactive AWS checks (' + widgets.length + ')'));
    var note = el('p', 'ex-note');
    note.textContent = 'Scenario questions, policy evaluation and sizing maths, graded in the browser. Nothing here calls AWS, and nothing is sent anywhere.';
    section.appendChild(note);
    widgets.forEach(function (widget) {
      if (widget.type === 'iam') section.appendChild(buildIam(widget));
      else if (widget.type === 'calc') section.appendChild(buildCalc(widget));
      else section.appendChild(buildMcq(widget));
    });
    host.appendChild(section);
  }

  window.PrepAwsWidgets = { mount: mount, evaluateIam: evaluateIam };
})();
