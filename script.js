/* ================================================================
   JT ATTENDANCE PORTAL — script.js
   Jesus Tribe Abuja — v3.0

   v2.5 CHANGES:
   - FIX: apiFetch/apiSubmit now throw a typed ApiError distinguishing
     'network' failures (offline, HTTP error, bad JSON) from 'app'
     failures (server responded but data.success === false, e.g.
     DUPLICATE / MISSING_FIELDS / NOT_FOUND). This closes the original
     silent-failure bug where a rejected request looked identical to
     a successful one because only res.ok was ever checked.
   - FIX: app-level failures are NEVER queued for offline retry —
     retrying a DUPLICATE or NOT_FOUND will just fail again forever.
     Only genuine network/offline failures get queued.
   - ADDED: initApp() now fires a single 'bootstrap' call (members +
     today's log + today's offerings in one response) instead of
     three separate cold-start requests. Falls back to the old
     three-call path if bootstrap itself fails. Boot overlay now
     tracks exactly 1 task instead of 3.
   - ADDED: cross-device polling — getAttendance + getTodayOfferings
     refresh every ~17s while the tab is visible, plus an immediate
     refresh on visibilitychange (tab refocus). Polling MERGES server
     data with any locally-pending (unsynced/offline-queued) entries
     instead of overwriting, so an in-flight mark doesn't flicker
     away while waiting on its own network round-trip.
   - ADDED: setButtonLoading() reusable spinner helper, wired into
     every action button in the app (mark attendance, save member,
     delete member, record offering, generate report, sync now,
     test connection, change PIN, undo).

   Changes from v2.3 → v2.4 (kept):
   - Premium boot overlay with animated progress during initial
     Apps Script cold-start fetch (~5–10s).
   - Skeleton loaders for member grid, log list, and analytics
     charts on subsequent refreshes.
   - 20s hard cap so a dead server never traps the user.

   Changes from v2.2 → v2.3 (kept):
   - Backend URL is now HARDCODED (see CONFIG.WEB_APP_URL).
     The Settings screen no longer allows the user to change it.
   - Legacy localStorage key 'jt_backend_url' is purged on init.

   Changes from v2.1 (kept):
   - DOB field replaced with 3-select picker (day/month/year)
   - Service switch re-runs search so mark-state refreshes
   - Offline queue deduplication (memberId + service + date)
   - Undo failure handling — re-adds entry if server undo fails
   - formatDisplayDate handles full ISO timestamps safely
   - Print stylesheet injected for PDF reports
================================================================ */

'use strict';

/* ── 1. CONFIGURATION ──────────────────────────────────────── */
const CONFIG = {
  // FIXED backend endpoint — hardcoded at build time.
  // To point at a different deployment, edit this string and re-ship.
  WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbzS-j3fLTZZDnaf4SU9t5tgdy_14wKUjBZBM_bo8doVyoEyZgJiPBJ44-dp-L4q8Ei00Q/exec',
  // FIX (fixed-PIN rework): 3 interchangeable 4-digit PINs, hardcoded
  // at build time. Any one of them unlocks the app on any device —
  // there's no per-device setup or storage anymore. To rotate a PIN,
  // change a value here and re-deploy/re-share the updated file(s).
  ADMIN_PINS: ['2627', '0954', '2209'],
  CACHE_TTL_MS: 5 * 60 * 1000,
  LOG_PAGE_SIZE: 20,
  UNDO_TIMEOUT_MS: 8000,
  DEBOUNCE_MS: 300,
  OFFLINE_SYNC_INTERVAL_MS: 30000,
  POLLING_INTERVAL_MS: 17000, // FIX v2.5: cross-device refresh cadence (15–20s target)
};

/* ── 2. STATE ──────────────────────────────────────────────── */
const STATE = {
  pinUnlocked: false,
  members: [],
  memberCacheTime: 0,
  selectedService: 'First',
  todayLog: [],
  logFilter: 'All',
  logPage: 1,
  searchDebounceTimer: null,
  offeringService: 'First',
  todayOfferings: [],
  memberSearchQuery: '',
  memberSort: 'recent',
  memberGenderFilter: 'all',
  analyticsRange: 'all',
  charts: {},
  reportPeriod: 'this-month',
  undoTimer: null,
  lastMarked: null,
  offlineQueue: JSON.parse(localStorage.getItem('jt_offline_queue') || '[]'),
  syncIntervalId: null,
  pollIntervalId: null, // FIX v2.5
};

/* ── 3. DOM HELPERS ────────────────────────────────────────── */
const $ = id => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);

