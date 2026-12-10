/* JT Attendance Portal: extras
   Just-marked strip, swipe to remove, streak milestone badge, Sunday live display.
   js files call JTExtras.recent() and JTExtras.streak() when it redraws; nothing here polls. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var state = function () { return typeof STATE !== 'undefined' ? STATE : { todayLog: [] }; };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  /* ---- Just marked: the last few people marked, newest first ---- */
  var strip = document.createElement('div');
  strip.id = 'recentStrip'; strip.className = 'recent-strip';
  var wrap = document.querySelector('#pageHome .search-wrap');
  if (wrap && wrap.parentNode) wrap.parentNode.insertBefore(strip, wrap.nextSibling);
  var lastKey = '';
  function recent() {
    var log = state().todayLog || [];
    /* script.js keeps this list newest first */
    var last = log.slice(0, 4);
    var key = log.length + ':' + last.map(function (l) { return l.id + l.service; }).join('|');
    if (key === lastKey) return; lastKey = key;
    strip.innerHTML = last.length
      ? '<span class="recent-label">Just marked</span>' + last.map(function (l) {
          var first = String(l.name || '').trim().split(/\s+/)[0];
          return '<span class="recent-chip">' + esc(first) + (l.time ? ' <em>' + esc(l.time) + '</em>' : '') + '</span>';
        }).join('')
      : '';
  }

  /* ---- Swipe a row left to remove (the PIN still applies) ---- */
  var row = null, x0 = 0, y0 = 0, dx = 0, horizontal = false;
  document.addEventListener('touchstart', function (e) {
    row = e.target.closest('#logList .log-item');
    if (!row) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; horizontal = false;
    row.style.transition = 'none';
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!row) return;
    var mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (!horizontal && Math.abs(my) > Math.abs(mx) && Math.abs(my) > 8) { row.style.transition = ''; row = null; return; }
    if (Math.abs(mx) > 8) horizontal = true;
    dx = Math.min(0, mx);
    row.style.transform = 'translateX(' + Math.max(dx, -110) + 'px)';
  }, { passive: true });
  document.addEventListener('touchend', function () {
    if (!row) return;
    var r = row; row = null;
    r.style.transition = 'transform .2s'; r.style.transform = '';
    if (dx < -70) { var b = r.querySelector('.log-remove'); if (b) b.click(); }
  });

  /* ---- Streak milestone badge on a member profile ---- */
  var MIL = [[52, 'A full year'], [26, 'Half a year'], [12, '3 months'], [8, '2 months'], [4, '1 month']];
  function streak() {
    var el = $('ps-streak'); if (!el) return;
    var n = parseInt(el.textContent, 10) || 0;
    var host = document.querySelector('#profileBody .profile-stats') || (el.closest ? el.closest('.profile-stats') : null);
    if (!host) return;
    var b = host.parentNode.querySelector('.streak-badge');
    var m = MIL.filter(function (x) { return n >= x[0]; })[0];
    if (!m) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('div'); b.className = 'streak-badge'; host.parentNode.insertBefore(b, host.nextSibling); }
    var t = m[1] + ' streak';
    if (b.textContent !== t) b.textContent = t;
  }

  /* ---- Sunday live: a large, glanceable count for the door ---- */
  var live = null, lock = null, tick = null, prevFocus = null;
  function getLock() {
    try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { lock = l; }).catch(function () {}); } catch (e) {}
  }
  function openLive() {
    if (live) return;
    prevFocus = document.activeElement;
    live = document.createElement('div');
    live.className = 'live-mode'; live.setAttribute('role', 'dialog'); live.setAttribute('aria-modal', 'true'); live.setAttribute('aria-label', 'Sunday live');
    live.innerHTML = '<button type="button" class="live-close">Close</button><div class="live-date"></div>' +
      '<div class="live-num" id="liveNum" aria-live="polite">0</div><div class="live-cap">present today</div><div class="live-row" id="liveRow2"></div>';
    document.body.appendChild(live);
    live.querySelector('.live-date').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Lagos' });
    var paint = function () {
      var comb = state().dayType === 'Combined';
      var v = function (id) { var e = $(id); return e ? e.textContent : '0'; };
      var n = v('heroTotal'); $('liveNum').textContent = n; $('liveNum').dataset.d = String(n).length;
      $('liveRow2').innerHTML = (comb ? [['Combined', v('cntComb')]] : [['First', v('cnt1st')], ['Second', v('cnt2nd')], ['Both', v('cntBoth')]])
        .map(function (x) { return '<div><b>' + esc(x[1]) + '</b><span>' + esc(x[0]) + '</span></div>'; }).join('');
    };
    paint(); tick = setInterval(paint, 500); getLock();
    try { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {}); } catch (e) {}
    live.querySelector('.live-close').addEventListener('click', closeLive);
    live.querySelector('.live-close').focus();
  }
  function closeLive() {
    if (!live) return;
    clearInterval(tick); live.remove(); live = null;
    if (lock) { try { lock.release(); } catch (e) {} lock = null; }
    try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && live) closeLive(); });
  document.addEventListener('visibilitychange', function () { if (live && document.visibilityState === 'visible') getLock(); });

  var liveRow = $('liveRow'), liveBtn = $('liveBtn');
  if (liveRow) liveRow.addEventListener('click', function () { var b = $('sheetBackdrop'); if (b) b.click(); setTimeout(openLive, 220); });
  if (liveBtn) liveBtn.addEventListener('click', openLive);

  window.JTExtras = { recent: recent, streak: streak, openLive: openLive, closeLive: closeLive };
  recent();
})();
