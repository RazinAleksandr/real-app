// Drives the Real web UI in the page's iframe (site/tools/live-app.mjs)
(function driver() {
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  async function until(fn, ms, what) {
    var t0 = Date.now();
    for (;;) {
      var v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      if (Date.now() - t0 > (ms || 10000)) throw new Error('realLiveApp: timed out waiting for ' + (what || 'the app'));
      await sleep(40);
    }
  }
  window.realLiveApp = function (iframe) {
    var win = function () { return iframe.contentWindow; };
    var doc = function () { return iframe.contentDocument; };
    var $ = function (sel) { return doc() && doc().querySelector(sel); };
    var idOf = function (name) { return (win().__realDemo && win().__realDemo.agentId(name)) || name; };
    var map = function () { return win().__orbitMap || null; };
    // A key press as the app sees it: mod = ⌘ on a Mac, Ctrl elsewhere (the app's own rule).
    function key(code, opts) {
      opts = opts || {};
      var w = win();
      var mac = /Mac|iPhone|iPad/.test(w.navigator.platform);
      var init = { code: code, key: opts.key || (code.indexOf('Key') === 0 ? code.slice(3).toLowerCase() : code), bubbles: true, cancelable: true,
        metaKey: !!opts.mod && mac, ctrlKey: !!opts.mod && !mac, shiftKey: !!opts.shift, altKey: !!opts.alt };
      var target = opts.target || w.document.activeElement || w.document.body;
      target.dispatchEvent(new w.KeyboardEvent('keydown', init));
      target.dispatchEvent(new w.KeyboardEvent('keyup', init));
    }
    // Text into an <input> so React sees it (its value setter, then an input event).
    function typeInto(el, text) {
      var w = win();
      var set = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
      el.focus();
      set.call(el, text);
      el.dispatchEvent(new w.Event('input', { bubbles: true }));
    }
    // A chat's place on the Map, in the iframe's coordinates: its chip, or its dot when it is an older chat.
    function rectOf(name) {
      var m = map();
      if (!m) return null;
      var id = idOf(name);
      return m.rect(id) || m.rect('d:' + id);
    }
    // The ring of highlight(): one at a time, gone with the next action (the view under it changes).
    var ring = null;
    function unring() {
      if (ring) ring.remove();
      ring = null;
    }
    function act(fn) {
      return function () {
        unring();
        return fn.apply(null, arguments);
      };
    }
    // A click as a person makes it, at the middle of a chat on the Map (Cytoscape reads pointer and mouse events).
    function click(name) {
      var r = rectOf(name);
      if (!r) return false;
      var w = win();
      var x = (r.x1 + r.x2) / 2, y = (r.y1 + r.y2) / 2;
      var target = w.document.elementFromPoint(x, y);
      if (!target || target.tagName !== 'CANVAS') return false; // off screen, or under a card or the counts
      var o = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, view: w };
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
        target.dispatchEvent(new (t.indexOf('pointer') === 0 ? w.PointerEvent : w.MouseEvent)(t, Object.assign({ buttons: /down/.test(t) ? 1 : 0 }, o)));
      });
      return true;
    }
    // Keyboard users can always leave: in a chat's terminal Tab (Shift+Tab) would go to the terminal, so it moves the
    // focus to the page's next (previous) control instead. The sample terminal has no use for Tab.
    function tabOut() {
      var w = win();
      if (!w || w.__realLiveTabOut) return;
      w.__realLiveTabOut = true;
      w.addEventListener('keydown', function (e) {
        if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
        var t = w.document.activeElement;
        if (!t || !t.classList.contains('xterm-helper-textarea')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        var all = [].slice.call(document.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, iframe, [tabindex]:not([tabindex="-1"])'));
        var list = all.filter(function (el) { return el === iframe || el.getClientRects().length; });
        var next = list[list.indexOf(iframe) + (e.shiftKey ? -1 : 1)];
        if (next) next.focus();
        else t.blur();
      }, true);
    }
    var api = {
      iframe: iframe,
      // Resolves when the app has its data and, when its first screen is the Map (the wide layout without
      // view=home), when the Map has drawn and stopped moving (its code loads after the app's own).
      ready: async function (timeout) {
        await until(function () { return win() && win().orbitApp && $('.app'); }, timeout, 'the app to load');
        tabOut();
        if (!$('.app.mobile') && !/[?&]view=home/.test(win().location.search)) {
          await until(function () { return $('.map-view'); }, timeout, 'the Map');
          await api.settled(timeout);
        }
        return api;
      },
      // Resolves when the Map has drawn and its zoom or layout animation is over.
      settled: function (timeout) {
        return until(function () { return map() && map().count() > 0 && !map().busy(); }, timeout, 'the Map');
      },
      // The phone layout: the app switches to it by itself when the iframe is narrower than 768 px.
      narrow: function () { return !!$('.app.mobile'); },
      // The Map tab (phone layout: the Map screen), zoomed to a Space when given ('acme', 'side', 'personal').
      showMap: act(function (spaceId) { win().orbitApp.openMap(spaceId || null); }),
      // The Space in the sidebar and its own tabs, as a click on its badge in the activity bar.
      selectSpace: act(function (spaceId) { win().orbitApp.selectSpace(spaceId); }),
      // Opens the chat's tab (phone layout: its screen). With a draft the text is typed in its terminal, no Enter.
      openChat: act(function (name, draft) { win().orbitApp.openAgent(idOf(name), draft ? { draft: draft } : { viewOnly: true }); }),
      // The ⌘K palette, optionally with text in it: three words or more are routed to a chat ("Send to"). With perKey
      // the text is typed letter by letter, that many milliseconds each.
      openPalette: act(async function (text, perKey) {
        var old = $('.pal-input'); // an open palette starts over: wait for the new one
        win().orbitApp.openPalette();
        var input = await until(function () { var el = $('.pal-input'); return el !== old && el; }, 3000, 'the palette');
        for (var i = perKey ? 1 : text ? text.length : 1; text && i <= text.length; i++) {
          if (!input.isConnected) return false; // closed, or opened again, while typing
          typeInto(input, text.slice(0, i));
          if (perKey) await sleep(perKey);
        }
        return true;
      }),
      // Text into the palette that is open (or the panel page's), and ⌘↵ in it: the task goes to the chat on top.
      typePalette: function (text) { typeInto($('.pal-input'), text); },
      sendPalette: act(function () {
        var el = $('.pal-input');
        if (el) key('Enter', { key: 'Enter', mod: true, target: el });
      }),
      // Where the palette routes its text once it has decided: { name, reason } of the chat on top of "Send to"
      // (a new chat's name when no chat fits).
      paletteTarget: async function (timeout) {
        var el = await until(function () {
          var r = $('.pal-item.route.top') || $('.pal-item.route');
          return r && !/Finding the best chat/.test(r.textContent) ? r : null;
        }, timeout || 3000, 'the palette to route');
        var label = el.querySelector('.pal-label'), reason = el.querySelector('.pal-reason');
        return { name: label ? label.textContent.trim() : '', reason: reason ? reason.textContent.trim() : '' };
      },
      closePalette: act(function () { if ($('.pal-input')) key('Escape', { key: 'Escape' }); }),
      // The Inbox in the sidebar (⌘I): the chats that need you. Again: back to the Space.
      showInbox: act(function () { key('KeyI', { mod: true }); }),
      // The sidebar on or off (⌘B), for more room for the Map.
      showSidebar: act(function (on) { if (!!$('.sidebar') !== !!on) key('KeyB', { mod: true }); }),
      // A chat finishes its turn now (the fixture world's hook): its status turns open (green) and a toast says so.
      finish: function (name) { return !!win().__orbitFixtureFinish(name); },
      key: key,
      rectOf: rectOf,
      // Click a chat on the Map as a person would: its card opens (Open, Open to the Side, Send…); with open, then
      // its Open button, which opens the chat. (A person's double click opens it too; a dispatched one does not.)
      clickChat: act(async function (name, open) {
        await until(function () { return rectOf(name); }, 5000, 'the chat on the Map');
        var open0 = $('.map-card .mc-head button'); // another chat's card first goes away, as with Esc
        if (open0) {
          open0.click();
          await until(function () { return !$('.map-card'); }, 2000, 'the card to close');
        }
        if (!click(name)) return false;
        var card = await until(function () { return $('.map-card'); }, 3000, 'the chat card');
        if (open) card.querySelector('.btn.primary').click();
        return true;
      }),
      // A ring around a chat on the Map until the next action, or for ms milliseconds (drawn in the iframe).
      highlight: function (name, ms) {
        unring();
        var r = rectOf(name);
        if (!r) return false;
        var d = doc(), pad = 6, el = d.createElement('div');
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;border-radius:8px;border:2px solid var(--status-needs,#e5a50a);' +
          'box-shadow:0 0 0 4px color-mix(in srgb,var(--status-needs,#e5a50a) 30%,transparent);' +
          'left:' + (r.x1 - pad) + 'px;top:' + (r.y1 - pad) + 'px;width:' + (r.x2 - r.x1 + 2 * pad) + 'px;height:' + (r.y2 - r.y1 + 2 * pad) + 'px';
        d.body.appendChild(el);
        ring = el;
        if (ms) setTimeout(function () { if (ring === el) unring(); }, ms);
        return true;
      },
      clearHighlight: unring,
    };
    return api;
  };
})();