/* ── 3a. BUTTON LOADING HELPER (FIX v2.5) ─────────────────── */
// Reusable spinner toggle for any action button. Stashes the button's
// original innerHTML in a data attribute so it can be restored exactly,
// regardless of icon/label content. Safe to call with a null/undefined
// button (no-op) so callers don't need extra guards.
function setButtonLoading(btn, loading, loadingLabel) {
  if (!btn) return;
  if (loading) {
    if (btn.dataset.origHtml === undefined) btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('btn-loading');
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${loadingLabel || 'Working…'}`;
  } else {
    btn.disabled = false;
    btn.classList.remove('btn-loading');
    if (btn.dataset.origHtml !== undefined) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
  }
}

/* ── 3b. BOOT LOADER & SKELETON HELPERS ───────────────────── */

const BOOT = {
  tasks: 0,
  done: 0,
  startedAt: 0,
  hidden: true,
  warmingTimer: null,
  creepInterval: null,   // ADD THIS LINE
  minVisibleMs: 900,
  maxWaitMs: 20000,
};

function bootStart() {
  BOOT.tasks = 0;
  BOOT.done  = 0;
  BOOT.hidden = false;
  BOOT.startedAt = Date.now();
  BOOT.creepPct = 6;

  const overlay = $('bootOverlay');
  if (!overlay) return;

  overlay.classList.remove('hidden', 'fading');

  const status = $('bootStatus');
  if (status) {
    status.textContent = 'Connecting to server…';
    status.classList.remove('warming');
  }
  const bar = $('bootProgressBar');
  if (bar) bar.style.width = BOOT.creepPct + '%';

  // FIX: with a single bootstrap call there's no real progress to report
  // mid-flight, so the bar used to sit dead at 6% for the whole cold
  // start then jump to 100%. This creeps it toward 85% so the wait
  // reads as progress instead of looking stuck.
  clearInterval(BOOT.creepInterval);
  BOOT.creepInterval = setInterval(() => {
    if (BOOT.hidden) { clearInterval(BOOT.creepInterval); return; }
    BOOT.creepPct = Math.min(85, BOOT.creepPct + (85 - BOOT.creepPct) * 0.12);
    if (bar) bar.style.width = BOOT.creepPct + '%';
  }, 400);

  clearTimeout(BOOT.warmingTimer);
  BOOT.warmingTimer = setTimeout(() => {
    if (BOOT.hidden) return;
    if (status) { status.textContent = 'Loading up the server…'; status.classList.add('warming'); }
  }, 3000);

  setTimeout(() => {
    if (BOOT.hidden) return;
    if (status) status.textContent = 'Almost there…';
  }, 6500);

  setTimeout(() => { if (!BOOT.hidden) bootFinish(true); }, BOOT.maxWaitMs);
}
function bootRegister() { BOOT.tasks++; }

function bootComplete() {
  BOOT.done++;
  const pct = BOOT.tasks
    ? Math.min(95, Math.round((BOOT.done / BOOT.tasks) * 100))
    : 0;
  const bar = $('bootProgressBar');
  if (bar) bar.style.width = pct + '%';
  if (BOOT.done >= BOOT.tasks && !BOOT.hidden) bootFinish(false);
}

function bootFinish(forced) {
  if (BOOT.hidden) return;
  BOOT.hidden = true;
  clearTimeout(BOOT.warmingTimer);
  clearInterval(BOOT.creepInterval); // FIX: stop creeping once real data is in

  const bar = $('bootProgressBar');
  if (bar) bar.style.width = '100%';

  const elapsed = Date.now() - BOOT.startedAt;
  const hold    = Math.max(0, BOOT.minVisibleMs - elapsed) + 300;

  setTimeout(() => {
    const overlay = $('bootOverlay');
    if (!overlay) return;
    overlay.classList.add('fading');
    setTimeout(() => overlay.classList.add('hidden'), 450);
  }, hold);
}

function skeletonMemberCards(n = 6) {
  let html = '';
  for (let i = 0; i < n; i++) {
    html += `<div class="skel-member-card">
      <div class="skel skel-circle skel-member-avatar"></div>
      <div class="skel skel-line skel-member-name"></div>
      <div class="skel skel-line skel-member-sub"></div>
    </div>`;
  }
  return html;
}

function skeletonLogItems(n = 5) {
  let html = '';
  for (let i = 0; i < n; i++) {
    html += `<div class="skel-log-item">
      <div class="skel skel-circle skel-log-avatar"></div>
      <div class="skel-log-body">
        <div class="skel skel-line skel-log-name"></div>
        <div class="skel skel-line skel-log-sub"></div>
      </div>
      <div class="skel skel-log-badge"></div>
    </div>`;
  }
  return html;
}

function skeletonLeaderboard(n = 5) {
  let html = '';
  for (let i = 0; i < n; i++) {
    html += `<div class="lb-item" style="opacity:0.55">
      <div class="skel" style="width:16px;height:14px;border-radius:4px;"></div>
      <div class="skel skel-line" style="flex:1;height:10px;"></div>
      <div class="skel" style="width:60px;height:4px;border-radius:2px;"></div>
      <div class="skel" style="width:24px;height:10px;"></div>
    </div>`;
  }
  return html;
}

function setChartLoading(on) {
  document.querySelectorAll('#pageAnalytics .chart-wrap').forEach(el => {
    el.classList.toggle('loading', on);
  });
}

/* ── 4. PIN SYSTEM ─────────────────────────────────────────── */
// FIX (fixed-PIN rework): This app no longer supports per-device PIN
// setup or a locally-stored PIN hash. Access is gated by 3 interchangeable
// PINs hardcoded in CONFIG.ADMIN_PINS below — any one of them unlocks
// the app. There is no "first run" setup flow anymore: the PINs are
// fixed at build time by whoever maintains script.js.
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
      setTimeout(unlock, 400);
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

  subText.textContent = 'Enter your PIN to continue';
  overlay.classList.remove('hidden');
  $('appShell').style.display = 'none';
})();

/* ── 5. CHANGE PIN ─────────────────────────────────────────── */
// FIX (fixed-PIN rework): PINs are now fixed in CONFIG.ADMIN_PINS and
// are no longer user-changeable from the app. This function, the
// Change PIN modal, and its "Change PIN" settings row are disabled —
// to rotate a PIN, edit CONFIG.ADMIN_PINS in script.js and re-ship.
function changePIN() {
  showToast('PINs are fixed in the app build and cannot be changed here', 'info');
}

function closePinChangeModal() {
  $('pinChangeModal').classList.add('hidden');
  ['oldPin','newPin','confirmPin'].forEach(id => { if ($(id)) $(id).value = ''; });
}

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

/* ── 7. DOB SELECT BUILDER ─────────────────────────────────── */
// FIX: Replaces the single <input type="date"> with three native <select>
// elements — Day, Month, Year — so mobile users can jump straight to their
// birth year without scrolling through a drum-roll picker month-by-month.
function buildDobSelects() {
  const dayEl   = $('mDobDay');
  const monthEl = $('mDobMonth');
  const yearEl  = $('mDobYear');

  if (!dayEl || !monthEl || !yearEl) return;

  // Days 1–31
  dayEl.innerHTML = '<option value="">Day</option>' +
    Array.from({ length: 31 }, (_, i) => {
      const v = String(i + 1).padStart(2, '0');
      return `<option value="${v}">${i + 1}</option>`;
    }).join('');

  // Months Jan–Dec
  const months = ['January','February','March','April','May','June',
                  'July','August','September','October','November','December'];
  monthEl.innerHTML = '<option value="">Month</option>' +
    months.map((m, i) => {
      const v = String(i + 1).padStart(2, '0');
      return `<option value="${v}">${m}</option>`;
    }).join('');

  // Years: current year down to 1940
  const currentYear = new Date().getFullYear();
  yearEl.innerHTML = '<option value="">Year</option>' +
    Array.from({ length: currentYear - 1939 }, (_, i) => {
      const y = currentYear - i;
      return `<option value="${y}">${y}</option>`;
    }).join('');
}

// Helper: read DOB from the three selects and return YYYY-MM-DD or ''
function getDobValue() {
  const d = $('mDobDay').value;
  const m = $('mDobMonth').value;
  const y = $('mDobYear').value;
  return (y && m && d) ? `${y}-${m}-${d}` : '';
}

// Helper: populate the three selects from a YYYY-MM-DD string
function setDobValue(dateStr) {
  if (!dateStr) {
    $('mDobDay').value   = '';
    $('mDobMonth').value = '';
    $('mDobYear').value  = '';
    return;
  }
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    $('mDobYear').value  = parts[0];
    $('mDobMonth').value = parts[1];
    $('mDobDay').value   = parts[2];
  }
}

/* ── 8. PRINT STYLES ───────────────────────────────────────── */
// FIX: Injects a <style media="print"> so the report doesn't print
// as a dark page consuming full ink cartridges.
function injectPrintStyles() {
  const style = document.createElement('style');
  style.media = 'print';
  style.textContent = `
    body { background: #fff !important; color: #000 !important; }
    .app-header, .counter-strip, .tab-bar, .undo-bar,
    .toast-container, #pinOverlay, .btn-primary, .btn-secondary,
    .btn-danger, .report-filters, #generateReportBtn,
    .boot-overlay { display: none !important; }
    .page-container { padding: 0 !important; overflow: visible !important; }
    .page { display: flex !important; }
    .page:not(#pageReports) { display: none !important; }
    .card { background: #fff !important; border: 1px solid #ccc !important; box-shadow: none !important; }
    .report-table th, .report-table td { color: #000 !important; border-color: #ccc !important; }
    .report-totals td { background: #f5f5f5 !important; color: #000 !important; }
    .tag.absent { background: #fee !important; color: #900 !important; border-color: #fcc !important; }
    .tag.new-member { background: #efe !important; color: #060 !important; border-color: #cfc !important; }
    .badge { background: #333 !important; }
    .card-title, .card-title i { color: #000 !important; }
    #reportOutput.hidden { display: block !important; }
  `;
  document.head.appendChild(style);
}

/* ── 9. NAVIGATION ─────────────────────────────────────────── */
function setupNavigation() {
  $$('.tab-item').forEach(tab => {
    tab.addEventListener('click', () => { if (tab.dataset.page) navigateTo(tab.dataset.page); });
  });
  $('settingsHeaderBtn').addEventListener('click', () => navigateTo('pageSettings'));
}

function navigateTo(pageId) {
  $$('.page').forEach(p => p.classList.remove('active'));
  $$('.tab-item').forEach(t => t.classList.remove('active'));

  $(pageId).classList.add('active');
  const tab = document.querySelector(`.tab-item[data-page="${pageId}"]`);
  if (tab) tab.classList.add('active');

  const titles = {
    pageHome:      'Attendance Desk',
    pageMembers:   'Member Directory',
    pageOfferings: 'Offerings',
    pageAnalytics: 'Analytics',
    pageReports:   'Reports',
    pageSettings:  'Settings',
    pageHistory:   'History',
    pageFollowup:  'Follow-up',
  };
  $('headerPageTitle').textContent = titles[pageId] || '';

  if (pageId === 'pageAnalytics') renderAnalytics();
  if (pageId === 'pageMembers')   renderMemberGrid();
  if (pageId === 'pageHistory')   loadHistory();
}

/* ── 10. MEMBER CACHE ──────────────────────────────────────── */
async function loadMembersCache(force = false) {
  const now = Date.now();
  if (!force && STATE.members.length && (now - STATE.memberCacheTime) < CONFIG.CACHE_TTL_MS) return;

  // Skeleton only on explicit force-reload — the initial load is
  // covered by the boot overlay, so the grid behind it doesn't need one.
  if (force) {
    const grid = $('memberGrid');
    if (grid) grid.innerHTML = skeletonMemberCards(6);
  }

  try {
    const data = await apiFetch({ action: 'getMembers' });
    if (Array.isArray(data.data)) {
      STATE.members = data.data;
      STATE.memberCacheTime = Date.now();
      renderMemberGrid();
      updateMemberStats();
    }
  } catch (e) {
    console.warn('Member cache load failed:', e);
    if (force) {
      const grid = $('memberGrid');
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
        <i class="fa-solid fa-triangle-exclamation"></i>
        <p>Could not load members — check connection</p>
      </div>`;
    }
  }
}

function clearMemberCache() {
  STATE.members = [];
  STATE.memberCacheTime = 0;
  showToast('Cache cleared — reloading…', 'info');
  loadMembersCache(true);
}

/* ── 11. HOME PAGE ─────────────────────────────────────────── */
function setupHomeEvents() {
  // Service selector
  // FIX: after switching service, re-run search so "Present"/"Marked"
  // states update immediately for the newly selected service.
  $$('#markCard .svc-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#markCard .svc-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      STATE.selectedService = btn.dataset.service;
      // Re-run search so mark-state reflects the new service choice
      const query = $('searchInput').value.trim();
      if (query) runSearch(query);
    });
  });

  // Search input
  const input = $('searchInput');
  const clear = $('searchClear');

  input.addEventListener('input', () => {
    clear.classList.toggle('hidden', !input.value);
    clearTimeout(STATE.searchDebounceTimer);
    STATE.searchDebounceTimer = setTimeout(() => runSearch(input.value.trim()), CONFIG.DEBOUNCE_MS);
  });

  clear.addEventListener('click', () => {
    input.value = '';
    clear.classList.add('hidden');
    $('searchResults').innerHTML = '';
  });

  // Log filters
  $$('#logCard .filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#logCard .filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      STATE.logFilter = btn.dataset.filter;
      STATE.logPage = 1;
      renderLogList();
    });
  });

  // Pagination
  $('logPrevBtn').addEventListener('click', () => {
    if (STATE.logPage > 1) { STATE.logPage--; renderLogList(); }
  });
  $('logNextBtn').addEventListener('click', () => {
    const filtered = getFilteredLog();
    const pages = Math.ceil(filtered.length / CONFIG.LOG_PAGE_SIZE);
    if (STATE.logPage < pages) { STATE.logPage++; renderLogList(); }
  });
}

function runSearch(query) {
  const results = $('searchResults');
  if (!query) { renderExpected(); return; }

  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const toks = norm(query).split(/\s+/).filter(Boolean);
  const qDigits = query.replace(/\D/g, '');
  const scored = [];
  STATE.members.forEach(m => {
    const name = norm(m.name), digits = String(m.phone || '').replace(/\D/g, '');
    let score = 0;
    if (qDigits.length >= 3 && /^[\d\s+()-]+$/.test(query)) {
      if (digits.endsWith(qDigits)) score = 90; else if (digits.includes(qDigits)) score = 60;
    } else if (toks.every(t => name.includes(t))) {
      const words = name.split(/\s+/);
      score = name.startsWith(toks.join(' ')) ? 100 : toks.every(t => words.some(w => w.startsWith(t))) ? 80 : 50;
    }
    if (score) scored.push({ m, score });
  });
  const matches = scored.sort((a, b) => b.score - a.score || a.m.name.localeCompare(b.m.name)).slice(0, 12).map(x => x.m);

  if (!matches.length) {
    results.innerHTML = `<div class="empty-state"><i class="fa-solid fa-user-slash"></i><p>No member found for "${escHtml(query)}"</p><button class="btn-primary btn-sm" id="addFromSearchBtn" data-q="${escHtml(query)}" type="button">Add "${escHtml(query)}" as a new member</button></div>`;
    return;
  }

  results.innerHTML = matches.map(m => buildResultCard(m)).join('');

  results.querySelectorAll('.mark-btn:not(.already-marked)').forEach(btn => {
    btn.addEventListener('click', () => markAttendance(btn.dataset.id));
  });
}

function buildResultCard(m) {
  const initials = getInitials(m.name);
  const genderClass = m.gender?.toLowerCase() === 'male' ? 'male' : '';
  const alreadyMarked = STATE.todayLog.some(l => l.id == m.id && l.service === STATE.selectedService);
  const maskedPhone = maskPhone(m.phone);
  const genderAccent = m.gender?.toLowerCase() === 'male' ? 'male' : 'female';

  return `
    <div class="result-card result-card--${genderAccent}">
      <div class="result-avatar ${genderClass}">${initials}</div>
      <div class="result-info">
        <div class="result-name">${escHtml(m.name)}</div>
        <div class="result-meta">
          <span class="result-meta-tag"><i class="fa-solid fa-${m.gender?.toLowerCase() === 'male' ? 'mars' : 'venus'}"></i> ${escHtml(m.gender || '—')}</span>
          <span class="result-phone-masked">${maskedPhone}</span>
        </div>
      </div>
      <div class="result-action">
        <button class="mark-btn ${alreadyMarked ? 'already-marked' : ''}" data-id="${escHtml(String(m.id))}">
          ${alreadyMarked ? '<i class="fa-solid fa-check"></i> Marked' : '<i class="fa-solid fa-plus"></i> Present'}
        </button>
      </div>
    </div>`;
}

// FIX v2.5: real error handling — network failures still queue offline
// and keep the optimistic entry (unchanged UX); app-level rejections
// (e.g. a genuine server-side duplicate) now REVERT the optimistic
// entry and surface the real reason, instead of silently pretending
// it worked.
async function markAttendance(memberId) {
  const member = STATE.members.find(m => m.id == memberId);
  if (!member) return;

  const service = STATE.selectedService;
  const now     = new Date();
  const timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const today   = formatDate(now);

  if (STATE.todayLog.some(l => l.id == memberId && l.service === service)) {
    showToast(`${member.name} already marked for ${service} service`, 'error');
    return;
  }

  const logEntry = {
    id: memberId,
    name: member.name,
    gender: member.gender,
    service,
    time: timeStr,
    isNew: isNewMemberToday(member),
    _pending: true, // FIX v2.5: marks this as not-yet-confirmed by the server
  };
  STATE.todayLog.unshift(logEntry);
  STATE.lastMarked = { memberId, service, logIndex: 0 };
  renderLogList();
  renderCounters();
  runSearch($('searchInput').value.trim()); // re-render flips this button to "Marked" immediately

  showUndoBar(member.name, service);

  const payload = { action: 'markAttendance', memberId, memberName: member.name, service, date: today };
  try {
    await apiSubmit(payload);
    logEntry._pending = false;
    showToast(`${member.name} marked present`, 'success', `${service} Service · ${timeStr}`);
   } catch (e) {
    if (e.type === 'app') {
      STATE.todayLog = STATE.todayLog.filter(l => l !== logEntry);
      hideUndoBar();
      renderLogList();
      renderCounters();
      runSearch($('searchInput').value.trim());
      showToast(e.message || `${member.name} could not be marked`, 'error');
    } else {
      showToast('Saved offline — will sync shortly', 'info');
    }
  }
}   

// FIX v2.5: undo now also distinguishes app-level vs network failures,
// and shows a spinner on the undo button for the round-trip.
async function undoAttendance() {
  if (!STATE.lastMarked) return;
  const { memberId, service } = STATE.lastMarked;

  const undoBtn = $('undoBtn');
  setButtonLoading(undoBtn, true, 'Undoing…');

  // Optimistically remove from local state
  const removedEntry = STATE.todayLog.find(l => l.id == memberId && l.service === service);
  STATE.todayLog = STATE.todayLog.filter(l => !(l.id == memberId && l.service === service));
  clearTimeout(STATE.undoTimer);
  renderLogList();
  renderCounters();
  runSearch($('searchInput').value.trim());

  try {
    await apiSubmit({ action: 'undoAttendance', memberId, service, date: formatDate(new Date()) });
    hideUndoBar();
    showToast('Attendance undone', 'info');
  } catch (e) {
    // Either a network failure or a genuine NOT_FOUND from the server —
    // either way, restore the entry so local state stays consistent
    // with what's actually confirmed.
    if (removedEntry) {
      STATE.todayLog.unshift(removedEntry);
      renderLogList();
      renderCounters();
      runSearch($('searchInput').value.trim());
    }
    hideUndoBar();
    showToast(e.type === 'app' ? (e.message || 'Undo failed') : 'Undo failed — record remains on server', 'error');
  } finally {
    setButtonLoading(undoBtn, false);
    STATE.lastMarked = null;
  }
}

function showUndoBar(name, service) {
  clearTimeout(STATE.undoTimer);
  $('undoMsg').textContent = `${name} marked for ${service}`;
  $('undoBar').classList.remove('hidden');
  $('undoBtn').onclick = undoAttendance;
  STATE.undoTimer = setTimeout(hideUndoBar, CONFIG.UNDO_TIMEOUT_MS);
}

function hideUndoBar() {
  $('undoBar').classList.add('hidden');
}

/* ── TODAY LOG ─────────────────────────────────────────────── */
async function loadTodayLog() {
  // Only show skeleton if the log is empty AND we're not already
  // populated — the boot overlay covers the very first fetch anyway.
  const list = $('logList');
  const showSkeleton = list && !STATE.todayLog.length;
  if (showSkeleton) list.innerHTML = skeletonLogItems(5);

  try {
    const data = await apiFetch({ action: 'getAttendance' });
    if (Array.isArray(data.data)) {
      STATE.todayLog = data.data.map(r => ({
        id: r.memberId,
        name: r.memberName,
        gender: r.gender,
        service: r.service,
        time: r.time,
        isNew: r.isNew || false,
      }));
      renderLogList();
      renderCounters();
    } else if (showSkeleton) {
      renderLogList();
    }
  } catch (e) {
    if (showSkeleton) renderLogList();
  }
}

/* ── 11a. POLLING (FIX v2.5) ───────────────────────────────── */
// Refreshes today's attendance log + offerings on an interval while the
// tab is visible, plus immediately whenever the tab regains focus — so
// a second device marking attendance shows up here without a manual
// reload. Uses a MERGE strategy rather than overwrite: any locally
// pending entry (an optimistic mark whose apiSubmit call is still in
// flight, or one sitting in the offline queue) is preserved on top of
// whatever the server returns, so it can't flicker away mid-sync.
function startPolling() {
  if (STATE.pollIntervalId) clearInterval(STATE.pollIntervalId);

  STATE.pollIntervalId = setInterval(() => {
    if (document.visibilityState === 'visible') pollTodayData();
  }, CONFIG.POLLING_INTERVAL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pollTodayData();
  });
}

async function pollTodayData() {
  try {
    const [logData, offerData] = await Promise.all([
      apiFetch({ action: 'getAttendance' }),
      apiFetch({ action: 'getTodayOfferings' }),
    ]);

    if (Array.isArray(logData.data))   mergeTodayLog(logData.data);
    if (Array.isArray(offerData.data)) mergeTodayOfferings(offerData.data);
  } catch (e) {
    // Silent by design — a failed poll shouldn't interrupt the user.
    // The offline queue + manual "Sync Now" remain the real fallback.
  }
}

function mergeTodayLog(serverLog) {
  const mapped = serverLog.map(r => ({
    id: r.memberId,
    name: r.memberName,
    gender: r.gender,
    service: r.service,
    time: r.time,
    isNew: r.isNew || false,
  }));

  // Keep any locally pending entry the server doesn't know about yet.
  const pendingLocal = STATE.todayLog.filter(l =>
    l._pending && !mapped.some(m => m.id == l.id && m.service === l.service)
  );

  STATE.todayLog = [...pendingLocal, ...mapped];
  renderLogList();
  renderCounters();
  runSearch($('searchInput').value.trim());
}

function mergeTodayOfferings(serverOfferings) {
  // Keep any offline-queued offering the server hasn't recorded yet.
  // Rough de-dupe on service+amount since offerings have no client-side id.
  const stillPending = STATE.todayOfferings.filter(p =>
    p.offline && !serverOfferings.some(s => s.service === p.service && Number(s.amount) === Number(p.amount))
  );

  STATE.todayOfferings = [...serverOfferings, ...stillPending];
  renderOfferingHistory();
}

function getFilteredLog() {
  if (STATE.logFilter === 'All') return STATE.todayLog;
  return STATE.todayLog.filter(l => l.service === STATE.logFilter);
}

function renderLogList() {
  const filtered  = getFilteredLog();
  const list      = $('logList');
  const paginator = $('logPagination');
  const pageSize  = CONFIG.LOG_PAGE_SIZE;
  const pages     = Math.max(1, Math.ceil(filtered.length / pageSize));

  STATE.logPage = Math.min(STATE.logPage, pages);
  const slice = filtered.slice((STATE.logPage - 1) * pageSize, STATE.logPage * pageSize);

  if (!filtered.length) {
    list.innerHTML = `<div class="empty-state"><i class="fa-solid fa-moon"></i><p>No attendance marked yet today</p></div>`;
    paginator.classList.add('hidden');
    return;
  }

  list.innerHTML = slice.map(buildLogItem).join('');
  paginator.classList.toggle('hidden', pages <= 1);
  $('logPageInfo').textContent = `${STATE.logPage} / ${pages}`;
  $('logPrevBtn').disabled = STATE.logPage <= 1;
  $('logNextBtn').disabled = STATE.logPage >= pages;
}

function buildLogItem(entry) {
  const initials = getInitials(entry.name);
  const gClass   = entry.gender?.toLowerCase() === 'male' ? 'male' : '';
  const svcClass = entry.service?.toLowerCase() || 'first';
  const svcLabel = entry.service || 'First';
  const newTag   = entry.isNew ? `<span class="new-visitor-tag">NEW</span>` : '';
  return `
    <div class="log-item ${entry.isNew ? 'new-member-today' : ''}">
      <div class="log-avatar-sm ${gClass}">${initials}</div>
      <div class="log-info">
        <div class="log-name">${escHtml(entry.name)} ${newTag}</div>
        <div class="log-sub">${entry.time || ''}</div>
      </div>
      <span class="log-badge ${svcClass}">${svcLabel}</span>
      <button class="log-remove" data-id="${escHtml(String(entry.id))}" data-service="${escHtml(entry.service || '')}" aria-label="Remove ${escHtml(entry.name)} from ${svcLabel}">Remove</button>
    </div>`;
}

function renderCounters() {
  const counts = { First: 0, Second: 0, Combined: 0 };
  STATE.todayLog.forEach(l => { if (counts[l.service] !== undefined) counts[l.service]++; });
  const total = counts.First + counts.Second + counts.Combined;

  const ids = { First: 'cnt1st', Second: 'cnt2nd', Combined: 'cntComb' };
  Object.entries(ids).forEach(([svc, id]) => {
    const el     = $(id);
    const oldVal = parseInt(el.textContent) || 0;
    el.textContent = counts[svc];
    if (counts[svc] !== oldVal) {
      el.classList.add('pulse');
      setTimeout(() => el.classList.remove('pulse'), 400);
    }
  });
  $('cntTotal').textContent = total;
}

/* ── 12. MEMBERS PAGE ─────────────────────────────────────── */
function setupMembersEvents() {
  $('addMemberBtn').addEventListener('click', openAddMemberModal);

  $('memberSearch').addEventListener('input', debounce(() => {
    STATE.memberSearchQuery = $('memberSearch').value.trim().toLowerCase();
    renderMemberGrid();
  }, CONFIG.DEBOUNCE_MS));

  $('memberSort').addEventListener('change', () => {
    STATE.memberSort = $('memberSort').value;
    renderMemberGrid();
  });

  $('memberGenderFilter').addEventListener('change', () => {
    STATE.memberGenderFilter = $('memberGenderFilter').value;
    renderMemberGrid();
  });
}

function renderMemberGrid() {
  const grid = $('memberGrid');
  let list   = [...STATE.members];

  if (STATE.memberSearchQuery) {
    const q = STATE.memberSearchQuery;
    list = list.filter(m =>
      m.name?.toLowerCase().includes(q) ||
      String(m.phone || '').includes(q) ||
      m.email?.toLowerCase().includes(q)
    );
  }

  if (STATE.memberGenderFilter !== 'all') {
    list = list.filter(m => m.gender?.toLowerCase() === STATE.memberGenderFilter);
  }

  if (STATE.memberSort === 'az')              list.sort((a,b) => (a.name||'').localeCompare(b.name||''));
  else if (STATE.memberSort === 'za')         list.sort((a,b) => (b.name||'').localeCompare(a.name||''));
  else if (STATE.memberSort === 'recent')     list.sort((a,b) => new Date(b.dateJoined||0) - new Date(a.dateJoined||0));
  else if (STATE.memberSort === 'attendance') list.sort((a,b) => (b.totalAttendance||0) - (a.totalAttendance||0));

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><i class="fa-solid fa-users-slash"></i><p>${STATE.members.length ? 'No members match your filters' : 'No members yet'}</p></div>`;
  } else {
    grid.innerHTML = list.map(buildMemberCard).join('');
    grid.querySelectorAll('.member-card').forEach(card => {
      card.addEventListener('click', () => openProfileModal(card.dataset.id));
    });
  }
  updateMemberStats();
}

function buildMemberCard(m) {
  const initials = getInitials(m.name);
  const gClass   = m.gender?.toLowerCase() === 'male' ? 'male' : '';
  const joined   = m.dateJoined ? formatDisplayDate(m.dateJoined) : '';

  return `
    <div class="member-card" data-id="${escHtml(String(m.id))}">
      <div class="member-avatar ${gClass}">${initials}</div>
      <div class="member-card-name">${escHtml(m.name)}</div>
      <div class="member-card-sub">${joined}</div>
    </div>`;
}

function buildAttDots(history) {
  const slots = 12;
  const arr   = history.slice(-slots);
  while (arr.length < slots) arr.unshift(null);
  return arr.map(v => `<div class="att-dot ${v === true ? 'present' : ''}"></div>`).join('');
}

function updateMemberStats() {
  const total  = STATE.members.length;
  const male   = STATE.members.filter(m => m.gender?.toLowerCase() === 'male').length;
  const female = STATE.members.filter(m => m.gender?.toLowerCase() === 'female').length;
  $('totalMembersCount').textContent = total;
  $('maleCount').textContent  = male;
  $('femaleCount').textContent = female;
}

/* ── MEMBER MODAL ─────────────────────────────────────────── */
function openAddMemberModal() {
  $('memberModalTitle').textContent = 'Add New Member';
  $('editMemberId').value = '';
  ['mName','mPhone','mParentPhone','mEmail','mAddress'].forEach(id => $(id).value = '');
  $('mGender').value = '';
  setDobValue('');                        // FIX: use DOB helper
  $('mDateJoined').value = formatDate(new Date());
  $('memberModal').classList.remove('hidden');
}

function openEditMemberModal(m) {
  $('memberModalTitle').textContent = 'Edit Member';
  $('editMemberId').value  = m.id;
  $('mName').value         = m.name || '';
  $('mGender').value       = m.gender || '';
  $('mPhone').value        = m.phone || '';
  $('mParentPhone').value  = m.parentPhone || '';
  $('mEmail').value        = m.email || '';
  $('mAddress').value      = m.address || '';
  setDobValue(m.dob || '');              // FIX: use DOB helper
  $('mDateJoined').value   = m.dateJoined || '';
  $('memberModal').classList.remove('hidden');
  $('profileModal').classList.add('hidden');
}

function closeMemberModal() {
  $('memberModal').classList.add('hidden');
}

// FIX v2.5: uses setButtonLoading + distinguishes app-level rejection
// (e.g. NOT_FOUND on edit) from a network failure in the toast wording.
async function saveMember() {
  const id   = $('editMemberId').value;
  const name = $('mName').value.trim();
  if (!name) { showToast('Full name is required', 'error'); return; }

  const memberData = {
    action:      id ? 'editMember' : 'addMember',
    id,
    name,
    gender:      $('mGender').value,
    phone:       $('mPhone').value.trim(),
    parentPhone: $('mParentPhone').value.trim(),
    email:       $('mEmail').value.trim(),
    address:     $('mAddress').value.trim(),
    dob:         getDobValue(),          // FIX: reads from three selects
    dateJoined:  $('mDateJoined').value,
  };

  if (!id) {
    const digits = v => String(v || '').replace(/\D/g, '');
    const twin = STATE.members.find(m => m.name.trim().toLowerCase() === name.toLowerCase() ||
      (digits(memberData.phone).length > 6 && digits(m.phone) === digits(memberData.phone)));
    if (twin && !(await confirmWithPin(`${twin.name} already exists${twin.phone ? ' (' + twin.phone + ')' : ''}. Add this as a new member anyway?`, { noPin: true }))) return;
  }
  const btn = $('saveMemberBtn');
  setButtonLoading(btn, true, 'Saving…');
  try {
    await apiSubmit(memberData);
    showToast(id ? 'Member updated' : 'Member added', 'success');
    closeMemberModal();
    await loadMembersCache(true);
  } catch (e) {
    if (e.type === 'app') {
      showToast(e.message || 'Failed to save', 'error');
    } else {
      showToast('Network error — please retry', 'error');
    }
  } finally {
    setButtonLoading(btn, false);
  }
}

/* ── PROFILE MODAL ────────────────────────────────────────── */
async function openProfileModal(memberId) {
  const m = STATE.members.find(m => m.id == memberId);
  if (!m) return;

  const gClass   = m.gender?.toLowerCase() === 'male' ? 'male' : '';
  const initials = getInitials(m.name);

  $('profileBody').innerHTML = `
    <div class="profile-header">
      <div class="profile-avatar ${gClass}">${initials}</div>
      <div>
        <div class="profile-name">${escHtml(m.name)}</div>
        <div class="profile-since">Member since ${m.dateJoined ? formatDisplayDate(m.dateJoined) : '—'}</div>
      </div>
    </div>
    <div class="profile-stats">
      <div class="profile-stat"><div class="profile-stat-val" id="ps-sundays">—</div><div class="profile-stat-label">Sundays</div></div>
      <div class="profile-stat"><div class="profile-stat-val" id="ps-streak">—</div><div class="profile-stat-label">Streak</div></div>
      <div class="profile-stat"><div class="profile-stat-val" id="ps-lastseen">—</div><div class="profile-stat-label">Last Seen</div></div>
    </div>
    <div class="attendance-dots" id="ps-dots" style="justify-content:flex-start;margin:4px 0 12px;">
      ${buildAttDots([])}
    </div>
    <div class="profile-fields">
      ${profileField('fa-venus-mars', 'Gender', m.gender)}
      ${profileField('fa-phone', 'Phone', m.phone)}
      ${profileField('fa-phone-volume', "Parent's Phone", m.parentPhone)}
      ${profileField('fa-envelope', 'Email', m.email)}
      ${profileField('fa-location-dot', 'Address', m.address)}
      ${profileField('fa-cake-candles', 'Date of Birth', m.dob ? formatDisplayDate(m.dob) : null)}
    </div>`;

  $('profileEditBtn').onclick   = () => openEditMemberModal(m);
  $('profileDeleteBtn').onclick = () => confirmDeleteMember(m);
  $('profileModal').classList.remove('hidden');

  try {
    const data = { data: await hPost({ action: 'memberProfile', id: memberId }) };
    if (data.data) {
      const p = data.data;
      if ($('ps-sundays'))  $('ps-sundays').textContent  = p.totalAttended ?? 0;
      if ($('ps-streak'))   $('ps-streak').textContent   = p.streak ?? 0;
      if ($('ps-lastseen')) $('ps-lastseen').textContent = p.lastSeen ? formatDisplayDate(p.lastSeen) : 'Never';
      const psDots = $('ps-dots');
      if (psDots && Array.isArray(p.history)) {
        const seen = new Set(p.history.map(h => h.date));
        const slots = [];
        const sun = new Date(formatDate(new Date()) + 'T12:00:00Z');
        sun.setUTCDate(sun.getUTCDate() - sun.getUTCDay());
        for (let i = 0; i < 12; i++) { slots.unshift(seen.has(sun.toISOString().slice(0, 10))); sun.setUTCDate(sun.getUTCDate() - 7); }
        psDots.innerHTML = buildAttDots(slots);
      }
    }
  } catch (e) { /* non-critical — stats stay as dashes */ }
}

function profileField(icon, label, val) {
  if (!val) return '';
  return `
    <div class="profile-field">
      <i class="fa-solid ${icon} profile-field-icon"></i>
      <div>
        <div class="profile-field-label">${label}</div>
        <div class="profile-field-val">${escHtml(String(val))}</div>
      </div>
    </div>`;
}

function closeProfileModal() {
  $('profileModal').classList.add('hidden');
}

/* ── DELETE MEMBER ────────────────────────────────────────── */
let _pendingDeleteId = null;

function confirmDeleteMember(m) {
  _pendingDeleteId = m.id;
  $('deleteConfirmName').textContent = m.name;
  $('deleteConfirmModal').classList.remove('hidden');
  $('confirmDeleteBtn').onclick = executeSoftDelete;
}

function closeDeleteModal() {
  $('deleteConfirmModal').classList.add('hidden');
  _pendingDeleteId = null;
}

// FIX v2.5: spinner on the confirm button + app/network error distinction.
async function executeSoftDelete() {
  if (!_pendingDeleteId) return;
  const btn = $('confirmDeleteBtn');
  setButtonLoading(btn, true, 'Deleting…');
  try {
    await apiSubmit({ action: 'softDeleteMember', id: _pendingDeleteId });
    STATE.members = STATE.members.filter(m => m.id != _pendingDeleteId);
    closeDeleteModal();
    closeProfileModal();
    renderMemberGrid();
    showToast('Member removed from directory', 'success');
  } catch (e) {
    showToast(e.type === 'app' ? (e.message || 'Delete failed') : 'Network error', 'error');
  } finally {
    setButtonLoading(btn, false);
  }
}

/* ── 13. OFFERINGS PAGE ───────────────────────────────────── */
function setupOfferingsEvents() {
  $$('#offeringForm .svc-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#offeringForm .svc-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      STATE.offeringService = btn.dataset.service;
    });
  });
}

async function loadTodayOfferings() {
  try {
    const data = await apiFetch({ action: 'getTodayOfferings', date: formatDate(new Date()) });
    if (Array.isArray(data.data)) {
      STATE.todayOfferings = data.data;
      renderOfferingHistory();
    }
  } catch (e) {}
}

// FIX v2.5: real error handling — network failure still queues offline
// (unchanged UX with the "pending sync" tag); an app-level rejection
// (e.g. INVALID_AMOUNT slipping past the client check) reverts nothing
// optimistic since nothing was added yet, and just surfaces the reason.
async function submitOffering() {
  const amount = parseFloat($('offeringAmount').value);
  if (!amount || amount <= 0) { showToast('Enter a valid amount', 'error'); return; }

  const service = STATE.offeringService;
  const date    = formatDate(new Date());
  const btn     = $('submitOfferingBtn');

  if (!(await confirmWithPin(`Record ₦${amount.toLocaleString()} for ${service} service?`, { noPin: true }))) return;
  setButtonLoading(btn, true, 'Recording…');
  try {
    await apiSubmit({ action: 'recordOffering', service, amount, date });
    STATE.todayOfferings.push({
      service, amount,
      time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    });
    renderOfferingHistory();
    $('offeringAmount').value = '';
    showToast(`₦${amount.toLocaleString()} recorded for ${service} service`, 'success');
  } catch (e) {
    if (e.type === 'app') {
      showToast(e.message || 'Failed to record offering', 'error');
    } else {
      showToast('Saved offline — will sync', 'info');
      STATE.todayOfferings.push({ service, amount, time: '--:--', offline: true });
      renderOfferingHistory();
      $('offeringAmount').value = '';
      // Already enqueued inside apiSubmit for network failures.
    }
  } finally {
    setButtonLoading(btn, false);
  }
}

function renderOfferingHistory() {
  const container = $('offeringHistory');
  if (!STATE.todayOfferings.length) {
    container.innerHTML = `<div class="empty-state"><i class="fa-solid fa-coins"></i><p>No offerings recorded today</p></div>`;
    return;
  }
  container.innerHTML = STATE.todayOfferings.map(o => `
    <div class="offering-record">
      <div>
        <div class="offering-record-svc">${escHtml(o.service)} Service · ${o.time || ''}${o.offline ? ' <span style="color:var(--orange);font-size:0.65rem">(pending sync)</span>' : ''}</div>
      </div>
      <div class="offering-record-amount">₦${Number(o.amount).toLocaleString()}</div>
    </div>`).join('');
}

/* ── 14. ANALYTICS PAGE ───────────────────────────────────── */
function setupAnalyticsEvents() {
  $('analyticsRange').addEventListener('change', () => {
    STATE.analyticsRange = $('analyticsRange').value;
    renderAnalytics();
  });
}

async function renderAnalytics() {
  // Kick off loading indicators immediately so the user sees the
  // page respond the moment they tap a range or open Analytics.
  setChartLoading(true);
  const lb = $('leaderboard');
  if (lb) lb.innerHTML = skeletonLeaderboard(5);

  try {
    const data = await apiFetch({ action: 'getAnalytics', range: STATE.analyticsRange });
    const d = data.data;
    renderKPIs(d);
    renderTrendChart(d.trendLabels, d.trendData);
    renderOfferChart(d.offerLabels, d.offerData);
    renderGenderChart(d.maleCount, d.femaleCount);
    renderAvgSvcChart(d.avgFirst, d.avgSecond, d.avgCombined);
    renderGrowthChart(d.growthLabels, d.growthData);
    renderLeaderboard(d.topMembers);
  } catch (e) {
    console.warn('Analytics load failed:', e);
    renderLeaderboard([]);
  } finally {
    setChartLoading(false);
  }
}

function renderKPIs(d) {
  $('kpiTotal').textContent  = d.totalMembers ?? '—';
  $('kpiAvg').textContent    = d.avgAttendance ?? '—';
  $('kpiMale').textContent   = d.totalMembers ? Math.round((d.maleCount / d.totalMembers) * 100) + '%' : '—';
  $('kpiFemale').textContent = d.totalMembers ? Math.round((d.femaleCount / d.totalMembers) * 100) + '%' : '—';
}

function buildChart(id, config) {
  if (STATE.charts[id]) STATE.charts[id].destroy();
  const ctx = $(id).getContext('2d');
  STATE.charts[id] = new Chart(ctx, config);
}

// FIX: Resolve chart colors dynamically from CSS variables at call time,
// not once at module load. This makes them work correctly if the user's
// system switches light/dark mode mid-session.
function getChartColors() {
  const style = getComputedStyle(document.documentElement);
  return {
    text:   style.getPropertyValue('--text-secondary').trim() || '#9a9690',
    orange: '#e8621a',
    blue:   '#4a9eff',
    green:  '#3dba7e',
    pink:   '#e879a0',
    grid:   'rgba(255,255,255,0.06)',
  };
}

function chartScales(yLabel = '') {
  const C = getChartColors();
  return {
    x: {
      grid:  { color: C.grid },
      ticks: { color: C.text, font: { family: 'Montserrat', size: 10 } },
    },
    y: {
      grid:  { color: C.grid },
      ticks: { color: C.text, font: { family: 'Montserrat', size: 10 } },
      title: yLabel ? { display: true, text: yLabel, color: C.text } : undefined,
    },
  };
}

function chartLegend() {
  const C = getChartColors();
  return { labels: { color: C.text, font: { family: 'Montserrat', size: 10 }, boxWidth: 10 } };
}

function renderTrendChart(labels = [], data = []) {
  const C = getChartColors();
  buildChart('trendChart', {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Total Attendance',
        data,
        borderColor: C.orange,
        backgroundColor: 'rgba(232,98,26,0.12)',
        borderWidth: 2,
        pointBackgroundColor: C.orange,
        pointRadius: 4,
        fill: true,
        tension: 0.4,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      scales: chartScales('Members'),
    },
  });
}

function renderOfferChart(labels = [], data = []) {
  const C = getChartColors();
  buildChart('offerChart', {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Offering (₦)',
        data,
        backgroundColor: 'rgba(232,98,26,0.7)',
        borderColor: C.orange,
        borderWidth: 1,
        borderRadius: 4,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      scales: chartScales('₦'),
    },
  });
}

function renderGenderChart(male = 0, female = 0) {
  const C = getChartColors();
  buildChart('genderChart', {
    type: 'doughnut',
    data: {
      labels: ['Male', 'Female'],
      datasets: [{ data: [male, female], backgroundColor: [C.blue, C.pink], borderWidth: 0 }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      cutout: '65%',
    },
  });
}

function renderAvgSvcChart(first = 0, second = 0, combined = 0) {
  const C = getChartColors();
  buildChart('avgSvcChart', {
    type: 'doughnut',
    data: {
      labels: ['1st Service', '2nd Service', 'Combined'],
      datasets: [{
        data: [first, second, combined],
        backgroundColor: [C.orange, C.blue, C.green],
        borderWidth: 0,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      cutout: '65%',
    },
  });
}

function renderGrowthChart(labels = [], data = []) {
  const C = getChartColors();
  buildChart('growthChart', {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Cumulative Members',
        data,
        borderColor: C.green,
        backgroundColor: 'rgba(61,186,126,0.10)',
        borderWidth: 2,
        pointBackgroundColor: C.green,
        pointRadius: 3,
        fill: true,
        tension: 0.4,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      scales: chartScales('Members'),
    },
  });
}

function renderLeaderboard(top = []) {
  const lb = $('leaderboard');
  if (!top.length) {
    lb.innerHTML = `<div class="empty-state"><i class="fa-solid fa-trophy"></i><p>No data yet</p></div>`;
    return;
  }
  const max = top[0]?.count || 1;
  lb.innerHTML = top.map((m, i) => `
    <div class="lb-item" style="animation-delay:${i * 0.04}s">
      <div class="lb-rank ${i < 3 ? 'top' : ''}">${i + 1}</div>
      <div class="lb-name">${escHtml(m.name)}</div>
      <div class="lb-bar-wrap"><div class="lb-bar" style="width:${Math.round((m.count / max) * 100)}%"></div></div>
      <div class="lb-count">${m.count}</div>
    </div>`).join('');
}

/* ── 15. REPORTS PAGE ─────────────────────────────────────── */
function setupReportsEvents() {
  $$('.period-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.period-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      STATE.reportPeriod = btn.dataset.period;
    });
  });
}

// FIX v2.5: uses the shared setButtonLoading helper instead of its own
// manual innerHTML swap, and surfaces app-level report failures cleanly.
async function generateReport() {
  const btn = $('generateReportBtn');
  setButtonLoading(btn, true, 'Generating…');

  try {
    const data = await apiFetch({ action: 'generateReport', period: STATE.reportPeriod });
    renderReport(data.data);
    $('reportOutput').classList.remove('hidden');
  } catch (e) {
    showToast('Failed to generate report: ' + (e.message || ''), 'error');
  } finally {
    setButtonLoading(btn, false);
  }
}

function renderReport(r) {
  const tbody = $('reportTableBody');
  let t1=0, t2=0, tC=0, tT=0, tO=0;

  tbody.innerHTML = (r.rows || []).map(row => {
    t1 += row.first||0; t2 += row.second||0; tC += row.combined||0;
    tT += row.total||0; tO += row.offering||0;
    return `<tr>
      <td>${escHtml(row.date)}</td>
      <td>${row.first||0}</td>
      <td>${row.second||0}</td>
      <td>${row.combined||0}</td>
      <td>${row.total||0}</td>
      <td>₦${(row.offering||0).toLocaleString()}</td>
    </tr>`;
  }).join('');

  $('rTot1').textContent = t1;
  $('rTot2').textContent = t2;
  $('rTotC').textContent = tC;
  $('rTotT').textContent = tT;
  $('rTotO').textContent = '₦' + tO.toLocaleString();

  const absentees = r.absentees || [];
  $('absenteeBadge').textContent = absentees.length;
  $('absenteeList').innerHTML = absentees.length
    ? absentees.map(n => `<span class="tag absent">${escHtml(n)}</span>`).join('')
    : '<p class="helper-text">None — great turnout!</p>';

  const newMembers = r.newMembers || [];
  $('newMemberBadge').textContent = newMembers.length;
  $('newMemberList').innerHTML = newMembers.length
    ? newMembers.map(n => `<span class="tag new-member">${escHtml(n)}</span>`).join('')
    : '<p class="helper-text">No new members this period</p>';
}

async function downloadReportPDF() {
  showToast('Preparing PDF…', 'info');
  window.print();
}

/* ── 16. SETTINGS PAGE ────────────────────────────────────── */
function setupSettingsEvents() {
  // FIX (fixed-PIN rework): PINs are hardcoded in CONFIG.ADMIN_PINS and
  // are no longer changeable from within the app, so this button is
  // disabled rather than wired to open the (now non-functional) modal.
  const changePinBtn = $('changePinBtn');
  if (changePinBtn) {
    changePinBtn.disabled = true;
    changePinBtn.textContent = 'Fixed';
    changePinBtn.title = 'PINs are set in script.js and cannot be changed here';
  }

  // FIX: Backend URL is fixed in code — the input is display-only and
  // the Edit button is disabled. Guards make this safe even if either
  // node is ever removed from index.html.
  const urlInput = $('backendUrlInput');
  if (urlInput) {
    urlInput.value    = CONFIG.WEB_APP_URL;
    urlInput.readOnly = true;
    urlInput.classList.remove('hidden');   // show it so admins can verify the endpoint
  }
  const editBtn = $('editUrlBtn');
  if (editBtn) {
    editBtn.disabled    = true;
    editBtn.textContent = 'Fixed';
    editBtn.title       = 'Backend URL is set in script.js and cannot be changed here';
  }

  $('manualSyncBtn').addEventListener('click', flushOfflineQueue);
}

function loadServiceNames() {
  const names = JSON.parse(localStorage.getItem('jt_service_names') || 'null');
  if (names) {
    $('svcName1').value = names[0] || 'First';
    $('svcName2').value = names[1] || 'Second';
    $('svcName3').value = names[2] || 'Combined';
    ['First', 'Second', 'Combined'].forEach((svc, i) => {
      if (names[i]) $$('.svc-btn[data-service="' + svc + '"]').forEach(b => { b.textContent = names[i]; });
    });
  }
}

function saveServiceNames() {
  const names = [
    $('svcName1').value.trim(),
    $('svcName2').value.trim(),
    $('svcName3').value.trim(),
  ];
  localStorage.setItem('jt_service_names', JSON.stringify(names));
  showToast('Service names saved', 'success');
  const services = ['First','Second','Combined'];
  $$('.svc-btn').forEach(btn => {
    const idx = services.indexOf(btn.dataset.service);
    if (idx !== -1 && names[idx]) btn.textContent = names[idx];
  });
}

// FIX v2.5: spinner on the Test button for the round-trip.
async function testConnection() {
  const status = $('connStatus');
  const btn = document.querySelector('button[onclick="testConnection()"]');
  setButtonLoading(btn, true, 'Testing…');
  status.textContent = 'Testing…';
  try {
    const data = await apiFetch({ action: 'ping' });
    status.textContent = '✓ Connected — ' + new Date().toLocaleTimeString();
    showToast('Backend connection successful', 'success');
  } catch (e) {
    status.textContent = e.type === 'app' ? '✗ Connected but error returned' : '✗ Could not reach backend';
    showToast('Connection failed — check deployment access in Apps Script', 'error');
  } finally {
    setButtonLoading(btn, false);
  }
}

/* ── 17. OFFLINE QUEUE ────────────────────────────────────── */
// FIX: Deduplicate the queue before pushing. For attendance and undo
// actions, if an identical memberId + service + date combo already
// exists in the queue we skip the duplicate to avoid double-marking.
function enqueueOffline(payload) {
  // Deduplication for attendance-type actions
  if (payload.action === 'markAttendance' || payload.action === 'undoAttendance') {
    const isDuplicate = STATE.offlineQueue.some(
      q => q.action === payload.action &&
           q.memberId === payload.memberId &&
           q.service  === payload.service &&
           q.date     === payload.date
    );
    if (isDuplicate) return;
  }

  payload._queuedAt = Date.now();
  STATE.offlineQueue.push(payload);
  persistQueue();
  updateSyncBadge();
}

function persistQueue() {
  localStorage.setItem('jt_offline_queue', JSON.stringify(STATE.offlineQueue));
}

function updateSyncBadge() {
  const count = STATE.offlineQueue.length;
  const badge = $('syncBadge');
  badge.textContent = count;
  badge.classList.toggle('hidden', count === 0);
  $('queueStatus').textContent = count > 0
    ? `${count} record${count > 1 ? 's' : ''} pending sync`
    : 'All synced';
}

// FIX v2.5: uses setButtonLoading; app-level failures during sync (e.g.
// a queued markAttendance that's now a genuine DUPLICATE because it
// synced from another device in the meantime) are DROPPED from the
// queue instead of retried forever, since retrying can't fix them.
async function flushOfflineQueue() {
  if (!STATE.offlineQueue.length) { showToast('Nothing to sync', 'info'); return; }
  if (!CONFIG.WEB_APP_URL) { showToast('Backend URL is not configured in script.js', 'error'); return; }

  const btn = $('manualSyncBtn');
  setButtonLoading(btn, true, 'Syncing…');
  let synced = 0;
  let dropped = 0;

  for (const payload of [...STATE.offlineQueue]) {
    try {
      await apiSubmit(payload);
      STATE.offlineQueue = STATE.offlineQueue.filter(q => q !== payload);
      synced++;
    } catch (e) {
      if (e.type === 'app') {
        // Retrying won't change the outcome — drop it rather than
        // retry forever every sync cycle.
        STATE.offlineQueue = STATE.offlineQueue.filter(q => q !== payload);
        dropped++;
      }
      // Network failures: leave in queue for next sync attempt.
    }
  }

  const remaining = STATE.offlineQueue.length;
  persistQueue();
  updateSyncBadge();
  setButtonLoading(btn, false);

  if (synced > 0)    showToast(`${synced} record${synced > 1 ? 's' : ''} synced`, 'success');
  if (dropped > 0)   showToast(`${dropped} record${dropped > 1 ? 's' : ''} rejected by server and dropped`, 'error');
  if (remaining > 0) showToast(`${remaining} record${remaining > 1 ? 's' : ''} still pending — will retry`, 'info');
}

function startOfflineSyncLoop() {
  if (STATE.syncIntervalId) clearInterval(STATE.syncIntervalId);
  STATE.syncIntervalId = setInterval(() => {
    if (STATE.offlineQueue.length > 0 && navigator.onLine) flushOfflineQueue();
  }, CONFIG.OFFLINE_SYNC_INTERVAL_MS);

  window.addEventListener('online', () => {
    if (STATE.offlineQueue.length > 0) {
      showToast('Back online — syncing…', 'info');
      flushOfflineQueue();
    }
  });
}

/* ── 18. API LAYER (FIX v2.5) ─────────────────────────────── */
// Typed error so callers can tell "the network/server didn't respond
// properly" apart from "the server responded and said no". This is
// the fix for the original silent-failure bug: previously only
// res.ok (HTTP status) was checked, so a well-formed
// {success:false, code:'DUPLICATE', ...} response — a real rejection —
// was treated as success by every caller.
class ApiError extends Error {
  constructor(message, { type = 'network', code = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.type = type; // 'network' | 'app'
    this.code = code; // e.g. 'DUPLICATE', 'MISSING_FIELDS', 'NOT_FOUND'
  }
}

async function apiFetch(params) {
  const url = CONFIG.WEB_APP_URL;
  if (!url) throw new ApiError('Backend URL is not configured in script.js', { type: 'network' });

  const qs = new URLSearchParams(params).toString();
  let res;
  try {
    res = await fetch(`${url}?${qs}`);
  } catch (e) {
    throw new ApiError('Network request failed', { type: 'network' });
  }
  if (!res.ok) throw new ApiError(`HTTP ${res.status}`, { type: 'network' });

  let data;
  try {
    data = await res.json();
  } catch (e) {
    throw new ApiError('Invalid server response', { type: 'network' });
  }

  if (data && data.success === false) {
    throw new ApiError(data.message || 'Server rejected the request', { type: 'app', code: data.code });
  }

  return data;
}

async function apiSubmit(payload) {
  if (!payload.requestId) payload.requestId = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  const url = CONFIG.WEB_APP_URL;
  if (!url) {
    enqueueOffline(payload);
    throw new ApiError('Backend URL is not configured in script.js', { type: 'network' });
  }

  if (!navigator.onLine) {
    enqueueOffline(payload);
    throw new ApiError('Offline — queued', { type: 'network' });
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    enqueueOffline(payload);
    throw new ApiError('Network request failed — queued', { type: 'network' });
  }

  if (!res.ok) {
    enqueueOffline(payload);
    throw new ApiError(`HTTP ${res.status} — queued`, { type: 'network' });
  }

  let data;
  try {
    data = await res.json();
  } catch (e) {
    enqueueOffline(payload);
    throw new ApiError('Invalid server response — queued', { type: 'network' });
  }

  if (data && data.success === false) {
    // FIX: app-level rejection — DO NOT enqueue for offline retry.
    // Retrying a DUPLICATE/MISSING_FIELDS/NOT_FOUND will just fail
    // again every sync cycle forever.
    throw new ApiError(data.message || 'Server rejected the request', { type: 'app', code: data.code });
  }

  return data;
}

/* ── 19. TOAST SYSTEM ─────────────────────────────────────── */
function showToast(msg, type = 'info', sub = '') {
  const icons = { success: 'fa-check', error: 'fa-xmark', info: 'fa-circle-info' };
  const container = $('toastContainer');
  const toast     = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <div class="toast-icon"><i class="fa-solid ${icons[type] || icons.info}"></i></div>
    <div>
      <div class="toast-msg">${escHtml(msg)}</div>
      ${sub ? `<div class="toast-sub">${escHtml(sub)}</div>` : ''}
    </div>`;

  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('removing');
    setTimeout(() => toast.remove(), 350);
  }, 3500);
}

