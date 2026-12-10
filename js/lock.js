'use strict';
/* Lock screen (PIN), app start, first data load */

/* ── 4. PIN SYSTEM ─────────────────────────────────────────── */
// FIX (fixed-PIN rework): This app no longer supports per-device PIN
// setup or a locally-stored PIN hash. Access is gated by 3 interchangeable
// PINs hardcoded in CONFIG.ADMIN_PINS below — any one of them unlocks
// the app. There is no "first run" setup flow anymore: the PINs are
// fixed at build time by whoever maintains js/core.js.
//
// NOTE: This is a UI-level gate only. It does not protect the Google
// Apps Script backend URL itself (CONFIG.WEB_APP_URL) — someone who
// obtains that URL directly can call it without going through this
// screen. Treat this PIN as a deterrent for casual device access, not
// as a security boundary for the underlying data.
(function initPIN() {
  const overlay   = $('pinOverlay');
  const subText   = $('pinSubText');
  const setupNote = $('pinSetupNote');
  const dots      = [0,1,2,3].map(i => $(`pd${i}`));
  const del       = $('pinDel');
  let   entry     = '';

  // Setup-note markup is no longer used (no first-run setup flow) but
  // the element is left in the DOM/CSS in case it's wanted again later.
  if (setupNote) setupNote.classList.add('hidden');

  function renderDots() {
    dots.forEach((d, i) => d.classList.toggle('filled', i < entry.length));
  }

  function resetEntry(msg, isError = false) {
    entry = '';
    renderDots();
    subText.textContent = msg;
    subText.classList.toggle('error', isError);
  }

  function unlock() {
    STATE.pinUnlocked = true;
    overlay.classList.add('hidden');
    $('appShell').style.display = 'flex';
    initApp();
  }

  function tryPIN(pin) {
    if (CONFIG.ADMIN_PINS.includes(pin)) {
      resetEntry('');
      document.querySelector('.pin-lock').classList.add('open');
      setTimeout(unlock, 750);
    } else {
      resetEntry('Incorrect PIN. Try again.', true);
    }
  }

  $$('.pin-btn[data-val]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (entry.length >= 4) return;
      entry += btn.dataset.val;
      renderDots();
      if (entry.length === 4) setTimeout(() => tryPIN(entry), 120);
    });
  });

  del.addEventListener('click', () => {
    entry = entry.slice(0, -1);
    renderDots();
    subText.classList.remove('error');
  });

  subText.textContent = 'Enter your PIN';
  overlay.classList.remove('hidden');
  $('appShell').style.display = 'none';
})();

/* ── 6. APP INIT ───────────────────────────────────────────── */
function initApp() {
  // FIX: The URL is now fixed in code — remove any stale value left
  // behind by older builds so it can never be read again.
  localStorage.removeItem('jt_backend_url');
  // FIX (fixed-PIN rework): PINs are fixed in code now — purge any
  // stale locally-stored PIN hash from older builds.
  localStorage.removeItem('jt_pin_hash');

  loadServiceNames();
  buildDobSelects();           // FIX: build DOB dropdowns once
  injectPrintStyles();         // FIX: print stylesheet for PDF reports
  setupNavigation();
  setupHomeEvents();
  setupMembersEvents();
  setupOfferingsEvents();
  setupAnalyticsEvents();
  setupReportsEvents();
  setupSettingsEvents();

  // FIX v2.5: single bootstrap call replaces the old 3-way parallel fetch.
  // Boot overlay now tracks exactly 1 task.
  bootStart();
  bootRegister();
  loadBootstrap().finally(bootComplete);

  startOfflineSyncLoop();
  startPolling();              // FIX v2.5: cross-device refresh
  updateSyncBadge();
  renderCounters();
}

/* ── 6a. BOOTSTRAP LOAD (FIX v2.5) ─────────────────────────── */
// Single cold-start call replacing getMembers + getAttendance +
// getTodayOfferings as three separate round-trips. Falls back to the
// old three-call path if the bootstrap endpoint itself is unreachable,
// so the app still loads (just slower) against an older backend.
async function loadBootstrap() {
  try {
    const data = await apiFetch({ action: 'bootstrap' });
    const payload = data.data || {};
    const { members, log, offerings } = payload;

    if (Array.isArray(members)) {
      STATE.members = members;
      STATE.memberCacheTime = Date.now();
      renderMemberGrid();
      updateMemberStats();
    }

    if (Array.isArray(log)) {
      STATE.todayLog = log.map(r => ({
        id: r.memberId,
        name: r.memberName,
        gender: r.gender,
        service: r.service,
        time: r.time,
        isNew: r.isNew || false,
      }));
      renderLogList();
      renderCounters();
    }

    if (Array.isArray(offerings)) {
      STATE.todayOfferings = offerings;
      renderOfferingHistory();
    }
  } catch (e) {
    console.warn('Bootstrap load failed, falling back to individual calls:', e);
    try {
      await Promise.allSettled([loadMembersCache(true), loadTodayLog(), loadTodayOfferings()]);
    } catch (e2) { /* individual calls already handle their own UI fallback */ }
  }
}
