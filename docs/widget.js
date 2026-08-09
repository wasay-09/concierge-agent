/**
 * concierge-agent embeddable widget
 *
 *   <script src="https://your-host/widget.js" data-tenant="marina-bay-dental"></script>
 *
 * Everything lives inside a closed-ish shadow root: the host page's CSS cannot
 * reach in and the widget's CSS cannot leak out. No dependencies, no build step.
 *
 * Optional attributes:
 *   data-api="https://your-host"   API origin (defaults to the script's origin)
 *   data-position="left"           bubble on the left instead of the right
 *   data-open="true"               start with the panel open
 */
(function () {
  'use strict';

  var script =
    document.currentScript ||
    (function () {
      var all = document.getElementsByTagName('script');
      return all[all.length - 1];
    })();

  var TENANT = script.getAttribute('data-tenant');
  if (!TENANT) {
    console.warn('[concierge] missing data-tenant attribute; widget not mounted');
    return;
  }

  var API = (script.getAttribute('data-api') || new URL(script.src, location.href).origin).replace(
    /\/$/,
    '',
  );
  var SIDE = script.getAttribute('data-position') === 'left' ? 'left' : 'right';
  var START_OPEN = script.getAttribute('data-open') === 'true';
  var STORAGE_KEY = 'concierge:' + TENANT + ':conversation';

  var CSS = [
    ':host{all:initial}',
    '*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}',
    '.root{',
    '  position:fixed;bottom:20px;z-index:2147483000;',
    "  font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;",
    '  font-size:15px;line-height:1.5;color:#0f172a;',
    '}',
    '.root[data-side="right"]{right:20px;align-items:flex-end}',
    '.root[data-side="left"]{left:20px;align-items:flex-start}',
    '.bubble{',
    '  width:58px;height:58px;border-radius:50%;border:0;cursor:pointer;',
    '  background:var(--brand);color:#fff;font-size:25px;line-height:1;',
    '  box-shadow:0 8px 24px rgba(15,23,42,.28);',
    '  display:flex;align-items:center;justify-content:center;',
    '  transition:transform .22s cubic-bezier(.34,1.56,.64,1),box-shadow .22s ease;',
    '}',
    '.bubble:hover{transform:scale(1.08);box-shadow:0 12px 30px rgba(15,23,42,.34)}',
    '.bubble:active{transform:scale(.96)}',
    '.bubble:focus-visible{outline:3px solid var(--accent);outline-offset:3px}',
    '.bubble.hidden{opacity:0;transform:scale(.5);pointer-events:none}',
    '.panel{',
    '  position:fixed;bottom:92px;width:384px;max-width:calc(100vw - 32px);',
    '  height:600px;max-height:calc(100vh - 120px);',
    '  background:#fff;border-radius:18px;overflow:hidden;',
    '  box-shadow:0 24px 64px rgba(15,23,42,.26),0 2px 8px rgba(15,23,42,.10);',
    '  display:flex;flex-direction:column;',
    '  opacity:0;transform:translateY(12px) scale(.97);pointer-events:none;',
    '  transition:opacity .2s ease,transform .24s cubic-bezier(.34,1.3,.64,1);',
    '}',
    '.root[data-side="right"] .panel{right:20px}',
    '.root[data-side="left"] .panel{left:20px}',
    '.panel.open{opacity:1;transform:translateY(0) scale(1);pointer-events:auto}',
    '.header{background:var(--brand);color:#fff;padding:16px 18px;display:flex;align-items:center;gap:12px;flex:none}',
    '.avatar{width:38px;height:38px;border-radius:11px;background:rgba(255,255,255,.18);display:flex;align-items:center;justify-content:center;font-size:20px;flex:none}',
    '.htext{flex:1;min-width:0}',
    '.hname{font-weight:650;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.hstatus{font-size:12px;opacity:.86;display:flex;align-items:center;gap:6px;margin-top:2px}',
    '.dot{width:7px;height:7px;border-radius:50%;background:#4ade80;flex:none}',
    '.dot.off{background:#fbbf24}',
    '.close{background:transparent;border:0;color:#fff;cursor:pointer;font-size:24px;line-height:1;opacity:.8;padding:4px 6px;border-radius:8px}',
    '.close:hover{opacity:1;background:rgba(255,255,255,.14)}',
    '.log{flex:1;overflow-y:auto;padding:18px;background:#f7f8fb;display:flex;flex-direction:column;gap:12px;scroll-behavior:smooth}',
    '.log::-webkit-scrollbar{width:8px}',
    '.log::-webkit-scrollbar-thumb{background:#d3d8e2;border-radius:4px}',
    '.msg{max-width:86%;animation:rise .26s cubic-bezier(.22,1,.36,1)}',
    '@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}',
    '@media (prefers-reduced-motion:reduce){.msg{animation:none}.panel,.bubble{transition:none}}',
    '.msg.user{align-self:flex-end}',
    '.msg.agent{align-self:flex-start}',
    '.text{padding:11px 14px;border-radius:15px;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.msg.user .text{background:var(--brand);color:#fff;border-bottom-right-radius:5px}',
    '.msg.agent .text{background:#fff;color:#0f172a;border:1px solid #e6e9f0;border-bottom-left-radius:5px;box-shadow:0 1px 2px rgba(15,23,42,.05)}',
    '.msg.agent.escalated .text{border-color:#fcd34d;background:#fffbeb}',
    '.cites{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}',
    '.cite{background:#eef2ff;border:1px solid #dbe1fb;color:#3730a3;border-radius:999px;padding:3px 10px;font-size:11.5px;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.cite:hover{background:#e0e7ff}',
    '.snippet{margin-top:6px;font-size:12.5px;color:#475569;background:#fff;border:1px dashed #cbd5e1;border-radius:10px;padding:9px 11px}',
    '.chips{display:flex;flex-wrap:wrap;gap:7px;padding:0 18px 14px;background:#f7f8fb;flex:none}',
    '.chip{background:#fff;border:1px solid #dfe3ec;border-radius:999px;padding:7px 13px;font-size:13px;cursor:pointer;color:#334155;transition:all .15s ease}',
    '.chip:hover{border-color:var(--brand);color:var(--brand);transform:translateY(-1px)}',
    '.typing{display:flex;gap:4px;padding:13px 15px;background:#fff;border:1px solid #e6e9f0;border-radius:15px;border-bottom-left-radius:5px;width:fit-content}',
    '.typing i{width:7px;height:7px;border-radius:50%;background:#94a3b8;animation:blink 1.3s infinite}',
    '.typing i:nth-child(2){animation-delay:.18s}.typing i:nth-child(3){animation-delay:.36s}',
    '@keyframes blink{0%,60%,100%{opacity:.28;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}',
    '.composer{display:flex;gap:9px;padding:12px 14px;border-top:1px solid #e9ecf3;background:#fff;flex:none;align-items:flex-end}',
    '.input{flex:1;border:1px solid #dfe3ec;border-radius:12px;padding:10px 13px;font:inherit;color:inherit;resize:none;max-height:110px;background:#fff}',
    '.input:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--brand) 18%,transparent)}',
    '.send{border:0;background:var(--brand);color:#fff;border-radius:11px;width:42px;height:42px;cursor:pointer;font-size:17px;flex:none;transition:opacity .15s ease,transform .15s ease}',
    '.send:hover:not(:disabled){transform:translateY(-1px)}',
    '.send:disabled{opacity:.42;cursor:default}',
    '.footer{text-align:center;font-size:11px;color:#94a3b8;padding:0 0 9px;background:#fff;flex:none}',
    '@media (max-width:480px){',
    '  .root{bottom:14px}.root[data-side="right"]{right:14px}.root[data-side="left"]{left:14px}',
    '  .panel{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;bottom:0;right:0!important;left:0!important;border-radius:0}',
    '}',
  ].join('\n');

  var host = document.createElement('div');
  host.setAttribute('data-concierge-agent', TENANT);
  var shadow = host.attachShadow({ mode: 'open' });
  document.body.appendChild(host);

  var style = document.createElement('style');
  style.textContent = CSS;
  shadow.appendChild(style);

  var root = document.createElement('div');
  root.className = 'root';
  root.setAttribute('data-side', SIDE);
  shadow.appendChild(root);

  root.innerHTML = [
    '<div class="panel" role="dialog" aria-label="Chat" aria-modal="false">',
    '  <div class="header">',
    '    <div class="avatar" data-icon>💬</div>',
    '    <div class="htext"><div class="hname" data-name>Support</div>',
    '      <div class="hstatus"><span class="dot" data-dot></span><span data-status>Online</span></div>',
    '    </div>',
    '    <button class="close" data-close aria-label="Close chat">&times;</button>',
    '  </div>',
    '  <div class="log" data-log role="log" aria-live="polite"></div>',
    '  <div class="chips" data-chips></div>',
    '  <div class="composer">',
    '    <textarea class="input" data-input rows="1" placeholder="Type your message…" aria-label="Message"></textarea>',
    '    <button class="send" data-send aria-label="Send message">↑</button>',
    '  </div>',
    '  <div class="footer">Answers come from this business&rsquo;s own documents</div>',
    '</div>',
    '<button class="bubble" data-bubble aria-label="Open chat">💬</button>',
  ].join('');

  var $ = function (name) {
    return root.querySelector('[data-' + name + ']');
  };
  var panel = root.querySelector('.panel');
  var bubble = $('bubble');
  var log = $('log');
  var chips = $('chips');
  var input = $('input');
  var send = $('send');

  var conversationId = null;
  try {
    conversationId = sessionStorage.getItem(STORAGE_KEY);
  } catch (e) {
    /* private mode */
  }

  var tenant = null;
  var greeted = false;
  var busy = false;

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function scrollDown() {
    log.scrollTop = log.scrollHeight;
  }

  function addMessage(role, text, options) {
    options = options || {};
    var wrap = document.createElement('div');
    wrap.className = 'msg ' + role + (options.escalated ? ' escalated' : '');

    var body = document.createElement('div');
    body.className = 'text';
    body.textContent = text;
    wrap.appendChild(body);

    if (options.citations && options.citations.length) {
      var list = document.createElement('div');
      list.className = 'cites';
      options.citations.forEach(function (citation) {
        var chip = document.createElement('button');
        chip.className = 'cite';
        var label = citation.heading
          ? citation.heading.split('›').pop().trim()
          : citation.documentTitle;
        chip.textContent = '📄 ' + label;
        chip.title = citation.documentTitle;
        chip.addEventListener('click', function () {
          var open = wrap.querySelector('.snippet[data-id="' + citation.chunkId + '"]');
          if (open) {
            open.remove();
            return;
          }
          var snippet = document.createElement('div');
          snippet.className = 'snippet';
          snippet.setAttribute('data-id', citation.chunkId);
          snippet.textContent = citation.snippet;
          wrap.appendChild(snippet);
          scrollDown();
        });
        list.appendChild(chip);
      });
      wrap.appendChild(list);
    }

    log.appendChild(wrap);
    scrollDown();
    return wrap;
  }

  function showTyping() {
    var wrap = document.createElement('div');
    wrap.className = 'msg agent';
    wrap.innerHTML = '<div class="typing"><i></i><i></i><i></i></div>';
    log.appendChild(wrap);
    scrollDown();
    return wrap;
  }

  function renderChips(questions) {
    chips.innerHTML = '';
    if (!questions || !questions.length) return;
    questions.slice(0, 4).forEach(function (question) {
      var chip = document.createElement('button');
      chip.className = 'chip';
      chip.textContent = question;
      chip.addEventListener('click', function () {
        chips.innerHTML = '';
        submit(question);
      });
      chips.appendChild(chip);
    });
  }

  function applyBrand(config) {
    tenant = config;
    root.style.setProperty('--brand', config.brand.primaryColor || '#4338ca');
    root.style.setProperty('--accent', config.brand.accentColor || '#a5b4fc');
    $('name').textContent = config.name;
    $('icon').textContent = config.brand.bubbleIcon || '💬';
    bubble.textContent = config.brand.bubbleIcon || '💬';

    var open = isOpenNow(config);
    $('dot').className = 'dot' + (open ? '' : ' off');
    $('status').textContent = open ? 'Online now' : 'Closed — replies when we open';
  }

  function isOpenNow(config) {
    try {
      var parts = new Intl.DateTimeFormat('en-US', {
        timeZone: config.timezone,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(new Date());
      var lookup = {};
      parts.forEach(function (part) {
        lookup[part.type] = part.value;
      });
      var slot = config.hours[lookup.weekday.toLowerCase().slice(0, 3)];
      if (!slot) return false;
      var minutes = Number(lookup.hour) * 60 + Number(lookup.minute);
      var toMin = function (value) {
        return Number(value.split(':')[0]) * 60 + Number(value.split(':')[1]);
      };
      return minutes >= toMin(slot.open) && minutes < toMin(slot.close);
    } catch (e) {
      return true;
    }
  }

  function greet() {
    if (greeted || !tenant) return;
    greeted = true;
    addMessage('agent', tenant.brand.greeting);
    renderChips(tenant.brand.suggestedQuestions);
  }

  function submit(text) {
    var message = (text !== undefined ? text : input.value).trim();
    if (!message || busy) return;

    busy = true;
    send.disabled = true;
    input.value = '';
    input.style.height = 'auto';
    chips.innerHTML = '';
    addMessage('user', message);

    var typing = showTyping();

    fetch(API + '/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantId: TENANT,
        conversationId: conversationId || undefined,
        message: message,
      }),
    })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) {
        typing.remove();
        conversationId = data.conversationId;
        try {
          sessionStorage.setItem(STORAGE_KEY, conversationId);
        } catch (e) {
          /* ignore */
        }
        addMessage('agent', data.reply, {
          citations: data.citations,
          escalated: data.escalated,
        });
      })
      .catch(function () {
        typing.remove();
        addMessage(
          'agent',
          'Sorry — I could not reach the server just then. Please try again in a moment.',
        );
      })
      .finally(function () {
        busy = false;
        send.disabled = false;
        input.focus();
      });
  }

  function toggle(open) {
    var next = open === undefined ? !panel.classList.contains('open') : open;
    panel.classList.toggle('open', next);
    bubble.classList.toggle('hidden', next);
    bubble.setAttribute('aria-label', next ? 'Close chat' : 'Open chat');
    if (next) {
      greet();
      setTimeout(function () {
        input.focus();
      }, 220);
    }
  }

  bubble.addEventListener('click', function () {
    toggle(true);
  });
  $('close').addEventListener('click', function () {
    toggle(false);
  });
  send.addEventListener('click', function () {
    submit();
  });

  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  });
  input.addEventListener('input', function () {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 110) + 'px';
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && panel.classList.contains('open')) toggle(false);
  });

  fetch(API + '/api/tenants/' + encodeURIComponent(TENANT))
    .then(function (response) {
      if (!response.ok) throw new Error('tenant not found');
      return response.json();
    })
    .then(function (config) {
      applyBrand(config);
      if (START_OPEN) toggle(true);
    })
    .catch(function () {
      console.warn('[concierge] could not load tenant "' + TENANT + '" from ' + API);
      root.style.setProperty('--brand', '#4338ca');
      root.style.setProperty('--accent', '#a5b4fc');
    });

  // Minimal public API for host pages that want programmatic control.
  window.ConciergeAgent = {
    open: function () {
      toggle(true);
    },
    close: function () {
      toggle(false);
    },
    send: submit,
    reset: function () {
      conversationId = null;
      greeted = false;
      log.innerHTML = '';
      try {
        sessionStorage.removeItem(STORAGE_KEY);
      } catch (e) {
        /* ignore */
      }
      greet();
    },
  };
})();