/* ── 20. UTILITIES ─────────────────────────────────────────── */
function getInitials(name = '') {
  return name.split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
}

function maskPhone(phone = '') {
  const str = String(phone || '');
  if (!str || str.length < 8) return str || '—';
  return str.slice(0, 4) + '****' + str.slice(-3);
}

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(d) {
  return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }); // YYYY-MM-DD, Lagos day
}

// FIX: Only append T00:00:00 if the string is a plain date (no T already).
// Previously, passing a full ISO timestamp like "2025-06-08T14:32:00Z"
// would produce "2025-06-08T14:32:00ZT00:00:00" which silently fails parsing.
function formatDisplayDate(dateStr) {
  if (!dateStr) return '—';
  const normalised = dateStr.includes('T') ? dateStr : dateStr + 'T00:00:00';
  const d = new Date(normalised);
  if (isNaN(d.getTime())) return dateStr; // graceful fallback
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function isNewMemberToday(member) {
  return member.dateJoined === formatDate(new Date());
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}


/* ── Stage 1: remove any record, with PIN (2-minute unlock) ── */
STATE.editUntil = 0;

function confirmWithPin(message, opts) {
  return new Promise(resolve => {
    const needPin = !(opts && opts.noPin) && Date.now() > STATE.editUntil;
    const box = document.createElement('div');
    box.className = 'pin-confirm';
    box.setAttribute('role', 'dialog');
    box.innerHTML = `<div class="pin-confirm-card"><p>${escHtml(message)}</p>` +
      (needPin ? `<input type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="Enter PIN" aria-label="PIN">` : '') +
      `<p class="pin-confirm-err" hidden>Incorrect PIN</p>
       <div class="pin-confirm-actions"><button data-act="no">Cancel</button><button data-act="yes">Confirm</button></div></div>`;
    document.body.appendChild(box);
    const input = box.querySelector('input');
    if (input) input.focus();
    const close = ok => { document.removeEventListener('keydown', onKey); box.remove(); resolve(ok); };
    const submit = () => {
      if (needPin && !CONFIG.ADMIN_PINS.includes(input.value)) {
        box.querySelector('.pin-confirm-err').hidden = false; input.value = ''; input.focus(); return;
      }
      if (needPin) STATE.editUntil = Date.now() + 2 * 60 * 1000;
      close(true);
    };
    const onKey = e => { if (e.key === 'Escape') close(false); if (e.key === 'Enter') submit(); };
    document.addEventListener('keydown', onKey);
    box.addEventListener('click', e => {
      const act = e.target.dataset && e.target.dataset.act;
      if (act === 'no' || e.target === box) close(false);
      if (act === 'yes') submit();
    });
  });
}

document.addEventListener('click', async e => {
  const btn = e.target.closest('.log-remove');
  if (!btn) return;
  const id = btn.dataset.id, service = btn.dataset.service;
  const entry = STATE.todayLog.find(l => String(l.id) === id && l.service === service);
  if (!entry) return;
  if (!(await confirmWithPin(`Remove ${entry.name} from ${service} service?`))) return;
  btn.disabled = true;
  try {
    await apiSubmit({ action: 'removeAttendance', memberId: id, service, date: formatDate(new Date()), reason: 'Removed from today list' });
    STATE.todayLog = STATE.todayLog.filter(l => l !== entry);
    renderLogList(); renderCounters(); runSearch($('searchInput').value.trim());
    showToast(`${entry.name} removed`, 'info');
  } catch (err) {
    btn.disabled = false;
    showToast(err.type === 'app' ? (err.message || 'Could not remove') : 'No connection. Nothing was removed.', 'error');
  }
});


/* ── Stage 1: History (any date) ── */
async function hPost(payload, write) {
  if (write) payload.requestId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
  const res = await fetch(CONFIG.WEB_APP_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload) });
  const data = await res.json();
  if (data.success === false) throw Object.assign(new Error(data.message || 'Rejected'), { type: 'app' });
  return data.data;
}
function historyDate() {
  const el = $('historyDate');
  if (!el.value) el.value = formatDate(new Date());
  el.max = formatDate(new Date());
  return el.value;
}
async function loadHistory() {
  const date = historyDate();
  $('historyMemberList').innerHTML = STATE.members.map(m => `<option value="${escHtml(m.name)}">`).join('');
  $('historySummary').textContent = 'Loading…';
  try {
    const [att, off] = await Promise.all([hPost({ action: 'listAttendance', date }), hPost({ action: 'listOfferings', date })]);
    if (date !== $('historyDate').value) return;
    const by = s => att.filter(a => a.service === s);
    const first = new Set(by('First').map(a => a.memberId));
    const both = by('Second').filter(a => first.has(a.memberId)).length;
    hPost({ action: 'listRemoved', date }).then(list => {
      $('historyRemoved').innerHTML = list.length ? list.map(r => `<div class="offering-record"><div class="offering-record-svc">${escHtml(r.name)} · ${escHtml(r.service)}</div><button class="log-remove hist-restore" data-audit="${escHtml(r.auditId)}">Restore</button></div>`).join('') : '<div class="empty-state"><p>Nothing removed</p></div>';
    }).catch(() => {});
    hPost({ action: 'listDeletedMembers' }).then(list => {
      $('historyDeletedMembers').innerHTML = list.length ? list.map(m => `<div class="offering-record"><div class="offering-record-svc">${escHtml(m.name)}</div><button class="log-remove hist-restore-member" data-id="${escHtml(m.id)}" data-name="${escHtml(m.name)}">Restore</button></div>`).join('') : '<div class="empty-state"><p>No deleted members</p></div>';
    }).catch(() => {});
    $('historySummary').textContent = `First ${by('First').length} · Second ${by('Second').length} · Combined ${by('Combined').length} · Both services ${both} · ${new Set(att.map(a => a.memberId)).size} people`;
    $('historyAttendance').innerHTML = att.length ? att.map(a => `
      <div class="offering-record"><div class="offering-record-svc">${escHtml(a.name)} · ${escHtml(a.service)} ${a.time}</div>
      <button class="log-remove hist-remove" data-id="${escHtml(a.memberId)}" data-service="${escHtml(a.service)}" data-name="${escHtml(a.name)}">Remove</button></div>`).join('')
      : '<div class="empty-state"><p>No attendance recorded</p></div>';
    $('historyOfferings').innerHTML = off.length ? off.map(o => `
      <div class="offering-record"><div class="offering-record-svc">${escHtml(o.service)} · ₦${Number(o.amount).toLocaleString()}</div>
      <span><button class="log-remove hist-off-edit" data-id="${escHtml(o.id)}" data-amount="${o.amount}">Edit</button>
      <button class="log-remove hist-off-void" data-id="${escHtml(o.id)}">Void</button></span></div>`).join('')
      : '<div class="empty-state"><p>No offerings recorded</p></div>';
  } catch (e) {
    $('historySummary').textContent = 'Could not load. Check your connection.';
  }
}
async function historyAct(msg, fn, okMsg) {
  if (!(await confirmWithPin(msg))) return;
  try { await fn(); showToast(okMsg, 'info'); } catch (e) { showToast(e.type === 'app' ? e.message : 'No connection. Nothing was changed.', 'error'); }
  loadHistory(); loadTodayLogSoon();
}
function loadTodayLogSoon() { if (typeof loadTodayLog === 'function') loadTodayLog(); }

