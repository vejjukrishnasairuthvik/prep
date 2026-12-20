/**
 * site-rag-widget - zero-dependency embeddable chat widget.
 *
 * Drop one script tag on any page:
 *
 *   <script src="widget.js"
 *           data-tenant="greenleaf-dental"
 *           data-api-url="https://site-rag.example.workers.dev"
 *           data-accent="#0f766e"
 *           data-whatsapp="https://wa.me/919876543210"
 *           data-phone="+919876543210"
 *           defer></script>
 *
 * Everything renders inside a shadow root, so the host page's CSS cannot leak
 * in and the widget's CSS cannot leak out. All text is inserted with
 * textContent - the widget never parses model output as HTML.
 *
 * Public API (optional):
 *   SiteRagWidget.mount({ tenant, apiUrl, ... })  -> instance
 *   instance.destroy()
 */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  var DEFAULT_API = ''; // same origin
  var REQUEST_TIMEOUT_MS = 15000;

  // ------------------------------------------------------------------ styles
  var CSS = [
    ':host{all:initial}',
    '*,*::before,*::after{box-sizing:border-box}',
    
    '.root *{font-family:inherit}',
    '.launcher{position:absolute;right:0;bottom:0;white-space:nowrap;display:flex;align-items:center;gap:9px;height:56px;padding:0 20px 0 16px;border:0;border-radius:999px;background:var(--accent);color:#fff;font-size:15px;font-weight:600;cursor:pointer;box-shadow:0 8px 24px rgba(15,23,42,.24),0 2px 6px rgba(15,23,42,.12);transition:transform .15s ease,box-shadow .15s ease}',
    '.launcher:hover{transform:translateY(-1px);box-shadow:0 12px 28px rgba(15,23,42,.28)}',
    '.launcher:focus-visible{outline:3px solid rgba(15,23,42,.35);outline-offset:2px}',
    '.launcher svg{width:24px;height:24px;flex:none}',
    '.launcher[data-open="true"]{display:none}',
    '.panel{position:absolute;right:0;bottom:0;width:380px;max-height:min(680px,calc(100vh - 40px));display:none;flex-direction:column;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 24px 60px rgba(15,23,42,.28),0 2px 8px rgba(15,23,42,.12)}',
    '.panel[data-open="true"]{display:flex;animation:srw-in .18s ease-out}',
    '@keyframes srw-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}',
    '@media (prefers-reduced-motion:reduce){.panel[data-open="true"]{animation:none}.launcher{transition:none}}',
    '.head{display:flex;align-items:flex-start;gap:10px;padding:14px 14px 12px;background:var(--accent);color:#fff}',
    '.head-text{flex:1;min-width:0}',
    '.head h2{margin:0;font-size:15px;font-weight:700;letter-spacing:.01em}',
    '.head p{margin:2px 0 0;font-size:12.5px;opacity:.9}',
    '.icon-btn{flex:none;display:grid;place-items:center;width:32px;height:32px;border:0;border-radius:8px;background:rgba(255,255,255,.16);color:#fff;cursor:pointer}',
    '.icon-btn:hover{background:rgba(255,255,255,.28)}',
    '.icon-btn svg{width:16px;height:16px}',
    '.log{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:14px;background:#f8fafc;display:flex;flex-direction:column;gap:10px}',
    '.msg{max-width:88%;padding:10px 12px;border-radius:14px;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.msg.bot{align-self:flex-start;background:#fff;border:1px solid #e5e7eb;border-bottom-left-radius:4px}',
    '.msg.user{align-self:flex-end;background:var(--accent);color:#fff;border-bottom-right-radius:4px}',
    '.msg.refusal{border-left:3px solid #f59e0b}',
    '.msg.error{border-left:3px solid #ef4444}',
    '.cites{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}',
    '.cite{border:1px solid #d1d5db;background:#fff;color:#374151;border-radius:999px;padding:3px 9px;font-size:11.5px;font-weight:600;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.cite:hover{border-color:var(--accent);color:var(--accent)}',
    '.cite[aria-expanded="true"]{background:var(--accent-soft);border-color:var(--accent);color:var(--accent)}',
    '.source{margin-top:8px;padding:9px 11px;border-radius:10px;background:#f1f5f9;border:1px dashed #cbd5e1;font-size:12.5px;color:#334155}',
    '.source strong{display:block;font-size:11.5px;text-transform:uppercase;letter-spacing:.04em;color:#64748b;margin-bottom:3px}',
    '.source a.jump{display:inline-block;margin-top:7px;font-size:12px;font-weight:700;color:var(--accent);text-decoration:none}',
    '.source a.jump:hover{text-decoration:underline}',
    '.cta{margin-top:10px;display:flex;flex-wrap:wrap;gap:8px}',
    '.cta a{display:inline-flex;align-items:center;gap:6px;padding:9px 13px;border-radius:10px;font-size:13px;font-weight:600;text-decoration:none}',
    '.cta .wa{background:#25d366;color:#04301a}',
    '.cta .call{background:#fff;color:#111827;border:1px solid #d1d5db}',
    '.cta svg{width:15px;height:15px}',
    '.chips{display:flex;flex-wrap:wrap;gap:7px;margin-top:2px}',
    '.chip{border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:999px;padding:7px 12px;font-size:13px;cursor:pointer}',
    '.chip:hover{border-color:var(--accent);color:var(--accent);background:var(--accent-soft)}',
    '.typing{align-self:flex-start;display:flex;gap:4px;padding:12px 14px;background:#fff;border:1px solid #e5e7eb;border-radius:14px;border-bottom-left-radius:4px}',
    '.typing span{width:6px;height:6px;border-radius:50%;background:#9ca3af;animation:srw-bounce 1.2s infinite}',
    '.typing span:nth-child(2){animation-delay:.15s}.typing span:nth-child(3){animation-delay:.3s}',
    '@keyframes srw-bounce{0%,60%,100%{transform:translateY(0);opacity:.5}30%{transform:translateY(-4px);opacity:1}}',
    '.composer{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e7eb;background:#fff}',
    '.composer input{flex:1;min-width:0;height:42px;padding:0 12px;border:1px solid #d1d5db;border-radius:10px;font-size:14px;color:#111827;background:#fff}',
    '.composer input:focus{outline:2px solid var(--accent);outline-offset:-1px;border-color:var(--accent)}',
    '.composer input:disabled{background:#f9fafb;color:#9ca3af}',
    '.send{flex:none;width:42px;height:42px;display:grid;place-items:center;border:0;border-radius:10px;background:var(--accent);color:#fff;cursor:pointer}',
    '.send:disabled{opacity:.45;cursor:not-allowed}',
    '.send svg{width:18px;height:18px}',
    '.foot{padding:6px 12px 9px;font-size:10.5px;color:#94a3b8;text-align:center;background:#fff}',
    '.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
    '@media (max-width:480px){.panel{position:fixed;right:0;bottom:0;left:0;top:0;width:auto;max-height:none;height:100%;border-radius:0}.launcher{height:52px;padding:0 18px 0 14px}}',
  ].join('');

  var ICONS = {
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.9 8.9 0 0 1-4-.9L3 21l1.9-4.9a8.4 8.4 0 0 1-.9-4 8.5 8.5 0 0 1 8.5-8.5 8.4 8.4 0 0 1 8.5 8.4z"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg>',
    wa: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2c-5.46 0-9.9 4.44-9.9 9.9 0 1.75.46 3.45 1.32 4.95L2 22l5.3-1.39a9.9 9.9 0 0 0 4.74 1.21c5.46 0 9.9-4.44 9.9-9.9S17.5 2 12.04 2m0 18.15c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.05-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 4.54 0 8.24 3.7 8.24 8.24 0 4.55-3.7 8.25-8.24 8.25m4.52-6.16c-.25-.12-1.47-.72-1.7-.8-.23-.09-.4-.13-.56.12-.17.25-.65.8-.8.96-.14.17-.29.19-.54.07-.25-.13-1.05-.39-2-1.23-.74-.66-1.24-1.47-1.38-1.72-.15-.25-.02-.39.11-.51.11-.11.25-.29.37-.44.13-.14.17-.25.25-.41.09-.17.04-.31-.02-.44-.06-.12-.56-1.35-.77-1.85-.2-.48-.41-.42-.56-.42h-.48c-.17 0-.44.06-.67.31-.23.25-.87.85-.87 2.08s.9 2.42 1.02 2.58c.13.17 1.76 2.68 4.26 3.76.6.26 1.06.41 1.42.53.6.19 1.14.16 1.57.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.08.15-1.18-.06-.11-.23-.17-.48-.29"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
  };

  function el(tag, props, children) {
    var node = document.createElement(tag);
    if (props) {
      for (var key in props) {
        if (key === 'text') node.textContent = props[key];
        else if (key === 'class') node.className = props[key];
        else if (key === 'html') node.innerHTML = props[key]; // only for our own inline SVG
        else node.setAttribute(key, props[key]);
      }
    }
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function hexToRgba(hex, alpha) {
    var m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || ''));
    if (!m) return 'rgba(15,118,110,' + alpha + ')';
    return 'rgba(' + parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) + ',' + alpha + ')';
  }

  async function safeJson(res) {
    try {
      return await res.json();
    } catch (err) {
      return null;
    }
  }

  function normaliseApi(url) {
    var base = String(url || DEFAULT_API).trim().replace(/\/+$/, '');
    if (base.endsWith('/api')) base = base.slice(0, -4);
    return base;
  }

  // ------------------------------------------------------------------ widget
  function mount(options) {
    var config = {
      tenant: options.tenant,
      apiUrl: normaliseApi(options.apiUrl),
      accent: options.accent || '#0f766e',
      title: options.title || 'Chat with us',
      subtitle: options.subtitle || 'Usually replies in a few seconds',
      whatsapp: options.whatsapp || '',
      phone: options.phone || '',
      suggestions: options.suggestions || ['Timings?', 'Services?', 'Location?'],
      // Demo/interview hooks: request the debug payload and observe responses.
      // Both are off unless a host page asks for them.
      debug: options.debug === true,
      onResponse: typeof options.onResponse === 'function' ? options.onResponse : null,
      // Local transport: when the host page supplies an answerer, the widget
      // never touches the network. Same payload shape as the API adapter.
      localAnswer: typeof options.localAnswer === 'function' ? options.localAnswer : null,
    };
    if (!config.tenant) throw new Error('site-rag-widget: data-tenant is required');

    var host = el('div', { class: 'root' });
    // The host is the only element its own shadow stylesheet cannot reach, so
    // its box (a zero-size anchor in the bottom-right corner) is set here.
    host.style.cssText =
      'all:initial;position:fixed;right:20px;bottom:20px;width:0;height:0;z-index:2147483000;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;' +
      'font-size:15px;line-height:1.5;color:#111827';
    host.style.setProperty('--accent', config.accent);
    host.style.setProperty('--accent-soft', hexToRgba(config.accent, 0.1));
    var shadow = host.attachShadow({ mode: 'open' });

    var sessionId = (self.crypto && self.crypto.randomUUID && self.crypto.randomUUID()) || 's' + Date.now().toString(36);
    var busy = false;
    var destroyed = false;

    // --- header
    var titleEl = el('h2', { text: config.title });
    var subtitleEl = el('p', { text: config.subtitle });
    var closeBtn = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close chat', html: ICONS.close });
    var head = el('div', { class: 'head' }, [el('div', { class: 'head-text' }, [titleEl, subtitleEl]), closeBtn]);

    // --- log
    var log = el('div', { class: 'log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });

    // --- composer
    var input = el('input', { type: 'text', maxlength: '500', placeholder: 'Type your question', 'aria-label': 'Your question' });
    var sendBtn = el('button', { class: 'send', type: 'submit', 'aria-label': 'Send message', html: ICONS.send });
    var form = el('form', { class: 'composer' }, [input, sendBtn]);

    var panel = el('section', { class: 'panel', role: 'dialog', 'aria-modal': 'false', 'aria-label': config.title }, [
      head,
      log,
      form,
      el('div', { class: 'foot', text: 'Answers come only from published information' }),
    ]);
    var launcher = el('button', {
      class: 'launcher',
      type: 'button',
      'aria-label': 'Open chat',
      'aria-expanded': 'false',
      html: ICONS.chat + '<span>Chat</span>',
    });

    shadow.appendChild(el('style', { text: CSS }));
    shadow.appendChild(launcher);
    shadow.appendChild(panel);

    // --- rendering helpers ------------------------------------------------
    function scrollDown() {
      log.scrollTop = log.scrollHeight;
    }

    function addMessage(role, text) {
      var bubble = el('div', { class: 'msg ' + role, text: text });
      log.appendChild(bubble);
      scrollDown();
      return bubble;
    }

    function contactLinks() {
      var wrap = el('div', { class: 'cta' });
      if (config.whatsapp) {
        wrap.appendChild(el('a', { class: 'wa', href: config.whatsapp, target: '_blank', rel: 'noopener noreferrer', html: ICONS.wa + '<span>Message on WhatsApp</span>' }));
      }
      if (config.phone) {
        wrap.appendChild(el('a', { class: 'call', href: 'tel:' + config.phone.replace(/[^+\d]/g, ''), html: ICONS.phone + '<span>Call ' + (config.phoneDisplay || config.phone) + '</span>' }));
      }
      return wrap.childNodes.length ? wrap : null;
    }

    function addAnswer(payload) {
      var bubble = el('div', { class: 'msg bot' + (payload.refusal_reason ? ' refusal' : '') });
      bubble.appendChild(el('span', { text: payload.answer }));

      if (payload.citations && payload.citations.length) {
        var cites = el('div', { class: 'cites' });
        var sourceBox = el('div', { class: 'source' });
        var open = false;
        payload.citations.forEach(function (citation, index) {
          var badge = el('button', {
            class: 'cite',
            type: 'button',
            'aria-expanded': 'false',
            title: 'Show the source this answer came from',
            text: (index === 0 ? 'Source: ' : '') + citation.title,
          });
          badge.addEventListener('click', function () {
            open = !open;
            badge.setAttribute('aria-expanded', String(open));
            sourceBox.textContent = '';
            if (open) {
              sourceBox.appendChild(el('strong', { text: citation.title }));
              sourceBox.appendChild(el('span', { text: citation.snippet || '' }));
              if (citation.route) {
                sourceBox.appendChild(el('a', { class: 'jump', href: citation.route, text: 'Open this section' }));
              }
              if (!sourceBox.parentNode) bubble.insertBefore(sourceBox, cites.nextSibling);
            } else if (sourceBox.parentNode) {
              sourceBox.parentNode.removeChild(sourceBox);
            }
          });
          cites.appendChild(badge);
        });
        bubble.appendChild(cites);
      }

      if (payload.handoff_whatsapp) {
        var links = contactLinks();
        if (links) bubble.appendChild(links);
      }

      log.appendChild(bubble);
      scrollDown();
      return bubble;
    }

    function addTyping() {
      var node = el('div', { class: 'typing', 'aria-label': 'Assistant is typing' }, [el('span'), el('span'), el('span')]);
      log.appendChild(node);
      scrollDown();
      return node;
    }

    function showFallback(reason) {
      var bubble = el('div', { class: 'msg bot error' });
      bubble.appendChild(
        el('span', {
          text:
            reason === 'rate_limited'
              ? "I've answered a lot of questions in the last minute, so I need a short pause. You can try again in a moment, or reach the team directly:"
              : "I can't reach the assistant right now. The team can still help you directly:",
        }),
      );
      var links = contactLinks();
      if (links) bubble.appendChild(links);
      log.appendChild(bubble);
      scrollDown();
    }

    function renderSuggestions() {
      if (!config.suggestions || !config.suggestions.length) return;
      var chips = el('div', { class: 'chips' });
      config.suggestions.forEach(function (text) {
        var chip = el('button', { class: 'chip', type: 'button', text: text });
        chip.addEventListener('click', function () {
          chips.remove();
          send(text);
        });
        chips.appendChild(chip);
      });
      log.appendChild(chips);
      scrollDown();
    }

    // --- networking -------------------------------------------------------
    function endpoint(path) {
      return config.apiUrl + path;
    }

    async function send(text) {
      var message = String(text || '').trim();
      if (!message || busy || destroyed) return;
      busy = true;
      sendBtn.disabled = true;
      input.disabled = true;
      input.value = '';
      addMessage('user', message);
      var typing = addTyping();

      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (controller) controller.abort();
      }, REQUEST_TIMEOUT_MS);

      try {
        if (config.localAnswer) {
          var localPayload = await config.localAnswer(message);
          clearTimeout(timer);
          typing.remove();
          if (config.onResponse) config.onResponse({ ok: true, status: 200, message: message, payload: localPayload, local: true });
          addAnswer(localPayload);
          return;
        }

        var res = await fetch(endpoint('/api/chat'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ tenant: config.tenant, message: message, sessionId: sessionId, debug: config.debug }),
          signal: controller ? controller.signal : undefined,
        });
        clearTimeout(timer);
        typing.remove();

        if (res.status === 429) {
          showFallback('rate_limited');
          if (config.onResponse) config.onResponse({ ok: false, status: 429, message: message, payload: await safeJson(res) });
        } else if (!res.ok) {
          showFallback('error');
          if (config.onResponse) config.onResponse({ ok: false, status: res.status, message: message, payload: await safeJson(res) });
        } else {
          var payload = await res.json();
          if (config.onResponse) config.onResponse({ ok: true, status: 200, message: message, payload: payload });
          if (payload.contact) {
            config.whatsapp = payload.contact.whatsapp || config.whatsapp;
            config.phone = payload.contact.phone || config.phone;
            config.phoneDisplay = payload.contact.phone_display || config.phoneDisplay;
          }
          addAnswer(payload);
        }
      } catch (err) {
        clearTimeout(timer);
        typing.remove();
        showFallback('error');
        if (config.onResponse) config.onResponse({ ok: false, status: 0, message: message, payload: null, error: String(err && err.message) });
      } finally {
        busy = false;
        sendBtn.disabled = false;
        input.disabled = false;
        if (!destroyed) input.focus();
      }
    }

    // --- tenant metadata (branding, suggestions, contact) -----------------
    async function loadTenantMeta() {
      if (config.localAnswer) return;
      try {
        var res = await fetch(endpoint('/api/tenant/' + encodeURIComponent(config.tenant)), { headers: { accept: 'application/json' } });
        if (!res.ok) return;
        var meta = await res.json();
        if (meta.name) titleEl.textContent = meta.name;
        if (meta.branding && meta.branding.subtitle) subtitleEl.textContent = meta.branding.subtitle;
        if (meta.branding && meta.branding.accent) {
          config.accent = meta.branding.accent;
          host.style.setProperty('--accent', config.accent);
          host.style.setProperty('--accent-soft', hexToRgba(config.accent, 0.1));
        }
        if (meta.branding && meta.branding.suggestions && meta.branding.suggestions.length) config.suggestions = meta.branding.suggestions;
        if (meta.contact) {
          config.whatsapp = meta.contact.whatsapp || config.whatsapp;
          config.phone = meta.contact.phone || config.phone;
          config.phoneDisplay = meta.contact.phone_display || config.phoneDisplay;
        }
      } catch (err) {
        /* offline: the attributes from the script tag are enough */
      }
    }

    // --- open / close -----------------------------------------------------
    var opened = false;
    function open() {
      if (opened) return;
      opened = true;
      panel.setAttribute('data-open', 'true');
      launcher.setAttribute('data-open', 'true');
      launcher.setAttribute('aria-expanded', 'true');
      input.focus();
      if (!log.childNodes.length) {
        renderSuggestions();
      }
    }
    function close() {
      if (!opened) return;
      opened = false;
      panel.removeAttribute('data-open');
      launcher.removeAttribute('data-open');
      launcher.setAttribute('aria-expanded', 'false');
      launcher.focus();
    }

    launcher.addEventListener('click', open);
    closeBtn.addEventListener('click', close);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      send(input.value);
    });
    shadow.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') close();
    });

    loadTenantMeta().then(function () {
      if (opened) renderSuggestionsIfEmpty();
    });

    function renderSuggestionsIfEmpty() {
      var chips = log.querySelector('.chips');
      if (chips) chips.remove();
      renderSuggestions();
    }

    document.body.appendChild(host);

    return {
      host: host,
      open: open,
      close: close,
      destroy: function () {
        destroyed = true;
        host.remove();
      },
      version: VERSION,
    };
  }

  // ------------------------------------------------------------------ bootstrap
  function fromScriptTag() {
    var script = document.currentScript || (function () {
      var all = document.querySelectorAll('script[data-tenant]');
      return all[all.length - 1];
    })();
    if (!script || !script.dataset || !script.dataset.tenant) return null;
    var data = script.dataset;
    return mount({
      tenant: data.tenant,
      apiUrl: data.apiUrl,
      accent: data.accent,
      title: data.title,
      subtitle: data.subtitle,
      whatsapp: data.whatsapp,
      phone: data.phone,
      phoneDisplay: data.phoneDisplay,
      suggestions: data.suggestions ? data.suggestions.split(',').map(function (s) { return s.trim(); }) : undefined,
      debug: data.debug === 'true',
    });
  }

  var api = {
    version: VERSION,
    mount: mount,
    /** Mount once the DOM is ready (the script tag usually uses defer). */
    auto: function () {
      var run = function () {
        try {
          fromScriptTag();
        } catch (err) {
          if (window.console && console.warn) console.warn('site-rag-widget:', err && err.message);
        }
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
      else run();
    },
  };

  window.SiteRagWidget = api;
  api.auto();
})();