document.addEventListener('change', e => { if (e.target.id === 'historyDate') loadHistory(); });
document.addEventListener('click', e => {
  const t = e.target, date = $('historyDate') && $('historyDate').value;
  if (t.closest('.hist-remove')) {
    const b = t.closest('.hist-remove');
    historyAct(`Remove ${b.dataset.name} from ${b.dataset.service} on ${date}?`,
      () => hPost({ action: 'removeAttendance', memberId: b.dataset.id, service: b.dataset.service, date, reason: 'Removed from History' }, true), 'Record removed');
  } else if (t.closest('.hist-off-void')) {
    const id = t.closest('.hist-off-void').dataset.id;
    historyAct(`Void this offering on ${date}?`, () => hPost({ action: 'voidOffering', id, reason: 'Voided from History' }, true), 'Offering voided');
  } else if (t.closest('.hist-off-edit')) {
    const b = t.closest('.hist-off-edit');
    const amount = Number(prompt('New amount (₦)', b.dataset.amount));
    if (!(amount > 0)) return;
    historyAct(`Change offering to ₦${amount.toLocaleString()}?`, () => hPost({ action: 'editOffering', id: b.dataset.id, amount, reason: 'Edited from History' }, true), 'Offering updated');
  } else if (t.closest('.hist-restore')) {
    const a = t.closest('.hist-restore').dataset.audit;
    historyAct('Restore this attendance record?', () => hPost({ action: 'restoreAttendance', auditId: a }, true), 'Record restored');
  } else if (t.closest('.hist-restore-member')) {
    const b = t.closest('.hist-restore-member');
    historyAct(`Restore ${b.dataset.name}?`, () => hPost({ action: 'restoreMember', id: b.dataset.id }, true), 'Member restored. Reload the app to see them in the list.');
  } else if (t.id === 'historyAddBtn') {
    const matches = STATE.members.filter(m => m.name.toLowerCase() === $('historyMember').value.trim().toLowerCase());
    if (matches.length !== 1) return showToast(matches.length ? 'Several members share this name' : 'Pick a member from the list', 'error');
    const m = matches[0], service = $('historyService').value;
    historyAct(`Add ${m.name} to ${service} on ${date}?`,
      () => hPost({ action: 'addAttendanceOn', memberId: m.id, memberName: m.name, service, date }, true), 'Record added');
    $('historyMember').value = '';
  }
});


/* ── Stage 1: Combined Sunday ── */
STATE.dayType = 'Normal';
function applyDayType() {
  const combined = STATE.dayType === 'Combined';
  const btn = $('dayTypeBtn');
  if (btn) btn.textContent = combined ? ('Combined Sunday' + (STATE.occasion ? ' · ' + STATE.occasion : '')) : 'Normal Sunday';
  $$('.service-selector .svc-btn').forEach(b => { b.hidden = combined ? b.dataset.service !== 'Combined' : b.dataset.service === 'Combined'; });
  const want = combined ? 'Combined' : 'First';
  const bad = combined ? STATE.selectedService !== 'Combined' : STATE.selectedService === 'Combined';
  if (bad) {
    STATE.selectedService = want;
    $$('.service-selector .svc-btn').forEach(b => b.classList.toggle('active', b.dataset.service === want));
  }
  if (STATE.offeringService && ((combined && STATE.offeringService !== 'Combined') || (!combined && STATE.offeringService === 'Combined'))) STATE.offeringService = want;
}
let _dayTypeAt = 0;
async function loadDayType() {
  if (Date.now() - _dayTypeAt < 60000) return;
  _dayTypeAt = Date.now();
  try {
    const d = await hPost({ action: 'getDayType', date: formatDate(new Date()) });
    STATE.dayType = d.type; STATE.occasion = d.occasion || '';
    applyDayType();
  } catch (e) {}
}
document.addEventListener('click', async e => {
  if (e.target.id !== 'dayTypeBtn') return;
  let type = 'Combined', occasion = '';
  if (STATE.dayType === 'Combined') { if (!confirm('Switch back to a normal Sunday (First and Second services)?')) return; type = 'Normal'; }
  else { const o = prompt('Combined Sunday: what is the occasion? (e.g. Thanksgiving)', ''); if (o === null) return; occasion = o.trim(); }
  try {
    await hPost({ action: 'setDayType', type, occasion, date: formatDate(new Date()) }, true);
    STATE.dayType = type; STATE.occasion = occasion; applyDayType();
    showToast(type === 'Combined' ? 'Combined Sunday on' : 'Normal Sunday', 'success');
  } catch (err) { showToast('Could not change. Check your connection.', 'error'); }
});
(function () {
  const orig = loadTodayLog;
  loadTodayLog = async function () { const r = await orig.apply(this, arguments); loadDayType(); return r; };
})();


/* ── Add a new member straight from an empty search ── */
document.addEventListener('click', e => {
  const b = e.target.closest('#addFromSearchBtn');
  if (!b) return;
  $('addMemberBtn').click();
  const q = b.dataset.q;
  if (/^[\d\s+()-]{6,}$/.test(q)) $('mPhone').value = q; else $('mName').value = q;
});


/* ── Expected today: regulars (3 of the last 6 Sundays) not yet marked ── */
STATE.expected = [];
try { STATE.expected = JSON.parse(localStorage.getItem('jt_expected') || '[]'); } catch (e) {}

function renderExpected() {
  const results = $('searchResults');
  const people = STATE.expected.map(id => STATE.members.find(m => String(m.id) === String(id)))
    .filter(m => m && !STATE.todayLog.some(l => l.id == m.id && l.service === STATE.selectedService));
  if (!STATE.expected.length) { results.innerHTML = ''; return; }
  if (!people.length) { results.innerHTML = '<div class="expected-head">Expected today</div><p class="expected-done">Everyone expected is here.</p>'; return; }
  results.innerHTML = `<div class="expected-head">Expected today <span>${people.length}</span></div>` +
    people.slice(0, 8).map(buildResultCard).join('');
  results.querySelectorAll('.mark-btn:not(.already-marked)').forEach(btn => {
    btn.addEventListener('click', () => markAttendance(btn.dataset.id));
  });
}

async function loadExpected() {
  try {
    const list = await hPost({ action: 'expectedToday' });
    STATE.expected = list.map(x => String(x.id));
    localStorage.setItem('jt_expected', JSON.stringify(STATE.expected));
  } catch (e) { /* keep the last saved list */ }
  const box = $('searchInput');
  if (box && !box.value.trim()) renderExpected();
}
setTimeout(loadExpected, 4000);
setInterval(loadExpected, 5 * 60 * 1000);


/* ── Follow-up: absentees + birthdays ── */
function fuRow(m, sub, extra) {
  const num = String(m.phone || m.parentPhone || '').replace(/[^\d+]/g, '');
  return `<div class="fu-row"><div class="result-avatar">${getInitials(m.name)}</div>
    <div class="fu-info"><div class="fu-name">${escHtml(m.name)}</div><div class="fu-sub">${escHtml(sub)}</div></div>
    ${num ? `<a class="fu-call" href="tel:${escHtml(num)}" aria-label="Call ${escHtml(m.name)}">Call</a>` : '<span class="fu-sub">No phone</span>'}</div>`;
}
function nice(d) { return new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }

async function loadFollowup() {
  const box = $('fuAbsentees'), bd = $('fuBirthdays');
  /* birthdays: today and the next 6 days, from the member list */
  const t0 = new Date(formatDate(new Date()) + 'T12:00:00'), days = [];
  for (let i = 0; i < 7; i++) { const d = new Date(t0); d.setDate(t0.getDate() + i); days.push(d); }
  const hits = [];
  STATE.members.forEach(m => {
    const mm = /^\d{4}-(\d{2})-(\d{2})/.exec(m.dob || '');
    if (!mm) return;
    days.forEach((d, i) => { if (d.getMonth() + 1 === +mm[1] && d.getDate() === +mm[2]) hits.push({ m, i, d }); });
  });
  hits.sort((a, b) => a.i - b.i);
  bd.innerHTML = hits.length ? hits.map(h => fuRow(h.m, (h.i === 0 ? 'Today' : h.d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })))).join('')
    : '<div class="empty-state"><p>No birthdays this week</p></div>';
  box.innerHTML = '<div class="empty-state"><p>Loading…</p></div>';
  try {
    const list = await hPost({ action: 'absentees' });
    const rows = list.map(a => ({ a, m: STATE.members.find(x => String(x.id) === String(a.id)) })).filter(x => x.m);
    box.innerHTML = rows.length ? rows.map(x => fuRow(x.m, `Missed ${x.a.missed} Sundays · ${x.a.lastSeen ? 'last seen ' + nice(x.a.lastSeen) : 'never attended'}`)).join('')
      : '<div class="empty-state"><p>Nobody has missed 3 Sundays in a row</p></div>';
  } catch (e) {
    box.innerHTML = '<div class="empty-state"><p>Could not load. Check your connection.</p></div>';
  }
}


/* ── Export & backup ── */
function csvCell(v, asText) {
  let t = String(v ?? '');
  if (asText && t) t = '="' + t.replace(/"/g, '""') + '"';
  else if (/[",\r\n]/.test(t)) t = '"' + t.replace(/"/g, '""') + '"';
  return t;
}
function toCsv(tbl, textCols) {
  const isText = i => (textCols || []).includes(tbl.headers[i]);
  return '\ufeff' + [tbl.headers.map(h => csvCell(h)).join(','), ...tbl.rows.map(r => r.map((v, i) => csvCell(v, isText(i))).join(','))].join('\r\n');
}
function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function exportRange() {
  const today = formatDate(new Date()), [y, m] = today.split('-');
  const v = $('exportRange').value;
  if (v === 'month') return { from: `${y}-${m}-01` };
  if (v === 'year') return { from: `${y}-01-01` };
  if (v === '3m') { const d = new Date(today + 'T12:00:00'); d.setMonth(d.getMonth() - 3); return { from: formatDate(d) }; }
  return {};
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-export]');
  if (!b) return;
  const kind = b.dataset.export, label = b.textContent;
  b.disabled = true; b.textContent = 'Preparing…';
  try {
    const data = await hPost({ action: 'exportData', kind, ...exportRange() });
    const stamp = formatDate(new Date());
    if (kind === 'all') downloadFile(`jt-backup-${stamp}.json`, JSON.stringify(data, null, 2), 'application/json');
    else downloadFile(`jt-${kind}-${stamp}.csv`, toCsv(data, kind === 'members' ? ['Phone', 'Parent Phone'] : []), 'text/csv;charset=utf-8');
    showToast('Download ready', 'success');
  } catch (err) {
    showToast(err.type === 'app' ? err.message : 'No connection. Try again when online.', 'error');
  }
  b.disabled = false; b.textContent = label;
});
